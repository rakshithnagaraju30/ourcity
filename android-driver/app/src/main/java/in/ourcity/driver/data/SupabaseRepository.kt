package `in`.ourcity.driver.data

import `in`.ourcity.driver.BuildConfig
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.http.HttpHeaders
import io.ktor.serialization.kotlinx.json.json
import kotlinx.serialization.json.Json

class SupabaseRepository {
    private val json = Json { ignoreUnknownKeys = true }
    private val client = HttpClient { install(ContentNegotiation) { json(json) } }
    private val baseUrl = BuildConfig.SUPABASE_URL.trimEnd('/')

    private fun io.ktor.client.request.HttpRequestBuilder.supabaseHeaders() {
        header("apikey", BuildConfig.SUPABASE_ANON_KEY)
        header(HttpHeaders.Authorization, "Bearer ${BuildConfig.SUPABASE_ANON_KEY}")
    }

    suspend fun cities(): List<City> = client.get("$baseUrl/rest/v1/cities") {
        supabaseHeaders()
        parameter("select", "id,name,slug")
        parameter("is_active", "eq.true")
        parameter("order", "name.asc")
    }.body()

    suspend fun reports(cityId: Int): List<Report> = client.get("$baseUrl/rest/v1/reports") {
        supabaseHeaders()
        parameter("select", "id,lat,lng,photo_url,description,landmark,area_name,status,created_at,city_id")
        parameter("city_id", "eq.$cityId")
        parameter("moderation_status", "eq.approved")
        parameter("status", "neq.cleared")
        parameter("order", "created_at.desc")
        parameter("limit", "200")
    }.body()
}
