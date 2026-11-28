package `in`.ourcity.driver.ui

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ElevatedButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import `in`.ourcity.driver.BuildConfig

@Composable
fun DriverApp(viewModel: DriverViewModel = viewModel()) {
    var showSetup by remember { mutableStateOf(false) }
    val configured = BuildConfig.SUPABASE_URL.isNotBlank() && BuildConfig.SUPABASE_ANON_KEY.isNotBlank()
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val locationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) lastLocation(context)?.let { viewModel.setLocation(it.latitude, it.longitude) }
    }

    Column(modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        AppHeader()
        Column(
            modifier = Modifier.weight(1f).padding(horizontal = 20.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
        if (!configured) {
            SetupCard(showDetails = showSetup, onToggle = { showSetup = !showSetup })
        } else {
            Text("Ready to work", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text("Choose a city, then use your location to put the nearest open spots first.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            ElevatedButton(
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.elevatedButtonColors(containerColor = MaterialTheme.colorScheme.secondaryContainer),
                onClick = {
                if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                    lastLocation(context)?.let { viewModel.setLocation(it.latitude, it.longitude) }
                } else locationPermission.launch(Manifest.permission.ACCESS_FINE_LOCATION)
            }) { Text("Use my location for distance sorting", fontWeight = FontWeight.SemiBold) }
            if (state.loading) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp); Text("Updating spots…") }
            state.error?.let {
                ErrorCard(it)
                Button(onClick = {
                    if (state.selectedCity != null) viewModel.loadReports() else viewModel.loadCities()
                }) { Text("Retry") }
            }
            LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { SectionLabel(if (state.selectedCity == null) "Select working city" else "Change working city") }
                items(state.cities, key = { it.id }) { city ->
                    CityCard(city.name, selected = state.selectedCity?.id == city.id, onClick = { viewModel.selectCity(city) })
                }
                state.selectedCity?.let { selectedCity ->
                    item { Spacer(Modifier.height(6.dp)); SectionLabel("Open spots in ${selectedCity.name}") }
                    if (state.reports.isEmpty() && !state.loading) item { EmptyState() }
                    items(state.reports, key = { it.report.id }) { item ->
                        ReportCard(item)
                    }
                }
            }
        }
        }
    }
}

@Composable
private fun AppHeader() {
    Box(modifier = Modifier.fillMaxWidth().background(OurCityBlue).padding(horizontal = 20.dp, vertical = 22.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("OURCITY", color = Color(0xFFBAE6FD), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
            Text("Cleanup Driver", color = Color.White, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text("Find reported waste spots and get directions", color = Color(0xFFE0F2FE), style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
private fun SetupCard(showDetails: Boolean, onToggle: () -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer), shape = RoundedCornerShape(18.dp)) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Connect the backend", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Text("This development build needs the existing Supabase project settings.")
            Button(onClick = onToggle) { Text(if (showDetails) "Hide setup details" else "Show setup details") }
            if (showDetails) Text("Copy local.properties.example to local.properties and set SUPABASE_URL and SUPABASE_ANON_KEY. Use a publishable or anon key, never a service-role key.")
        }
    }
}

@Composable
private fun SectionLabel(text: String) = Text(text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)

@Composable
private fun CityCard(name: String, selected: Boolean, onClick: () -> Unit) {
    val color = if (selected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface
    Card(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable(onClick = onClick),
        colors = CardDefaults.cardColors(containerColor = color),
        elevation = CardDefaults.cardElevation(defaultElevation = if (selected) 1.dp else 0.dp),
        shape = RoundedCornerShape(16.dp),
    ) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 15.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text(if (selected) "Showing open reports" else "Tap to view available spots", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (selected) AssistChip(onClick = onClick, label = { Text("Selected") }, colors = AssistChipDefaults.assistChipColors(containerColor = MaterialTheme.colorScheme.secondaryContainer))
        }
    }
}

@Composable
private fun ReportCard(item: ReportWithDistance) {
    val context = LocalContext.current
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(defaultElevation = 1.dp), shape = RoundedCornerShape(18.dp)) {
        Column(Modifier.padding(17.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                Text(item.report.landmark ?: item.report.area_name ?: "Reported garbage spot", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                AssistChip(onClick = {}, label = { Text("Open") }, colors = AssistChipDefaults.assistChipColors(containerColor = Color(0xFFFFEDD5), labelColor = Color(0xFF9A3412)))
            }
            item.report.description?.takeIf { it.isNotBlank() }?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            Text(item.report.area_name ?: "Area unavailable", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(item.distanceMetres?.let { "${it.toInt()} m away" } ?: "Newest first — enable location for distance", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.secondary, fontWeight = FontWeight.SemiBold)
            Button(onClick = { openDirections(context, item.report.lat, item.report.lng) }) {
                Text("Get directions")
            }
        }
    }
}

private fun openDirections(context: Context, latitude: Double, longitude: Double) {
    val directionsUrl = Uri.parse("https://www.google.com/maps/dir/").buildUpon()
        .appendQueryParameter("api", "1")
        .appendQueryParameter("destination", "$latitude,$longitude")
        .appendQueryParameter("travelmode", "driving")
        .build()
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, directionsUrl))
    } catch (_: ActivityNotFoundException) {
        Toast.makeText(context, "Install a maps app or browser to open directions.", Toast.LENGTH_LONG).show()
    }
}

@Composable
private fun ErrorCard(message: String) {
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFFFEE4E2)), shape = RoundedCornerShape(14.dp)) {
        Text(message, Modifier.padding(14.dp), color = MaterialTheme.colorScheme.error, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun EmptyState() {
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant), shape = RoundedCornerShape(16.dp)) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("No open spots here", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Text("New approved reports will appear when you refresh or reopen the app.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

private fun lastLocation(context: Context): android.location.Location? {
    val manager = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    return listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
        .firstNotNullOfOrNull { provider -> runCatching { manager.getLastKnownLocation(provider) }.getOrNull() }
}
