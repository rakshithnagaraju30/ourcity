package `in`.ourcity.driver.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val OurCityBlue = Color(0xFF0C4A6E)
val OurCityBlueLight = Color(0xFFE0F2FE)
val OurCityGreen = Color(0xFF047857)
val OurCityGreenLight = Color(0xFFD1FAE5)
val Ink = Color(0xFF172033)
val MutedInk = Color(0xFF52606D)
val Canvas = Color(0xFFF6F8FB)

private val OurCityColors = lightColorScheme(
    primary = OurCityBlue,
    onPrimary = Color.White,
    primaryContainer = OurCityBlueLight,
    onPrimaryContainer = OurCityBlue,
    secondary = OurCityGreen,
    onSecondary = Color.White,
    secondaryContainer = OurCityGreenLight,
    onSecondaryContainer = OurCityGreen,
    background = Canvas,
    onBackground = Ink,
    surface = Color.White,
    onSurface = Ink,
    surfaceVariant = Color(0xFFEAF0F5),
    onSurfaceVariant = MutedInk,
    error = Color(0xFFB42318),
)

@Composable
fun OurCityTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = OurCityColors, content = content)
}
