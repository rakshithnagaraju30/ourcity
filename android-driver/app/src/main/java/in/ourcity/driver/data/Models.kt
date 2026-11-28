package `in`.ourcity.driver.data

import kotlinx.serialization.Serializable

@Serializable
data class City(val id: Int, val name: String, val slug: String)

@Serializable
data class Report(
    val id: String,
    val lat: Double,
    val lng: Double,
    val photo_url: String? = null,
    val description: String? = null,
    val landmark: String? = null,
    val area_name: String? = null,
    val status: String,
    val created_at: String,
    val city_id: Int? = null,
)
