package `in`.ourcity.driver.data

import kotlinx.serialization.Serializable

@Serializable
data class City(val id: Int, val name: String, val slug: String)

@Serializable
data class Ward(val id: Long, val name: String, val code: String? = null, val zone: String? = null) {
    val subtitle get() = listOfNotNull(zone, code?.let { "#$it" }).joinToString(" · ")
}

@Serializable
data class Report(
    val id: String,
    val task_id: String,
    val lat: Double,
    val lng: Double,
    val photo_url: String? = null,
    val thumb_url: String? = null,
    val landmark: String? = null,
    val area_name: String? = null,
    val status: String,
    val created_at: String,
    val city_name: String? = null,
    val ward_name: String? = null,
    val ward_code: String? = null,
    val category: String? = null,
    val severity: Int? = null,
    val distance_m: Double? = null,
    val observations: Int? = null,
    val chronic: Boolean = false,
) {
    val title get() = landmark ?: area_name ?: "Reported spot"
    val waste get() = category.orEmpty().replace('_', ' ').replaceFirstChar { it.uppercase() }
    val severityLabel get() = listOf("Minor", "Moderate", "Severe", "Critical").getOrNull((severity ?: 0) - 1)
    val statusLabel get() = when (status) {
        "cleared" -> "Resolved"
        "in_progress" -> "In progress"
        else -> "Open"
    }
}

@Serializable
data class TaskPage(val total: Int, val items: List<Report>, val offset: Int = items.size) {
    fun append(page: TaskPage) =
        page.copy(items = (items + page.items).distinctBy { it.task_id }, offset = offset + page.items.size)

    val hasMore get() = offset < total
}

@Serializable
data class Vehicle(val registration_number: String, val vehicle_class: String, val shift: String)

@Serializable
data class WorkerContext(
    val worker_id: String? = null,
    val wards: List<Long>,
    val vehicles: List<Vehicle>,
    val proof_radius_m: Double,
    val proof_accuracy_m: Float,
    val submitted_today: Int,
)

@Serializable
data class SessionUser(val id: String)

@Serializable
data class DriverSession(
    val access_token: String,
    val refresh_token: String,
    val expires_at: Long? = null,
    val expires_in: Long = 3600,
    val user: SessionUser,
)

@Serializable
data class Fix(val lat: Double, val lng: Double, val accuracy: Float, val time: Long)

@Serializable
data class CleanupJob(
    val id: String,
    val reportId: String,
    val taskId: String,
    val userId: String,
    val title: String,
    val fix: Fix,
    val capturedAt: Long,
)
