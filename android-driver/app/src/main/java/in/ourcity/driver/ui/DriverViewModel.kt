package `in`.ourcity.driver.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import `in`.ourcity.driver.data.City
import `in`.ourcity.driver.data.Report
import `in`.ourcity.driver.data.SupabaseRepository
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

data class ReportWithDistance(val report: Report, val distanceMetres: Double?)

data class DriverUiState(
    val loading: Boolean = true,
    val cities: List<City> = emptyList(),
    val selectedCity: City? = null,
    val reports: List<ReportWithDistance> = emptyList(),
    val error: String? = null,
)

class DriverViewModel(application: Application) : AndroidViewModel(application) {
    private val repository = SupabaseRepository()
    private val _state = MutableStateFlow(DriverUiState())
    val state: StateFlow<DriverUiState> = _state.asStateFlow()
    private var location: Pair<Double, Double>? = null
    private var reportLoad: Job? = null

    private val preferences = application.getSharedPreferences("driver-settings", Application.MODE_PRIVATE)

    init { loadCities() }

    fun loadCities() = viewModelScope.launch {
        _state.value = _state.value.copy(loading = true, error = null)
        runCatching { repository.cities() }
            .onSuccess { cities ->
                val savedId = preferences.getInt("selected-city-id", -1)
                val savedCity = cities.firstOrNull { it.id == savedId }
                _state.value = _state.value.copy(loading = false, cities = cities, selectedCity = savedCity)
                if (savedCity != null) loadReports()
            }
            .onFailure { _state.value = _state.value.copy(loading = false, error = "Couldn't load cities. Check the backend configuration and connection.") }
    }

    fun selectCity(city: City) {
        preferences.edit().putInt("selected-city-id", city.id).apply()
        _state.value = _state.value.copy(selectedCity = city, reports = emptyList())
        loadReports()
    }

    fun setLocation(lat: Double, lng: Double) {
        location = lat to lng
        if (_state.value.selectedCity != null) loadReports()
    }

    fun loadReports() {
        val city = _state.value.selectedCity ?: return
        reportLoad?.cancel()
        _state.value = _state.value.copy(loading = true, error = null)
        reportLoad = viewModelScope.launch {
            val result = runCatching { repository.reports(city.id) }
            ensureActive()
            result.onSuccess { reports ->
                val sorted = reports.map { ReportWithDistance(it, location?.let { point -> distance(point.first, point.second, it.lat, it.lng) }) }
                    .sortedWith(compareBy<ReportWithDistance> { it.distanceMetres == null }.thenBy { it.distanceMetres })
                _state.value = _state.value.copy(loading = false, reports = sorted)
            }.onFailure {
                _state.value = _state.value.copy(loading = false, error = "Couldn't load reports. Check your connection and retry.")
            }
        }
    }

    private fun distance(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
        val radius = 6_371_000.0
        val dLat = Math.toRadians(lat2 - lat1)
        val dLng = Math.toRadians(lng2 - lng1)
        val a = sin(dLat / 2) * sin(dLat / 2) + cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLng / 2) * sin(dLng / 2)
        return radius * 2 * atan2(sqrt(a), sqrt(1 - a))
    }
}
