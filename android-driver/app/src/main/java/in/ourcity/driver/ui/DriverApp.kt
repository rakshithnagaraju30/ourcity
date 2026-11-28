package `in`.ourcity.driver.ui

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import coil.compose.AsyncImage
import `in`.ourcity.driver.BuildConfig
import `in`.ourcity.driver.R
import `in`.ourcity.driver.data.Report
import `in`.ourcity.driver.data.Upload
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@Composable
fun DriverApp(viewModel: DriverViewModel = viewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var changeArea by rememberSaveable { mutableStateOf(false) }
    var showSignIn by rememberSaveable { mutableStateOf(false) }
    var activity by rememberSaveable { mutableStateOf(false) }
    var forProof by rememberSaveable { mutableStateOf(false) }
    val cameraContract = remember {
        object : ActivityResultContracts.TakePicture() {
            override fun createIntent(context: Context, input: Uri): Intent =
                super.createIntent(context, input)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
    }
    val camera = rememberLauncherForActivityResult(cameraContract, viewModel::cameraResult)
    val takePhoto = {
        camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.proof", viewModel.cameraFile))
    }
    val location = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
        if (forProof && grants[Manifest.permission.ACCESS_FINE_LOCATION] == true) viewModel.beginCapture(takePhoto)
        else if (!forProof && grants.values.any { it }) viewModel.locate()
        else viewModel.denyLocation(forProof)
    }
    fun useLocation(proof: Boolean) {
        forProof = proof
        val fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (proof && fine) viewModel.beginCapture(takePhoto)
        else if (!proof && (fine || coarse)) viewModel.locate()
        else location.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
    }

    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.foreground() }
    val goBack = {
        when {
            state.review != null -> viewModel.abandonProof()
            state.detail != null -> viewModel.closeDetails()
            activity -> activity = false
            else -> changeArea = false
        }
    }
    BackHandler(state.review != null || state.detail != null || activity || changeArea, onBack = goBack)

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).statusBarsPadding().navigationBarsPadding()) {
        Header()
        when {
            BuildConfig.SUPABASE_URL.isBlank() || BuildConfig.SUPABASE_ANON_KEY.isBlank() ->
                Text("This build needs the OurCity backend settings.", Modifier.padding(20.dp))
            state.review != null -> {
                val review = state.review!!
                val report = state.detail
                ScreenColumn {
                    TextButton(onClick = goBack) { Text("Back to spot") }
                    Heading(if (review.confirmed) "Confirm cleanup" else "Review cleanup photo")
                    if (review.confirmed) {
                        Text("Before")
                        ProofImage(report?.photo_url, "Original report photo")
                    }
                    Text("After")
                    ProofImage(viewModel.reviewFile, "Cleanup photo", review.job.id)
                    Text("GPS proof ready · ±${review.job.fix.accuracy.toInt()} m")
                    Text(report?.ward_name.orEmpty())
                    Text(dateLabel(Instant.ofEpochMilli(review.job.capturedAt)))
                    if (state.actionBusy) LinearProgressIndicator(Modifier.fillMaxWidth())
                    state.actionError?.let { ErrorText(it) }
                    if (review.confirmed) {
                        Primary("Submit cleanup", !state.actionBusy, viewModel::submit)
                    } else {
                        Primary("Use photo", onClick = viewModel::confirmPhoto)
                        OutlinedButton(onClick = { useLocation(true) }, enabled = !state.actionBusy, modifier = Modifier.fillMaxWidth()) { Text("Retake") }
                    }
                }
            }
            state.detail != null -> {
                val report = state.detail!!
                ScreenColumn {
                    TextButton(onClick = goBack) { Text("Back to spots") }
                    Heading(report.title)
                    Text(listOfNotNull(report.ward_name, report.ward_code?.let { "#$it" }, report.city_name ?: state.city?.name).joinToString(" · "))
                    ProofImage(report.photo_url, "Original report photo")
                    Text(spotLabel(report), fontWeight = FontWeight.SemiBold)
                    report.area_name?.takeIf { it != report.title }?.let { Text(it) }
                    Text("Reported ${dateLabel(Instant.parse(report.created_at))} · ${ageLabel(report)}")
                    Text("${report.lat}, ${report.lng}")
                    report.distance_m?.let { Text(distanceLabel(it)) }
                    report.observations?.let { Text("$it ${if (it == 1) "observation" else "observations"}") }
                    if (report.chronic) Text("Recurring spot", fontWeight = FontWeight.Bold)
                    Primary("Get directions") { openDirections(context, report) }
                    if (state.detailBusy || state.actionBusy) LinearProgressIndicator(Modifier.fillMaxWidth())
                    when {
                        report.status == "cleared" -> Text("This spot is resolved.")
                        !state.signedIn -> OutlinedButton(onClick = { showSignIn = true }) { Text("Worker sign-in for cleanup") }
                        state.canClean -> OutlinedButton(onClick = { useLocation(true) }, enabled = !state.actionBusy,
                            modifier = Modifier.fillMaxWidth()) { Text("Proceed to cleanup") }
                        !state.detailBusy -> Text("Cleanup is unavailable for your current assignment.")
                    }
                    state.actionError?.let {
                        ErrorText(it)
                        TextButton(onClick = { viewModel.openDetails(report) }) { Text("Refresh spot") }
                    }
                    state.message?.let {
                        Text(it)
                        TextButton(onClick = { viewModel.closeDetails(); activity = true; viewModel.clearMessage() }) { Text("View cleanup activity") }
                    }
                }
            }
            activity -> ActivityScreen(state.uploads, goBack, viewModel::retryUpload, viewModel::discardUpload)
            changeArea || state.ward == null -> AreaScreen(state, viewModel, if (state.ward == null) null else goBack) {
                changeArea = false
            }
            else -> Dashboard(state, viewModel, { changeArea = true }, { activity = true },
                { showSignIn = true }, { useLocation(false) })
        }
    }
    if (showSignIn) SignInDialog(state, viewModel) { showSignIn = false; viewModel.clearMessage() }
}

@Composable
private fun Header() {
    Row(
        modifier = Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Image(painterResource(R.drawable.ourcity_wordmark), contentDescription = "OurCity",
            modifier = Modifier.width(128.dp).aspectRatio(475f / 137f))
        Text("Cleanup Driver", color = OurCityBlue, style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun AreaScreen(state: DriverUiState, vm: DriverViewModel, onBack: (() -> Unit)?, done: () -> Unit) {
    var pickCity by rememberSaveable { mutableStateOf(false) }
    val showCities = pickCity || state.city == null
    var query by rememberSaveable(showCities, state.city?.id) { mutableStateOf("") }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            onBack?.let { TextButton(onClick = it) { Text("Back to dashboard") } }
            Heading(if (showCities) "Choose a city" else "Choose a working ward")
            if (!showCities) {
                Text(state.city?.name.orEmpty())
                TextButton(onClick = { pickCity = true }) { Text("Change city") }
            }
            OutlinedTextField(query, { query = it }, singleLine = true,
                label = { Text(if (showCities) "Search cities" else "Search by ward name, number or zone") }, modifier = Modifier.fillMaxWidth())
            if (state.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            state.areaError?.let { ErrorText(it); TextButton(onClick = vm::loadAreas) { Text("Retry") } }
        }
        if (showCities) {
            val cities = state.cities.filter { it.name.contains(query.trim(), ignoreCase = true) }
            items(cities, key = { it.id }) { city ->
                OutlinedButton(onClick = { vm.selectCity(city); pickCity = false }, modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp)) { Text(city.name) }
            }
            if (cities.isEmpty() && !state.busy && state.areaError == null) item { Text("No matching cities.") }
        } else {
            val wards = state.wards.filter { "${it.name} ${it.subtitle}".contains(query.trim(), ignoreCase = true) }
            items(wards, key = { it.id }) { ward ->
                OutlinedButton(onClick = { vm.selectWard(ward); done() }, modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp)) {
                    Text(listOf(ward.name, ward.subtitle).filter { it.isNotEmpty() }.joinToString(" · "))
                }
            }
            if (wards.isEmpty() && !state.busy && state.areaError == null) item { Text("No matching wards.") }
        }
    }
}

@Composable
private fun Dashboard(state: DriverUiState, vm: DriverViewModel, changeArea: () -> Unit, activity: () -> Unit,
    signIn: () -> Unit, locate: () -> Unit) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Heading(state.ward?.name.orEmpty())
            Text(listOfNotNull(state.city?.name, state.ward?.subtitle?.takeIf { it.isNotBlank() }).joinToString(" · "))
            TextButton(onClick = changeArea) { Text("Change working area") }
            Text(state.locationLabel)
            TextButton(onClick = locate, enabled = !state.actionBusy) { Text("Use my location") }
            if (!state.signedIn) TextButton(onClick = signIn) { Text("Worker sign-in") }
            else {
                val worker = state.worker
                Text(if (worker != null && worker.worker_id == null) "Worker account inactive" else "Signed in")
                worker?.vehicles?.forEach { Text("Vehicle ${it.registration_number} · ${it.shift}") }
                TextButton(onClick = vm::signOut) { Text("Sign out") }
            }
            state.worker?.takeIf { it.worker_id != null }?.let { Text("${it.submitted_today} submitted today") }
            TextButton(onClick = activity) { Text("Cleanup activity · ${state.uploads.count { it.pending }} pending") }
            Row {
                if (state.listBusy || state.busy) CircularProgressIndicator(Modifier.size(24.dp))
                TextButton(onClick = vm::refresh) { Text("Refresh") }
            }
            state.actionError?.let { ErrorText(it) }
            state.areaError?.let { ErrorText(it) }
            state.taskError?.let { ErrorText(it) }
            Heading("My ward${state.home?.let { " · ${it.total} unresolved" }.orEmpty()}")
        }
        if (state.home?.total == 0) item { Text("No unresolved spots in this ward.") }
        items(state.home?.items.orEmpty(), key = { it.task_id }) { report -> ReportCard(report, vm::openDetails) }
        if (state.home?.hasMore == true) item {
            OutlinedButton(onClick = { vm.refreshTasks(false) }, enabled = !state.listBusy) { Text("Load more ward spots") }
        }
        item { Heading("Nearby spots") }
        if (state.fix == null) item { Text("Use your location to find spots in nearby wards.") }
        if (state.nearby?.total == 0) item { Text("No unresolved spots in nearby wards.") }
        items(state.nearby?.items.orEmpty(), key = { "nearby-${it.task_id}" }) { report -> ReportCard(report, vm::openDetails) }
        if (state.nearby?.hasMore == true) item {
            OutlinedButton(onClick = { vm.refreshTasks(true) }, enabled = !state.listBusy) { Text("Load more nearby spots") }
        }
    }
}

@Composable
private fun ReportCard(report: Report, open: (Report) -> Unit) {
    Card(onClick = { open(report) }, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            AsyncImage(report.thumb_url ?: report.photo_url, "Reported spot thumbnail",
                Modifier.size(76.dp).clip(RoundedCornerShape(10.dp)), contentScale = ContentScale.Crop)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(report.title, fontWeight = FontWeight.Bold)
                Text(listOfNotNull(report.ward_name, report.ward_code?.let { "#$it" }).joinToString(" · "))
                Text(spotLabel(report))
                Text(listOfNotNull(report.distance_m?.let(::distanceLabel), ageLabel(report)).joinToString(" · "))
            }
        }
    }
}

@Composable
private fun ActivityScreen(uploads: List<Upload>, back: () -> Unit, retry: (Upload) -> Unit, discard: (Upload) -> Unit) {
    var remove by remember { mutableStateOf<Upload?>(null) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item { TextButton(onClick = back) { Text("Back to dashboard") }; Heading("Cleanup activity") }
        if (uploads.isEmpty()) item { Text("No cleanup activity for this account on this phone.") }
        items(uploads, key = { it.job.id }) { upload ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(upload.job.title, fontWeight = FontWeight.Bold)
                    Text(upload.state)
                    upload.message?.let { Text(it) }
                    if (!upload.pending && upload.state != "Submitted") {
                        Row {
                            TextButton(onClick = { retry(upload) }) { Text("Retry upload") }
                            TextButton(onClick = { remove = upload }) { Text("Discard proof") }
                        }
                    }
                }
            }
        }
    }
    remove?.let { upload ->
        AlertDialog(onDismissRequest = { remove = null }, title = { Text("Discard this proof?") },
            text = { Text("The saved photo and upload will be removed from this phone.") },
            confirmButton = { TextButton(onClick = { discard(upload); remove = null }) { Text("Discard") } },
            dismissButton = { TextButton(onClick = { remove = null }) { Text("Keep proof") } })
    }
}

@Composable
private fun SignInDialog(state: DriverUiState, vm: DriverViewModel, close: () -> Unit) {
    var useSms by remember { mutableStateOf(false) }
    var phone by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var link by remember { mutableStateOf("") }
    var requested by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (!state.actionBusy) close() },
        title = { Text("Worker sign-in") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (useSms) {
                    OutlinedTextField(phone, { phone = it; requested = false; code = "" }, label = { Text("Mobile number") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), singleLine = true)
                    TextButton(onClick = { vm.requestCode(phone) { requested = true } }, enabled = !state.actionBusy && phone.isNotBlank()) { Text("Send code") }
                    if (requested) OutlinedTextField(code, { code = it }, label = { Text("SMS code") }, singleLine = true,
                        visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword))
                } else {
                    Text("Paste the one-time link issued by your office.")
                    OutlinedTextField(link, { link = it }, label = { Text("Office sign-in link") }, singleLine = true,
                        visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
                }
                TextButton(onClick = { useSms = !useSms; vm.clearMessage() }, enabled = !state.actionBusy) {
                    Text(if (useSms) "Use office sign-in link" else "Use SMS code")
                }
                if (state.actionBusy) LinearProgressIndicator(Modifier.fillMaxWidth())
                state.actionError?.let { ErrorText(it) }
            }
        },
        confirmButton = {
            TextButton(onClick = { vm.signIn(if (useSms) "" else link, phone, code, close) },
                enabled = !state.actionBusy && (if (useSms) requested && code.isNotBlank() else link.isNotBlank())) { Text("Sign in") }
        },
        dismissButton = { TextButton(onClick = close, enabled = !state.actionBusy) { Text("Cancel") } },
    )
}

@Composable
private fun ScreenColumn(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
}

@Composable
private fun Heading(value: String) = Text(value, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)

@Composable
private fun Primary(label: String, enabled: Boolean = true, onClick: () -> Unit) {
    Button(onClick, Modifier.fillMaxWidth().heightIn(min = 52.dp), enabled = enabled) { Text(label) }
}

@Composable
private fun ProofImage(model: Any?, description: String, imageId: String? = null) {
    if (model == null) {
        Text("Photo unavailable")
        return
    }
    val context = LocalContext.current
    val request = remember(model, imageId) {
        coil.request.ImageRequest.Builder(context).data(model).apply {
            if (imageId != null) memoryCacheKey(imageId).diskCachePolicy(coil.request.CachePolicy.DISABLED)
        }.build()
    }
    AsyncImage(request, description, Modifier.fillMaxWidth().height(220.dp).clip(RoundedCornerShape(12.dp)),
        contentScale = ContentScale.Fit)
}

@Composable
private fun ErrorText(message: String) = Text(message, color = MaterialTheme.colorScheme.error)

private fun spotLabel(report: Report) =
    listOfNotNull(report.severityLabel, report.waste.takeIf { it.isNotBlank() }, report.statusLabel).joinToString(" · ")

private fun dateLabel(value: Instant) = DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm")
    .withZone(ZoneId.systemDefault()).format(value)

private fun ageLabel(report: Report): String {
    val hours = Duration.between(Instant.parse(report.created_at), Instant.now()).toHours().coerceAtLeast(0)
    return when {
        hours == 0L -> "Less than an hour ago"
        hours < 24L -> "$hours h ago"
        else -> "${hours / 24} d ago"
    }
}

private fun distanceLabel(metres: Double) =
    if (metres < 1000) "${metres.toInt()} m away" else "${"%.1f".format(metres / 1000)} km away"

private fun openDirections(context: Context, report: Report) {
    val url = Uri.parse("https://www.google.com/maps/dir/").buildUpon()
        .appendQueryParameter("api", "1")
        .appendQueryParameter("destination", "${report.lat},${report.lng}")
        .appendQueryParameter("travelmode", "driving")
        .build()
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, url))
    } catch (_: ActivityNotFoundException) {
        Toast.makeText(context, "Install a maps app or browser to open directions.", Toast.LENGTH_LONG).show()
    }
}
