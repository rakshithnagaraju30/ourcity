package `in`.ourcity.driver.ui

import android.app.Application
import android.location.Location
import android.os.SystemClock
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.work.WorkManager
import `in`.ourcity.driver.data.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.builtins.ListSerializer
import java.io.File
import java.util.UUID
import kotlin.math.abs

data class CaptureReview(val job: CleanupJob, val confirmed: Boolean = false)

data class DriverUiState(
    val busy: Boolean = false,
    val actionBusy: Boolean = false,
    val listBusy: Boolean = false,
    val detailBusy: Boolean = false,
    val cities: List<City> = emptyList(),
    val wards: List<Ward> = emptyList(),
    val city: City? = null,
    val ward: Ward? = null,
    val home: TaskPage? = null,
    val nearby: TaskPage? = null,
    val fix: Fix? = null,
    val locationLabel: String = "Location unavailable",
    val detail: Report? = null,
    val canClean: Boolean = false,
    val signedIn: Boolean = false,
    val worker: WorkerContext? = null,
    val uploads: List<Upload> = emptyList(),
    val review: CaptureReview? = null,
    val areaError: String? = null,
    val taskError: String? = null,
    val actionError: String? = null,
    val message: String? = null,
)

class DriverViewModel(private val application: Application) : AndroidViewModel(application) {
    private val repository = SupabaseRepository.get(application)
    private val queue = CleanupQueue(application)
    private val capture = ProofCapture(application)
    val cameraFile get() = capture.cameraFile
    val reviewFile get() = capture.reviewFile

    private val preferences = application.getSharedPreferences("driver-settings", Application.MODE_PRIVATE)
    private val _state = MutableStateFlow(DriverUiState(signedIn = repository.userId != null))
    val state = _state.asStateFlow()
    private var areaLoad: Job? = null
    private var tasksLoad: Job? = null
    private var detailLoad: Job? = null
    private var action: Job? = null
    private var capturedReport: Report? = null
    private var captureOwner: String? = null
    private var lastForeground = -60_000L

    init {
        val cities = fromCache("cities", ListSerializer(City.serializer()))
        val city = cities.firstOrNull { it.id == preferences.getInt("selected-city-id", -1) }
        val wards = city?.let { fromCache("wards-${it.id}", ListSerializer(Ward.serializer())) }.orEmpty()
        _state.update { it.copy(cities = cities, city = city, wards = wards,
            ward = wards.firstOrNull { ward -> ward.id == preferences.getLong("selected-ward-id", -1) }) }
        viewModelScope.launch {
            WorkManager.getInstance(application).getWorkInfosByTagFlow("cleanup-upload").collect {
                val old = state.value.uploads.count { upload -> upload.state == "Submitted" }
                updateUploads()
                if (state.value.uploads.count { upload -> upload.state == "Submitted" } > old) {
                    refreshTasks()
                    refreshWorker()
                    state.value.detail?.let(::openDetails)
                }
            }
        }
        loadAreas()
    }

    private fun <T> fromCache(key: String, serializer: kotlinx.serialization.KSerializer<List<T>>): List<T> =
        runCatching { driverJson.decodeFromString(serializer, preferences.getString(key, "[]") ?: "[]") }
            .getOrDefault(emptyList())

    private fun <T> cache(key: String, serializer: kotlinx.serialization.KSerializer<List<T>>, value: List<T>) {
        preferences.edit().putString(key, driverJson.encodeToString(serializer, value)).apply()
    }

    fun foreground() {
        queue.resume(repository.userId)
        updateUploads()
        if (SystemClock.elapsedRealtime() - lastForeground < 15_000L) return
        lastForeground = SystemClock.elapsedRealtime()
        refresh()
        if (state.value.fix != null && state.value.detail == null) locate()
    }

    fun refresh() {
        if (areaLoad?.isActive != true) loadAreas()
        refreshWorker()
        state.value.detail?.let(::openDetails)
    }

    fun loadAreas() {
        areaLoad?.cancel()
        areaLoad = viewModelScope.launch {
            _state.update { it.copy(areaError = null, busy = true) }
            try {
                val cities = repository.cities()
                cache("cities", ListSerializer(City.serializer()), cities)
                val city = cities.firstOrNull { it.id == preferences.getInt("selected-city-id", -1) }
                _state.update { it.copy(cities = cities) }
                if (city == null) {
                    _state.update { it.copy(city = null, ward = null, wards = emptyList(), home = null, nearby = null) }
                } else loadWards(city)
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                _state.update { it.copy(areaError = "Couldn't refresh working areas. Check your connection.") }
            } finally {
                if (isActive) _state.update { it.copy(busy = false) }
            }
        }
    }

    private suspend fun loadWards(city: City) {
        val wards = repository.wards(city.id)
        cache("wards-${city.id}", ListSerializer(Ward.serializer()), wards)
        val ward = wards.firstOrNull { it.id == preferences.getLong("selected-ward-id", -1) }
        if (ward == null) preferences.edit().remove("selected-ward-id").apply()
        _state.update {
            if (ward?.id == it.ward?.id && city.id == it.city?.id) it.copy(city = city, wards = wards, ward = ward)
            else it.copy(city = city, wards = wards, ward = ward, home = null, nearby = null)
        }
        refreshTasks()
    }

    fun selectCity(city: City) {
        if (city.id == state.value.city?.id) return
        tasksLoad?.cancel()
        preferences.edit().putInt("selected-city-id", city.id).remove("selected-ward-id").apply()
        val cached = fromCache("wards-${city.id}", ListSerializer(Ward.serializer()))
        _state.update { it.copy(city = city, wards = cached, ward = null, home = null, nearby = null, taskError = null) }
        loadAreas()
    }

    fun selectWard(ward: Ward) {
        preferences.edit().putLong("selected-ward-id", ward.id).apply()
        _state.update { it.copy(ward = ward, home = null, nearby = null) }
        refreshTasks()
    }

    fun refreshTasks(nextNearby: Boolean? = null) {
        val snapshot = state.value
        val city = snapshot.city ?: return
        val ward = snapshot.ward ?: return
        tasksLoad?.cancel()
        tasksLoad = viewModelScope.launch {
            _state.update { it.copy(listBusy = true, taskError = null) }
            try {
                if (nextNearby != true) {
                    val offset = if (nextNearby == false) snapshot.home?.offset ?: 0 else 0
                    val page = repository.tasks(city.id, ward.id, false, snapshot.fix, offset)
                    _state.update { it.copy(home = merge(page, snapshot.home, offset)) }
                }
                if (nextNearby != false && snapshot.fix != null) {
                    val offset = if (nextNearby == true) snapshot.nearby?.offset ?: 0 else 0
                    val page = repository.tasks(city.id, ward.id, true, snapshot.fix, offset)
                    _state.update { it.copy(nearby = merge(page, snapshot.nearby, offset)) }
                }
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                _state.update { it.copy(taskError = "Couldn't refresh the spots. Try again when connected.") }
            } finally {
                if (isActive) _state.update { it.copy(listBusy = false) }
            }
        }
    }

    private fun merge(page: TaskPage, previous: TaskPage?, offset: Int): TaskPage =
        if (offset == 0 || previous == null) page else previous.append(page)

    fun locate() = startAction {
        _state.update { it.copy(locationLabel = "Finding your location…", nearby = null) }
        val fix = capture.locate(500f)
        _state.update { it.copy(fix = fix, locationLabel = if (fix == null) "Location unavailable" else "Location available") }
        refreshTasks()
    }

    fun denyLocation(proof: Boolean) {
        _state.update { it.copy(fix = null, nearby = null,
            actionError = if (proof) "Turn on precise location permission to capture cleanup proof." else null,
            locationLabel = "Location permission is off. You can still view your ward.") }
        refreshTasks()
    }

    fun openDetails(report: Report) {
        detailLoad?.cancel()
        _state.update { it.copy(detail = report, canClean = false, detailBusy = true, actionError = null) }
        detailLoad = viewModelScope.launch {
            try {
                val latest = repository.spot(report.id)
                    ?: throw IllegalStateException("This spot is no longer available.")
                val allowed = repository.userId != null && latest.status != "cleared" && repository.canClean(report.id)
                _state.update { it.copy(detail = latest.copy(distance_m = distance(latest, it.fix)?.toDouble()), canClean = allowed) }
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                _state.update { it.copy(actionError = "Couldn't confirm the current spot or assignment. Refresh to try again.",
                    signedIn = repository.userId != null) }
            } finally {
                if (isActive) _state.update { it.copy(detailBusy = false) }
            }
        }
    }

    fun closeDetails() {
        detailLoad?.cancel()
        action?.cancel()
        _state.update { it.copy(detail = null, canClean = false, detailBusy = false, actionError = null, message = null) }
    }

    fun refreshWorker() {
        if (repository.userId == null) return
        viewModelScope.launch {
            try {
                val worker = repository.workerContext()
                _state.update { it.copy(worker = worker, signedIn = repository.userId != null) }
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                _state.update { it.copy(signedIn = repository.userId != null) }
            }
        }
    }

    fun signIn(link: String, phone: String, code: String, complete: () -> Unit) = startAction {
        if (link.isNotBlank()) repository.signInWithOfficeLink(link)
        else repository.verifyCode(normalizePhone(phone), code.trim())
        _state.update { it.copy(signedIn = true) }
        queue.resume(repository.userId, afterSignIn = true)
        updateUploads()
        refreshWorker()
        state.value.detail?.let(::openDetails)
        complete()
    }

    fun requestCode(phone: String, complete: () -> Unit) = startAction {
        repository.requestCode(normalizePhone(phone))
        complete()
    }

    private fun normalizePhone(input: String): String {
        val phone = input.filter { it.isDigit() || it == '+' }
        return when {
            phone.matches(Regex("^\\+[1-9][0-9]{7,14}$")) -> phone
            phone.matches(Regex("^[0-9]{10}$")) -> "+91$phone"
            phone.matches(Regex("^91[0-9]{10}$")) -> "+$phone"
            else -> throw IllegalArgumentException("Enter a valid mobile number.")
        }
    }

    fun signOut() = startAction {
        repository.signOut()
        _state.update { it.copy(signedIn = false, worker = null, canClean = false, uploads = emptyList()) }
        abandonProof()
    }

    fun beginCapture(launchCamera: () -> Unit) = startAction {
        val report = state.value.detail ?: return@startAction
        val owner = repository.userId ?: throw IllegalStateException("Sign in to submit cleanup proof.")
        val worker = repository.workerContext()
        check(worker.worker_id != null && repository.canClean(report.id)) {
            "This spot is resolved or your office assignment does not cover it."
        }
        check(state.value.uploads.none { it.job.taskId == report.task_id && it.pending }) {
            "Cleanup proof for this spot is already in the upload queue."
        }
        val fix = requireFix(report, worker)
        _state.update { it.copy(worker = worker, fix = fix, locationLabel = "Location available", review = null) }
        cameraFile.delete()
        reviewFile.delete()
        capturedReport = report
        captureOwner = owner
        launchCamera()
    }

    fun cameraResult(saved: Boolean) {
        if (!saved) {
            cameraFile.delete()
            return
        }
        startAction {
            val report = capturedReport ?: throw IllegalStateException("Open the spot and capture a new photo.")
            val owner = captureOwner ?: throw IllegalStateException("Sign in and capture a new photo.")
            val worker = state.value.worker ?: throw IllegalStateException("Refresh your assignment and try again.")
            val capturedAt = cameraFile.lastModified().takeIf { it > 0 } ?: System.currentTimeMillis()
            val fix = requireFix(report, worker)
            check(abs(fix.time - capturedAt) <= 30_000) { "GPS took too long. Capture a new photo." }
            withContext(Dispatchers.IO) { capture.preparePhoto() }
            val job = CleanupJob(UUID.randomUUID().toString(), report.id, report.task_id, owner, report.title, fix, capturedAt)
            _state.update { it.copy(review = CaptureReview(job)) }
        }
    }

    private suspend fun requireFix(report: Report, worker: WorkerContext): Fix {
        val fix = capture.locate(worker.proof_accuracy_m, precise = true)
            ?: throw IllegalStateException("Couldn't get a precise GPS reading. Turn on precise location and try again outdoors.")
        check((distance(report, fix) ?: Float.MAX_VALUE) <= worker.proof_radius_m) {
            "You are too far from the reported spot. Move closer and capture the cleanup photo again."
        }
        return fix
    }

    fun confirmPhoto() {
        _state.update { it.copy(review = it.review?.copy(confirmed = true)) }
    }

    fun abandonProof() {
        cameraFile.delete()
        reviewFile.delete()
        _state.update { it.copy(review = null) }
    }

    fun submit() = startAction {
        val review = state.value.review ?: return@startAction
        check(review.confirmed && repository.userId == review.job.userId) { "Review the photo and sign in again." }
        withContext(Dispatchers.IO) { queue.add(review.job, reviewFile) }
        updateUploads()
        _state.update { it.copy(review = null, message = "Cleanup saved to the upload queue.") }
    }

    fun retryUpload(upload: Upload) {
        queue.retry(upload)
        updateUploads()
    }

    fun discardUpload(upload: Upload) {
        queue.discard(upload)
        updateUploads()
    }

    private fun updateUploads() {
        _state.update { it.copy(uploads = queue.uploads(repository.userId), signedIn = repository.userId != null) }
    }

    fun clearMessage() {
        _state.update { it.copy(message = null, actionError = null) }
    }

    private fun startAction(block: suspend () -> Unit) {
        if (action?.isActive == true) return
        action = viewModelScope.launch {
            _state.update { it.copy(actionError = null, actionBusy = true) }
            try {
                block()
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                val message = when (error) {
                    is ApiError -> if (error.status in 400..499 &&
                        error.message?.contains("session", ignoreCase = true) == true) error.message
                        else "The server couldn't complete this action. Check your sign-in and try again."
                    is IllegalArgumentException, is IllegalStateException -> error.message
                    else -> null
                }
                _state.update { it.copy(actionError = message ?: "Couldn't complete this action. Check your connection and try again.",
                    signedIn = repository.userId != null) }
            } finally {
                _state.update { it.copy(actionBusy = false) }
            }
        }
    }
}

private fun distance(report: Report, fix: Fix?): Float? {
    if (fix == null) return null
    return FloatArray(1).apply { Location.distanceBetween(report.lat, report.lng, fix.lat, fix.lng, this) }[0]
}
