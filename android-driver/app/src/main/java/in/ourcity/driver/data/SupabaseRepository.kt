package `in`.ourcity.driver.data

import android.content.Context
import android.net.Uri
import android.util.Base64
import `in`.ourcity.driver.BuildConfig
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.request.*
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*
import java.io.File
import java.security.KeyStore
import java.time.Instant
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties

class ApiError(val status: Int, val code: String?, message: String) : Exception(message) {
    val temporary get() = status == 408 || status == 429 || status >= 500
}

internal val driverJson = Json { ignoreUnknownKeys = true }

class SupabaseRepository private constructor(context: Context) {
    companion object {
        @Volatile private var instance: SupabaseRepository? = null
        fun get(context: Context): SupabaseRepository = instance ?: synchronized(this) {
            instance ?: SupabaseRepository(context.applicationContext).also { instance = it }
        }
    }

    private val client = HttpClient {
        install(ContentNegotiation) { json(driverJson) }
        install(HttpTimeout) { requestTimeoutMillis = 35_000; connectTimeoutMillis = 12_000 }
    }
    private val baseUrl = BuildConfig.SUPABASE_URL.trimEnd('/')
    private val preferences = context.getSharedPreferences("driver-session", Context.MODE_PRIVATE)
    private val sessionLock = Mutex()
    @Volatile private var session = readSession()
    val userId get() = session?.user?.id

    private fun sessionKey(): SecretKey {
        val name = "ourcity-driver-session"
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return store.getKey(name, null) as? SecretKey ?: KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(name, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
            generateKey()
        }
    }

    private fun readSession() = runCatching {
        val saved = preferences.getString("session", null) ?: return null
        val bytes = Base64.decode(saved, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, sessionKey(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        driverJson.decodeFromString<DriverSession>(cipher.doFinal(bytes.copyOfRange(12, bytes.size)).decodeToString())
    }.getOrNull()

    private fun saveSession(value: DriverSession?) {
        val edit = preferences.edit()
        if (value == null) edit.remove("session")
        else {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, sessionKey())
            val data = driverJson.encodeToString(DriverSession.serializer(), value).encodeToByteArray()
            edit.putString("session", Base64.encodeToString(cipher.iv + cipher.doFinal(data), Base64.NO_WRAP))
        }
        check(edit.commit()) { "Could not persist worker session" }
        session = value
    }

    private fun HttpRequestBuilder.headersFor(access: String? = null) {
        header("apikey", BuildConfig.SUPABASE_ANON_KEY)
        header(HttpHeaders.Authorization, "Bearer ${access ?: BuildConfig.SUPABASE_ANON_KEY}")
    }

    private suspend inline fun <reified T> HttpResponse.checked(): T {
        if (status.isSuccess()) return body()
        val error = runCatching { driverJson.parseToJsonElement(bodyAsText()).jsonObject }.getOrNull()
        val message = error?.get("message")?.jsonPrimitive?.contentOrNull
            ?: error?.get("msg")?.jsonPrimitive?.contentOrNull
        throw ApiError(status.value, error?.get("code")?.jsonPrimitive?.contentOrNull, message ?: "Request failed")
    }

    private suspend fun authRequest(path: String, data: JsonObject) = client.post("$baseUrl/auth/v1/$path") {
        headersFor()
        contentType(ContentType.Application.Json)
        setBody(data)
    }

    private suspend fun activate(response: HttpResponse) {
        val value = response.checked<DriverSession>()
        val active = context(value.access_token)
        if (active.worker_id == null) throw ApiError(403, null, "Ask your office to activate your worker account.")
        saveSession(value.withExpiry())
    }

    private fun DriverSession.withExpiry() =
        if (expires_at != null) this else copy(expires_at = Instant.now().epochSecond + expires_in)

    suspend fun signOut() = sessionLock.withLock { saveSession(null) }

    suspend fun requestCode(phone: String) {
        authRequest("otp", buildJsonObject { put("phone", phone); put("create_user", false) }).checked<JsonElement>()
    }

    suspend fun verifyCode(phone: String, code: String) = sessionLock.withLock {
        activate(authRequest("verify", buildJsonObject { put("phone", phone); put("token", code); put("type", "sms") }))
    }

    suspend fun signInWithOfficeLink(link: String) = sessionLock.withLock {
        val url = Uri.parse(link.trim())
        val origin = Uri.parse(baseUrl)
        val token = url.getQueryParameter("token")
        val localHosts = setOf("127.0.0.1", "localhost", "10.0.2.2")
        val sameProject = url.encodedAuthority == origin.encodedAuthority ||
            (BuildConfig.DEBUG && url.host in localHosts && origin.host in localHosts && url.port == origin.port)
        require(url.scheme == origin.scheme && sameProject &&
            url.path == "/auth/v1/verify" && url.getQueryParameter("type") == "magiclink" &&
            !token.isNullOrBlank()) { "Paste the original one-time sign-in link from your office." }
        activate(authRequest("verify", buildJsonObject { put("token_hash", token); put("type", "magiclink") }))
    }

    private suspend fun accessFor(owner: String? = null): String = sessionLock.withLock {
        val old = session
        if (old == null || (owner != null && old.user.id != owner)) {
            throw ApiError(401, null, "Sign in with the account that captured this proof.")
        }
        if ((old.expires_at ?: 0) > Instant.now().epochSecond + 60) return@withLock old.access_token
        try {
            val response = authRequest("token?grant_type=refresh_token", buildJsonObject {
                put("refresh_token", old.refresh_token)
            })
            val refreshed = response.checked<DriverSession>().withExpiry()
            check(refreshed.user.id == old.user.id)
            saveSession(refreshed)
            refreshed.access_token
        } catch (error: ApiError) {
            if (!error.temporary && error.status in 400..403) {
                saveSession(null)
                throw ApiError(401, null, "Your session expired. Sign in again.")
            }
            throw error
        }
    }

    private suspend inline fun <reified T> rpc(name: String, data: JsonObject, token: String? = null): T =
        client.post("$baseUrl/rest/v1/rpc/$name") {
            headersFor(token)
            contentType(ContentType.Application.Json)
            setBody(data)
        }.checked()

    suspend fun cities(): List<City> = client.get("$baseUrl/rest/v1/cities") {
        headersFor()
        parameter("select", "id,name,slug")
        parameter("is_active", "eq.true")
        parameter("order", "name.asc")
    }.checked()

    suspend fun wards(cityId: Int): List<Ward> = rpc("driver_wards", buildJsonObject { put("p_city_id", cityId) })

    suspend fun tasks(cityId: Int, wardId: Long, nearby: Boolean, fix: Fix?, offset: Int): TaskPage =
        rpc("driver_tasks", buildJsonObject {
            put("p_city_id", cityId)
            put("p_ward_id", wardId)
            put("p_nearby", nearby)
            put("p_lat", fix?.lat)
            put("p_lng", fix?.lng)
            put("p_offset", offset)
        })

    suspend fun spot(id: String): Report? = rpc("driver_spot", buildJsonObject { put("p_report_id", id) })

    private suspend fun context(token: String): WorkerContext = rpc("driver_context", buildJsonObject {}, token)

    suspend fun workerContext(): WorkerContext = context(accessFor())

    suspend fun canClean(id: String): Boolean =
        rpc("driver_can_clean", buildJsonObject { put("p_report_id", id) }, accessFor())

    suspend fun submit(job: CleanupJob, proof: File) {
        val token = accessFor(job.userId)
        val path = "clearances/${job.userId}/${job.id}.jpg"
        // Recover a previous successful acknowledgement before trying to upload again.
        val existing = client.get("$baseUrl/rest/v1/clearances") {
            headersFor(token)
            parameter("select", "id")
            parameter("id", "eq.${job.id}")
        }.checked<JsonArray>()
        if (existing.isNotEmpty()) return
        if (spot(job.reportId)?.status == "cleared") throw ApiError(409, null, "already_cleared")
        if (!canClean(job.reportId)) throw ApiError(403, null, "cleanup_not_authorized")

        val uploaded = client.post("$baseUrl/storage/v1/object/report-photos/$path") {
            headersFor(token)
            contentType(ContentType.Image.JPEG)
            header("x-upsert", "false")
            setBody(proof.readBytes())
        }
        if (!uploaded.status.isSuccess()) {
            val error = runCatching { driverJson.parseToJsonElement(uploaded.bodyAsText()).jsonObject }.getOrNull()
            // Supabase Storage may return Duplicate in a 400 or 409 response.
            if (error?.get("error")?.jsonPrimitive?.contentOrNull != "Duplicate" &&
                error?.get("code")?.jsonPrimitive?.contentOrNull != "ResourceAlreadyExists") {
                throw ApiError(uploaded.status.value, null, "Could not upload the proof photo.")
            }
        }
        val clearance = try {
            rpc<String>("driver_submit_cleanup", buildJsonObject {
                put("p_id", job.id)
                put("p_report_id", job.reportId)
                put("p_lat", job.fix.lat)
                put("p_lng", job.fix.lng)
                put("p_accuracy", job.fix.accuracy)
                put("p_fix_at", Instant.ofEpochMilli(job.fix.time).toString())
                put("p_captured_at", Instant.ofEpochMilli(job.capturedAt).toString())
            }, token)
        } catch (error: ApiError) {
            if (error.status in listOf(400, 403, 404, 409, 422)) {
                try {
                    client.delete("$baseUrl/storage/v1/object/report-photos") {
                        headersFor(token)
                        contentType(ContentType.Application.Json)
                        setBody(buildJsonObject { putJsonArray("prefixes") { add(path) } })
                    }
                } catch (_: java.io.IOException) {
                    // The proof stays queued; a later retry uses the same object name.
                }
            }
            throw error
        }
        check(clearance == job.id) { "Missing cleanup confirmation" }
    }
}
