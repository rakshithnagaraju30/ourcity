package `in`.ourcity.driver.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Looper
import android.os.SystemClock
import androidx.exifinterface.media.ExifInterface
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import kotlin.coroutines.resume
import kotlin.math.max

class ProofCapture(private val context: Context) {
    private val manager = context.getSystemService(LocationManager::class.java)
    val cameraFile = File(File(context.cacheDir, "cleanup-camera").apply { mkdirs() }, "take.jpg")
    val reviewFile = File(context.cacheDir, "cleanup-preview.jpg")

    @Suppress("MissingPermission")
    suspend fun locate(maxAccuracy: Float, precise: Boolean = false): Fix? {
        val providers = if (precise) listOf(LocationManager.GPS_PROVIDER)
            else listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
        return withTimeoutOrNull(if (precise) 25_000 else 12_000) {
            suspendCancellableCoroutine { continuation ->
                val listener = object : LocationListener {
                    override fun onLocationChanged(location: Location) {
                        if (continuation.isActive && location.hasAccuracy() && location.accuracy in 0.01f..maxAccuracy &&
                            SystemClock.elapsedRealtimeNanos() - location.elapsedRealtimeNanos in 0..10_000_000_000L) {
                            manager.removeUpdates(this)
                            continuation.resume(Fix(location.latitude, location.longitude, location.accuracy, location.time))
                        }
                    }

                    @Deprecated("Required on older Android")
                    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
                    override fun onProviderEnabled(provider: String) = Unit
                    override fun onProviderDisabled(provider: String) = Unit
                }
                val active = providers.filter { provider ->
                    runCatching {
                        if (!manager.isProviderEnabled(provider)) false
                        else {
                            manager.requestLocationUpdates(provider, 1000L, 0f, listener, Looper.getMainLooper())
                            true
                        }
                    }.getOrDefault(false)
                }
                continuation.invokeOnCancellation { manager.removeUpdates(listener) }
                if (active.isEmpty()) continuation.resume(null)
            }
        }
    }

    fun preparePhoto() {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(cameraFile.path, options)
        require(options.outWidth > 0 && options.outHeight > 0) { "The camera didn't save a photo." }
        var sample = 1
        while (max(options.outWidth, options.outHeight) / sample > 1920) sample *= 2
        val original = requireNotNull(BitmapFactory.decodeFile(cameraFile.path,
            BitmapFactory.Options().apply { inSampleSize = sample }))
        val exif = ExifInterface(cameraFile)
        val transform = Matrix().apply {
            if (exif.isFlipped) postScale(-1f, 1f)
            postRotate(exif.rotationDegrees.toFloat())
        }
        val oriented = Bitmap.createBitmap(original, 0, 0, original.width, original.height, transform, true)
        try {
            reviewFile.outputStream().use { check(oriented.compress(Bitmap.CompressFormat.JPEG, 85, it)) }
        } finally {
            if (oriented !== original) oriented.recycle()
            original.recycle()
            cameraFile.delete()
        }
    }
}
