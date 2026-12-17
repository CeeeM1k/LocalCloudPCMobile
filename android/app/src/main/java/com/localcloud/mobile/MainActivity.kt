package com.localcloud.mobile

import android.Manifest
import android.content.ContentUris
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.Image
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Collections
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.CloudQueue
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.LightMode
import androidx.compose.material.icons.rounded.PhotoLibrary
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.localcloud.mobile.data.SyncSettingsStore
import com.localcloud.mobile.data.SyncFolderRule
import com.localcloud.mobile.sync.LocalCloudApi
import com.localcloud.mobile.sync.PcDiscoveryManager
import com.localcloud.mobile.sync.StoryItemInput
import com.localcloud.mobile.sync.WifiSyncWorker
import com.localcloud.mobile.ui.*
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.*

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { LocalCloudApp() }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LocalCloudApp() {
    val context = LocalContext.current
    val settingsStore = remember { SyncSettingsStore(context) }
    val discoveryManager = remember { PcDiscoveryManager(context) }
    val api = remember { LocalCloudApi() }
    val discoveredHosts by discoveryManager.hosts.collectAsState()
    val config by settingsStore.config.collectAsState()
    val syncRotation by rememberInfiniteTransition(label = "syncRotation").animateFloat(
        initialValue = 0f, targetValue = 360f,
        animationSpec = infiniteRepeatable(tween(900, easing = LinearEasing)), label = "syncRotation"
    )
    var currentTab by remember { mutableIntStateOf(0) }
    var photos by remember { mutableStateOf<List<DevicePhoto>>(emptyList()) }
    var selectedIds by remember { mutableStateOf<Set<Long>>(emptySet()) }
    var viewingIndex by remember { mutableStateOf<Int?>(null) }
    var pcConnected by remember { mutableStateOf(false) }
    var pcMissingFiles by remember { mutableIntStateOf(Int.MAX_VALUE) }
    var physicalPcHashes by remember { mutableStateOf<Set<String>>(emptySet()) }
    var gridColumns by rememberSaveable { mutableIntStateOf(3) }
    var storyGroups by remember { mutableStateOf<List<com.localcloud.mobile.sync.StoryGroup>>(emptyList()) }
    var pendingDelete by remember { mutableStateOf<List<DevicePhoto>?>(null) }
    var deleteAwaitingSystem by remember { mutableStateOf<List<DevicePhoto>?>(null) }
    val scope = rememberCoroutineScope()
    val isoTimeFormat = remember {
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
    }
    val finalizeDelete: (List<DevicePhoto>) -> Unit = { targets ->
        val ids = targets.map { it.id }.toSet()
        photos = photos.filterNot { it.id in ids }
        selectedIds = selectedIds - ids
        val hashes = targets.mapNotNull { config.syncedPhotoHashes[it.id] }
            .filter { it in physicalPcHashes }
            .distinct()
        if (hashes.isNotEmpty() && config.pcHostUrl.isNotBlank() && config.deviceToken.isNotBlank()) {
            scope.launch {
                val trashed = runCatching { api.deleteOnPc(config.pcHostUrl, config.deviceToken, hashes) }.getOrDefault(0)
                if (trashed > 0) {
                    Toast.makeText(context, "Копии перенесены в корзину на ПК", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }
    val deleteLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult()
    ) { result ->
        val targets = deleteAwaitingSystem.orEmpty()
        deleteAwaitingSystem = null
        if (result.resultCode == android.app.Activity.RESULT_OK) {
            finalizeDelete(targets)
        } else if (targets.isNotEmpty()) {
            Toast.makeText(context, "Удаление отменено", Toast.LENGTH_SHORT).show()
        }
    }
    fun confirmDelete() {
        val targets = pendingDelete ?: return
        pendingDelete = null
        if (targets.isEmpty()) return
        if (Build.VERSION.SDK_INT >= 30) {
            runCatching {
                deleteAwaitingSystem = targets
                val pendingIntent = MediaStore.createDeleteRequest(
                    context.contentResolver,
                    targets.map { it.uri }
                )
                deleteLauncher.launch(IntentSenderRequest.Builder(pendingIntent).build())
            }.onFailure {
                deleteAwaitingSystem = null
                finalizeDelete(targets)
            }
        } else {
            val anyDeleted = targets.any { photo ->
                runCatching { context.contentResolver.delete(photo.uri, null, null) }.getOrDefault(0) > 0
            }
            if (anyDeleted) finalizeDelete(targets)
            else Toast.makeText(context, "Не удалось удалить фото", Toast.LENGTH_SHORT).show()
        }
    }
    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { photos = queryDevicePhotos(context) }
    val requestSync = {
        val selected = photos.filter { photo ->
            config.syncFolders.any { rule ->
                rule.enabled && (photo.folder.equals(rule.path.trim('/'), true) || photo.folder.startsWith("${rule.path.trim('/')}/", true))
            }
        }
        val needsUpload = selected.count { photo ->
            val knownHash = config.syncedPhotoHashes[photo.id]
            knownHash == null || knownHash !in physicalPcHashes
        }
        when {
            !pcConnected -> {
                currentTab = 2
                Toast.makeText(context, "Компьютер не отвечает: проверьте подключение в настройках", Toast.LENGTH_LONG).show()
            }
            config.deviceToken.isBlank() && config.pairingCode.isBlank() -> {
                // Ведём пользователя туда, где можно пересканировать QR-код.
                currentTab = 2
                Toast.makeText(context, "Устройство не сопряжено: отсканируйте QR-код на компьютере в настройках", Toast.LENGTH_LONG).show()
            }
            selected.isEmpty() -> Toast.makeText(context, "Синхронизировать нечего: выберите папки с фото в настройках", Toast.LENGTH_SHORT).show()
            needsUpload == 0 -> Toast.makeText(context, "Синхронизировать нечего: все выбранные фото уже сохранены на ПК", Toast.LENGTH_SHORT).show()
            config.syncInProgress -> Toast.makeText(context, "Синхронизация уже выполняется", Toast.LENGTH_SHORT).show()
            else -> WifiSyncWorker.syncNow(context)
        }
    }

    LaunchedEffect(Unit) {
        discoveryManager.startDiscovery()
        WifiSyncWorker.schedulePeriodic(context, config.wifiOnly, config.chargingOnly)
        val perms = if (Build.VERSION.SDK_INT >= 33) {
            arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO)
        } else if (Build.VERSION.SDK_INT >= 30) {
            arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        } else {
            arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE)
        }
        permissionLauncher.launch(perms)
    }
    DisposableEffect(Unit) { onDispose { discoveryManager.stopDiscovery() } }

    LaunchedEffect(config.pcHostUrl) {
        pcConnected = config.pcHostUrl.isNotBlank() &&
            api.handshake(config.pcHostUrl).isSuccess
    }
    LaunchedEffect(config.pcHostUrl, config.deviceToken, config.lastSyncTimestamp, pcConnected, currentTab) {
        if (!pcConnected) {
            pcMissingFiles = Int.MAX_VALUE
            physicalPcHashes = emptySet()
            return@LaunchedEffect
        }
        val manifestResult = runCatching { api.fetchSyncManifest(config.pcHostUrl, config.deviceToken) }
        var manifest = manifestResult.getOrNull()
        if (manifest == null && config.pairingCode.isNotBlank()
            && manifestResult.exceptionOrNull()?.message?.contains("401") == true
        ) {
            // 401 — токен устройства больше не действителен (например, код
            // сопряжения на ПК был перевыпущен). Тихо перепрягаемся по
            // сохранённому коду и повторяем запрос один раз.
            // api.pair уже возвращает Result<String> — повторно оборачивать не нужно.
            val freshToken = api
                .pair(config.pcHostUrl, config.pairingCode, config.pairedUserId.ifBlank { null })
                .getOrNull()
            if (!freshToken.isNullOrBlank()) {
                settingsStore.update { it.copy(deviceToken = freshToken) }
                manifest = runCatching { api.fetchSyncManifest(config.pcHostUrl, freshToken) }.getOrNull()
            }
        }
        if (manifest != null) {
            pcMissingFiles = manifest.missingFileCount
            physicalPcHashes = manifest.physicallyPresentHashes
        }
        // При сетевой ошибке сохраняем последнее известное состояние: бейджи
        // синхронизации не должны массово превращаться в «не синхронизировано».
    }
    // Новые папки на телефоне автоматически добавляются в список синхронизации
    // (включены), чтобы синхронизировались ВСЕ папки с фото, а не только четыре
    // стандартных. Пользователь может отключить лишние в настройках.
    LaunchedEffect(photos) {
        if (photos.isEmpty()) return@LaunchedEffect
        val known = config.syncFolders.map { it.path.trim('/').lowercase(Locale.US) }.toSet()
        val freshFolders = photos
            .map { it.folder.trim('/') }
            .filter { it.isNotBlank() }
            .distinct()
            .filterNot { it.lowercase(Locale.US) in known }
        if (freshFolders.isNotEmpty()) {
            settingsStore.update { current ->
                current.copy(
                    syncFolders = current.syncFolders + freshFolders.map { path ->
                        SyncFolderRule(
                            path = path,
                            label = path.substringAfterLast('/').ifBlank { "Другие" },
                            enabled = true
                        )
                    }
                )
            }
        }
    }
    // Сторис строит сервер тем же алгоритмом, что и веб-версия на ПК.
    LaunchedEffect(photos, pcConnected, config.pcHostUrl, config.deviceToken) {
        if (!pcConnected || photos.isEmpty()) {
            storyGroups = emptyList()
            return@LaunchedEffect
        }
        runCatching {
            api.fetchStories(
                config.pcHostUrl,
                config.deviceToken,
                photos.take(2000).map { photo ->
                    StoryItemInput(
                        id = photo.id.toString(),
                        name = photo.displayName,
                        folder = photo.folder,
                        takenAt = if (photo.takenAtMs > 0) isoTimeFormat.format(Date(photo.takenAtMs)) else ""
                    )
                }
            )
        }.onSuccess { storyGroups = it }.onFailure { storyGroups = emptyList() }
    }
    MaterialTheme(colorScheme = if (config.darkTheme) googleDarkColors else googleLightColors) {
    androidx.activity.compose.BackHandler(enabled = viewingIndex != null) { viewingIndex = null }

    if (viewingIndex != null) {
        PhotoViewerScreen(
            photos = photos, initialIndex = viewingIndex ?: 0,
            onBack = { viewingIndex = null },
            onDelete = { photo ->
                viewingIndex = null
                pendingDelete = listOf(photo)
            }
        )
    } else {
    val selectedPhotos = photos.filter { photo ->
        config.syncFolders.any { rule ->
            rule.enabled && (
                photo.folder.equals(rule.path.trim('/'), ignoreCase = true) ||
                    photo.folder.startsWith("${rule.path.trim('/')}/", ignoreCase = true)
                )
        }
    }
    val allPhotosVerified = selectedPhotos.isNotEmpty() &&
        selectedPhotos.all { photo ->
            config.syncedPhotoHashes[photo.id]?.let { it in physicalPcHashes } == true
        } && pcMissingFiles == 0
    val verifiedPhotoIds = config.syncedPhotoHashes
        .filterValues { it in physicalPcHashes }
        .keys
    val memories = remember(photos, storyGroups) {
        val byId = photos.associateBy { it.id.toString() }
        storyGroups.mapNotNull { story ->
            val first = story.itemIds.firstNotNullOfOrNull { byId[it] } ?: return@mapNotNull null
            MemoryHighlight(
                id = story.id,
                title = story.title,
                subtitle = story.subtitle,
                coverUri = first.uri
            )
        }
    }

    Box(Modifier.fillMaxSize()) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Image(
                            painter = painterResource(com.localcloud.mobile.R.drawable.localcloud_logo),
                            contentDescription = "LocalCloud",
                            modifier = Modifier.size(30.dp)
                        )
                        Text(if (selectedIds.isNotEmpty()) "Выбрано: ${selectedIds.size}" else "LocalCloud")
                    }
                },
                actions = {
                    IconButton(onClick = { settingsStore.update { it.copy(darkTheme = !it.darkTheme) } }) {
                        Icon(
                            if (config.darkTheme) Icons.Rounded.LightMode else Icons.Rounded.DarkMode,
                            contentDescription = if (config.darkTheme) "Включить светлую тему" else "Включить тёмную тему"
                        )
                    }
                    IconButton(onClick = { currentTab = 2 }) {
                        Icon(
                            when {
                                config.syncInProgress -> Icons.Rounded.Sync
                                pcConnected && config.lastSyncTimestamp > 0 && allPhotosVerified -> Icons.Rounded.CloudDone
                                else -> Icons.Rounded.CloudQueue
                            },
                            contentDescription = when {
                                config.syncInProgress -> "Синхронизация выполняется"
                                pcConnected && config.lastSyncTimestamp > 0 && allPhotosVerified -> "Все файлы проверены на ПК"
                                else -> "Требуется синхронизация с ПК"
                            },
                            tint = if (config.syncInProgress || (pcConnected && config.lastSyncTimestamp > 0 && allPhotosVerified)) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = if (config.syncInProgress) Modifier.graphicsLayer { rotationZ = syncRotation } else Modifier
                        )
                    }
                    IconButton(onClick = requestSync) {
                        Icon(Icons.Rounded.Sync, contentDescription = "Синхронизировать")
                    }
                }
            )
        }
    ) { padding ->
            Column(Modifier.padding(padding).fillMaxSize()) {
            if (config.syncInProgress) {
                LinearProgressIndicator(
                    progress = { if (config.syncTotal > 0) config.syncProgress.toFloat() / config.syncTotal else 0f },
                    modifier = Modifier.fillMaxWidth()
                )
                Text(
                    "Синхронизация: ${config.syncProgress} из ${config.syncTotal}",
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary
                )
            }
            AnimatedContent(currentTab, modifier = Modifier.weight(1f), transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "tab") { tab ->
                when (tab) {
                    0 -> PhotosTimelineScreen(
                        photos = photos,
                        memories = memories,
                        selectedIds = selectedIds,
                        syncInProgress = config.syncInProgress,
                        currentSyncPhotoId = config.syncCurrentPhotoId,
                        syncedPhotoIds = verifiedPhotoIds,
                        columns = gridColumns,
                        onColumnsChange = { gridColumns = it.coerceIn(2, 6) },
                        onToggleSelect = { id -> selectedIds = if (id in selectedIds) selectedIds - id else selectedIds + id },
                        onOpenPhoto = { photo -> viewingIndex = photos.indexOfFirst { it.id == photo.id }.coerceAtLeast(0) },
                        onOpenMemory = { memory -> viewingIndex = photos.indexOfFirst { it.uri == memory.coverUri }.coerceAtLeast(0) }
                    )
                    1 -> CollectionsScreen(
                        photos = photos,
                        onOpen = { photo -> viewingIndex = photos.indexOfFirst { it.id == photo.id }.coerceAtLeast(0) }
                    )
                    else -> SyncSettingsScreen(
                        settingsStore = settingsStore,
                        discoveredHosts = discoveredHosts,
                        deviceFolders = remember(photos, config.syncFolders) {
                            photos.map { photo ->
                                val path = photo.folder.trim('/')
                                SyncFolderRule(
                                    path = path,
                                    label = path.substringAfterLast('/').ifBlank { "Другие" },
                                    enabled = config.syncFolders.any { rule ->
                                        rule.path.trim('/').equals(path, ignoreCase = true) && rule.enabled
                                    }
                                )
                            }.distinctBy { it.path }
                        },
                        onSyncNow = requestSync,
                        onConnectionChanged = { pcConnected = it }
                    )
                }
            }
            }
    }
    // Плавающая пилюля-навигация по центру снизу, как в Google Фото.
    AnimatedVisibility(
        visible = selectedIds.isEmpty(),
        enter = fadeIn(),
        exit = fadeOut(),
        modifier = Modifier
            .align(Alignment.BottomCenter)
            .navigationBarsPadding()
            .padding(bottom = 14.dp)
    ) {
        BottomPillNav(currentTab = currentTab, onTabSelected = { currentTab = it })
    }
    AnimatedVisibility(
        visible = selectedIds.isNotEmpty(),
        enter = fadeIn(),
        exit = fadeOut(),
        modifier = Modifier
            .align(Alignment.BottomCenter)
            .navigationBarsPadding()
            .padding(bottom = 14.dp)
    ) {
                val selectedPhotosForDelete = photos.filter { it.id in selectedIds }
                Surface(
                    modifier = Modifier.padding(horizontal = 16.dp),
                    shape = RoundedCornerShape(28.dp),
                    color = MaterialTheme.colorScheme.surface,
                    shadowElevation = 8.dp
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Text(
                            "Выбрано: ${selectedIds.size}",
                            style = MaterialTheme.typography.titleSmall,
                            modifier = Modifier.padding(horizontal = 12.dp)
                        )
                        FilledTonalIconButton(onClick = { pendingDelete = selectedPhotosForDelete }) {
                            Icon(
                                Icons.Rounded.DeleteOutline,
                                contentDescription = "Удалить",
                                tint = MaterialTheme.colorScheme.error
                            )
                        }
                        IconButton(onClick = { selectedIds = emptySet() }) {
                            Icon(Icons.Rounded.Close, contentDescription = "Отменить выделение")
                        }
                    }
                }
    }
    }
    val pendingDeleteTargets = pendingDelete
    if (pendingDeleteTargets != null) {
        AlertDialog(
            onDismissRequest = { pendingDelete = null },
            title = { Text("Удалить фото?") },
            text = {
                Text(
                    if (pendingDeleteTargets.size == 1) {
                        "Фото будет удалено с телефона. Его синхронизированная копия переедет в корзину на ПК — оттуда её можно восстановить."
                    } else {
                        "Фото (${pendingDeleteTargets.size} шт.) будут удалены с телефона. Синхронизированные копии переедут в корзину на ПК — их можно восстановить."
                    }
                )
            },
            confirmButton = {
                TextButton(onClick = { confirmDelete() }) {
                    Text("Удалить", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDelete = null }) { Text("Отмена") }
            }
        )
    }
    }
    }
}

@Composable
private fun CollectionsScreen(photos: List<DevicePhoto>, onOpen: (DevicePhoto) -> Unit) {
    val folders = remember(photos) { photos.groupBy { it.folder.trimEnd('/').substringAfterLast('/').ifBlank { "Другие" } } }
    var selectedFolder by remember { mutableStateOf<String?>(null) }
    if (folders.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("Пока нет фотографий") }
        return
    }
    val selectedPhotos = selectedFolder?.let(folders::get)
    if (selectedFolder != null && selectedPhotos != null) {
        Column(Modifier.fillMaxSize()) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                TextButton(onClick = { selectedFolder = null }) { Text("← Альбомы") }
                Text(selectedFolder.orEmpty(), style = MaterialTheme.typography.titleMedium)
            }
            LazyVerticalGrid(
                columns = GridCells.Fixed(3),
                contentPadding = PaddingValues(start = 2.dp, top = 2.dp, end = 2.dp, bottom = 96.dp),
                horizontalArrangement = Arrangement.spacedBy(2.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                items(selectedPhotos, key = { it.id }) { photo ->
                    AsyncImage(
                        model = photo.uri, contentDescription = photo.displayName,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxWidth().aspectRatio(1f)
                            .clip(RoundedCornerShape(4.dp)).clickable { onOpen(photo) }
                    )
                }
            }
        }
        return
    }
    LazyVerticalGrid(
        columns = GridCells.Fixed(2),
        contentPadding = PaddingValues(start = 16.dp, top = 16.dp, end = 16.dp, bottom = 96.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        items(folders.toList(), key = { it.first }) { (name, folderPhotos) ->
            Card(onClick = { selectedFolder = name }) {
                Column {
                    AsyncImage(
                        model = folderPhotos.first().uri, contentDescription = name,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxWidth().height(132.dp).clip(RoundedCornerShape(topStart = 12.dp, topEnd = 12.dp))
                    )
                    Column(Modifier.padding(12.dp)) {
                        Text(name.substringAfterLast('/'), style = MaterialTheme.typography.titleSmall, maxLines = 1)
                        Text("${folderPhotos.size} фото", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

// Плавающая пилюля-навигация снизу по центру, как в Google Фото:
// три вкладки с иконкой и подписью, активная подсвечена скруглённым индикатором.
@Composable
private fun BottomPillNav(currentTab: Int, onTabSelected: (Int) -> Unit) {
    val labels = listOf("Фото", "Альбомы", "Синхронизация")
    val icons = listOf(Icons.Rounded.PhotoLibrary, Icons.Rounded.Collections, Icons.Rounded.Sync)
    Surface(
        shape = RoundedCornerShape(28.dp),
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 4.dp
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            labels.forEachIndexed { index, label ->
                val selected = currentTab == index
                val indicatorColor by animateColorAsState(
                    targetValue = if (selected) MaterialTheme.colorScheme.primaryContainer else Color.Transparent,
                    label = "pillIndicator"
                )
                val contentTint by animateColorAsState(
                    targetValue = if (selected) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant,
                    label = "pillTint"
                )
                Column(
                    modifier = Modifier
                        .clip(RoundedCornerShape(22.dp))
                        .background(indicatorColor)
                        .clickable { onTabSelected(index) }
                        .padding(horizontal = 18.dp, vertical = 6.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Icon(
                        icons[index],
                        contentDescription = label,
                        tint = contentTint,
                        modifier = Modifier.size(22.dp)
                    )
                    Spacer(Modifier.height(2.dp))
                    Text(
                        label,
                        style = MaterialTheme.typography.labelSmall,
                        color = contentTint,
                        maxLines = 1
                    )
                }
            }
        }
    }
}

private fun queryDevicePhotos(context: android.content.Context): List<DevicePhoto> {
    val result = mutableListOf<DevicePhoto>()
    val formatter = SimpleDateFormat("d MMMM yyyy", Locale("ru"))
    val projection = arrayOf(
        MediaStore.Images.Media._ID,
        MediaStore.Images.Media.DISPLAY_NAME,
        MediaStore.Images.Media.DATE_TAKEN,
        MediaStore.Images.Media.RELATIVE_PATH
    )
    context.contentResolver.query(
        MediaStore.Images.Media.EXTERNAL_CONTENT_URI, projection, null, null,
        "${MediaStore.Images.Media.DATE_TAKEN} DESC"
    )?.use { cursor ->
        val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
        val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
        val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_TAKEN)
        val pathCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.RELATIVE_PATH)
        while (cursor.moveToNext()) {
            val id = cursor.getLong(idCol)
            val taken = cursor.getLong(dateCol)
            result.add(
                DevicePhoto(
                    id = id,
                    uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id),
                    displayName = cursor.getString(nameCol) ?: "Фото",
                    dateGroup = if (taken > 0) formatter.format(Date(taken)) else "Недавние",
                    folder = cursor.getString(pathCol)?.trimEnd('/')?.ifBlank { "DCIM/Camera" } ?: "DCIM/Camera",
                    takenAtMs = taken
                )
            )
        }
    }
    return result
}
