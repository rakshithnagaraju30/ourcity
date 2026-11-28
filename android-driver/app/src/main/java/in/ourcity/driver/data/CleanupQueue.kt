package `in`.ourcity.driver.data

import android.content.Context
import android.util.AtomicFile
import androidx.work.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import java.io.File
import java.io.IOException

@Serializable
data class Upload(val job: CleanupJob, val state: String = "Waiting to upload", val message: String? = null) {
    val pending get() = state == "Waiting to upload" || state == "Uploading"
}

class CleanupQueue(private val context: Context) {
    private val root = File(context.filesDir, "cleanup-queue").apply { mkdirs() }

    private fun metadata(id: String) = AtomicFile(File(root, "$id.json"))

    fun proof(id: String) = File(root, "$id.jpg")

    fun load(id: String): Upload? = runCatching {
        driverJson.decodeFromString<Upload>(metadata(id).readFully().decodeToString())
    }.getOrNull()

    fun uploads(userId: String?) = root.listFiles().orEmpty()
        .filter { it.extension == "json" }
        .mapNotNull { load(it.nameWithoutExtension) }
        .filter { it.job.userId == userId }
        .sortedByDescending { it.job.capturedAt }

    fun save(value: Upload) {
        val file = metadata(value.job.id)
        val output = file.startWrite()
        try {
            output.write(driverJson.encodeToString(Upload.serializer(), value).encodeToByteArray())
            file.finishWrite(output)
        } catch (error: Exception) {
            file.failWrite(output)
            throw error
        }
    }

    fun add(job: CleanupJob, photo: File) {
        val target = proof(job.id)
        photo.inputStream().use { input ->
            target.outputStream().use { output ->
                input.copyTo(output)
                output.fd.sync()
            }
        }
        save(Upload(job))
        photo.delete()
        schedule(job.id)
    }

    fun schedule(id: String) {
        val request = OneTimeWorkRequestBuilder<CleanupUploader>()
            .setInputData(workDataOf("id" to id))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .addTag("cleanup-upload")
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork("cleanup-$id", ExistingWorkPolicy.KEEP, request)
    }

    fun resume(userId: String?, afterSignIn: Boolean = false) {
        for (upload in uploads(userId)) {
            if (upload.pending) schedule(upload.job.id)
            if (afterSignIn && upload.message == SIGN_IN) retry(upload)
        }
    }

    fun retry(upload: Upload) {
        save(upload.copy(state = "Waiting to upload", message = null))
        schedule(upload.job.id)
    }

    fun discard(upload: Upload) {
        metadata(upload.job.id).delete()
        proof(upload.job.id).delete()
    }

    companion object {
        const val SIGN_IN = "Sign in again to send this cleanup."
    }
}

class CleanupUploader(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val queue = CleanupQueue(applicationContext)
        val upload = inputData.getString("id")?.let(queue::load) ?: return@withContext Result.failure()
        if (upload.state == "Submitted") {
            queue.proof(upload.job.id).delete()
            return@withContext Result.success()
        }
        if (!upload.pending) return@withContext Result.failure()
        val job = upload.job
        val proof = queue.proof(job.id)
        queue.save(upload.copy(state = "Uploading"))
        try {
            SupabaseRepository.get(applicationContext).submit(job, proof)
            queue.save(upload.copy(state = "Submitted", message = null))
            proof.delete()
            Result.success()
        } catch (error: CancellationException) {
            throw error
        } catch (_: IOException) {
            queue.save(upload.copy(state = "Waiting to upload"))
            Result.retry()
        } catch (error: ApiError) {
            if (error.temporary) {
                queue.save(upload.copy(state = "Waiting to upload"))
                Result.retry()
            } else {
                val message = when {
                    error.status == 401 -> CleanupQueue.SIGN_IN
                    error.status == 403 -> "Your office assignment no longer allows this cleanup."
                    error.status == 409 -> "This spot was already resolved or the submission conflicts."
                    error.message == "proof_too_far" -> "Move closer to the spot and capture the proof again."
                    error.message == "proof_needs_recapture" -> "This proof needs a new photo and GPS reading."
                    else -> "The server rejected this upload. Try again or capture new proof."
                }
                queue.save(upload.copy(state = if (error.status in listOf(401, 403, 409, 422)) "Action required" else "Submission failed",
                    message = message))
                Result.failure()
            }
        } catch (_: Exception) {
            queue.save(upload.copy(state = "Submission failed", message = "The cleanup could not be confirmed. Try again."))
            Result.failure()
        }
    }
}
