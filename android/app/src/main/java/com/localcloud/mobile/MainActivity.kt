package com.localcloud.mobile

import android.Manifest
import android.content.ContentUris
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.clickable
import androidx.compose.foundation.Image
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Collections
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.CloudQueue
import androidx.compose.material.icons.rounded.PhotoLibrary
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.label.ImageLabeling
import com.google.mlkit.vision.label.defaults.ImageLabelerOptions
import com.localcloud.mobile.data.SyncSettingsStore
import com.localcloud.mobile.data.SyncFolderRule
import com.localcloud.mobile.sync.LocalCloudApi
import com.localcloud.mobile.sync.PcDiscoveryManager
import com.localcloud.mobile.sync.WifiSyncWorker
import com.localcloud.mobile.ui.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONArray
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import java.text.SimpleDateFormat
import java.util.*

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { MaterialTheme { LocalCloudApp() } }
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
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(tween(900, easing = LinearEasing)),
        label = "syncRotation"
    )
    var currentTab by remember { mutableIntStateOf(0) }
    var photos by remember { mutableStateOf<List<DevicePhoto>>(emptyList()) }
    var selectedIds by remember { mutableStateOf<Set<Long>>(emptySet()) }
    var viewingIndex by remember { mutableStateOf<Int?>(null) }
    var pcConnected by remember { mutableStateOf(false) }
    var pcMissingFiles by remember { mutableIntStateOf(Int.MAX_VALUE) }
    var physicalPcHashes by remember { mutableStateOf<Set<String>>(emptySet()) }
    var searchText by remember { mutableStateOf("") }
    var indexing by remember { mutableStateOf(false) }
    val labelCache = remember { context.getSharedPreferences("localcloud_photo_labels", android.content.Context.MODE_PRIVATE) }
    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { photos = queryDevicePhotos(context) }

    LaunchedEffect(Unit) {
        discoveryManager.startDiscovery()
        WifiSyncWorker.schedulePeriodic(context, config.wifiOnly, config.chargingOnly)
        val perms = if (Build.VERSION.SDK_INT >= 33) {
            arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO)
        } else arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        permissionLauncher.launch(perms)
    }
    DisposableEffect(Unit) { onDispose { discoveryManager.stopDiscovery() } }

    LaunchedEffect(config.pcHostUrl) {
        pcConnected = config.pcHostUrl.isNotBlank() &&
            api.handshake(config.pcHostUrl).isSuccess
    }
    LaunchedEffect(config.pcHostUrl, config.lastSyncTimestamp, pcConnected, currentTab) {
        if (pcConnected) {
            runCatching { api.fetchSyncManifest(config.pcHostUrl) }
                .onSuccess {
                    pcMissingFiles = it.missingFileCount
                    physicalPcHashes = it.physicallyPresentHashes
                }
                .onFailure {
                    pcMissingFiles = Int.MAX_VALUE
                    physicalPcHashes = emptySet()
                }
        } else {
            pcMissingFiles = Int.MAX_VALUE
            physicalPcHashes = emptySet()
        }
    }
    LaunchedEffect(photos.map { "${it.id}:${it.searchSignature}" }) {
        if (photos.isEmpty()) return@LaunchedEffect
        indexing = true
        val labeler = ImageLabeling.getClient(ImageLabelerOptions.Builder().setConfidenceThreshold(0.55f).build())
        try {
            photos.forEachIndexed { index, photo ->
                if (photo.labels.isNotEmpty()) return@forEachIndexed
                val cacheKey = "labels_${photo.id}_${photo.searchSignature.hashCode()}"
                val cached = labelCache.getString(cacheKey, null)
                if (cached != null) {
                    val labels = runCatching {
                        val array = JSONArray(cached)
                        List(array.length()) { array.getString(it) }
                    }.getOrDefault(emptyList())
                    photos = photos.toMutableList().also { it[index] = photo.copy(labels = labels) }
                    return@forEachIndexed
                }
                val labels = runCatching {
                    val image = InputImage.fromFilePath(context, photo.uri)
                    suspendCancellableCoroutine { continuation ->
                        labeler.process(image)
                            .addOnSuccessListener { result ->
                                if (continuation.isActive) {
                                    continuation.resume(result.map { it.text.lowercase(Locale.ROOT) })
                                }
                            }
                            .addOnFailureListener { error ->
                                if (continuation.isActive) continuation.resumeWithException(error)
                            }
                    }
                }.getOrDefault(emptyList())
                if (labels.isNotEmpty()) {
                    labelCache.edit().putString(cacheKey, JSONArray(labels).toString()).apply()
                }
                photos = photos.toMutableList().also { it[index] = photo.copy(labels = labels) }
            }
        } finally {
            labeler.close()
            indexing = false
        }
    }

    if (viewingIndex != null) {
        PhotoViewerScreen(
            photos = photos, initialIndex = viewingIndex ?: 0,
            onBack = { viewingIndex = null }, onShare = {}, onFavorite = {}, onDelete = {}
        )
        return
    }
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
                    IconButton(onClick = { currentTab = 3 }) {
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
                    IconButton(onClick = { WifiSyncWorker.syncNow(context) }) {
                        Icon(Icons.Rounded.Sync, contentDescription = "Синхронизировать")
                    }
                }
            )
        },
        bottomBar = {
            NavigationBar {
                val labels = listOf("Фото", "Коллекции", "Поиск", "ПК")
                val icons = listOf(Icons.Rounded.PhotoLibrary, Icons.Rounded.Collections, Icons.Rounded.Search, Icons.Rounded.Sync)
                labels.forEachIndexed { index, label ->
                    NavigationBarItem(
                        selected = currentTab == index,
                        onClick = { currentTab = index },
                        icon = { Icon(icons[index], contentDescription = null) },
                        label = { Text(label) }
                    )
                }
            }
        }
    ) { padding ->
        Box(Modifier.padding(padding)) {
            AnimatedContent(currentTab, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "tab") { tab ->
                when (tab) {
                    0 -> PhotosTimelineScreen(
                        photos = photos,
                        memories = photos.take(3).mapIndexed { i, p -> MemoryHighlight("mem-$i", p.dateGroup, p.folder, p.uri) },
                        selectedIds = selectedIds,
                        syncInProgress = config.syncInProgress,
                        syncedPhotoIds = verifiedPhotoIds,
                        onToggleSelect = { id -> selectedIds = if (id in selectedIds) selectedIds - id else selectedIds + id },
                        onOpenPhoto = { photo -> viewingIndex = photos.indexOfFirst { it.id == photo.id }.coerceAtLeast(0) },
                        onOpenMemory = { memory -> viewingIndex = photos.indexOfFirst { it.uri == memory.coverUri }.coerceAtLeast(0) }
                    )
                    1 -> CollectionsScreen(
                        photos = photos,
                        onOpen = { photo -> viewingIndex = photos.indexOfFirst { it.id == photo.id }.coerceAtLeast(0) }
                    )
                    2 -> SearchScreen(
                        photos = photos, query = searchText, onQueryChange = { searchText = it },
                        indexing = indexing,
                        onOpen = { photo -> viewingIndex = photos.indexOfFirst { it.id == photo.id }.coerceAtLeast(0) }
                    )
                    else -> SyncSettingsScreen(
                        settingsStore = settingsStore,
                        discoveredHosts = discoveredHosts,
                        deviceFolders = remember(photos) {
                            photos.map { photo ->
                                val path = photo.folder.trim('/')
                                SyncFolderRule(
                                    path = path,
                                    label = path.substringAfterLast('/').ifBlank { "Другие" },
                                    enabled = true
                                )
                            }.distinctBy { it.path }
                        },
                        onSyncNow = { WifiSyncWorker.syncNow(context) },
                        onConnectionChanged = { pcConnected = it }
                    )
                }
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
                TextButton(onClick = { selectedFolder = null }) { Text("← Коллекции") }
                Text(selectedFolder.orEmpty(), style = MaterialTheme.typography.titleMedium)
            }
            LazyVerticalGrid(
                columns = GridCells.Fixed(3),
                contentPadding = PaddingValues(2.dp),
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
        contentPadding = PaddingValues(16.dp),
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

@Composable
private fun SearchScreen(
    photos: List<DevicePhoto>,
    query: String,
    onQueryChange: (String) -> Unit,
    indexing: Boolean,
    onOpen: (DevicePhoto) -> Unit
) {
    val terms = remember(query) {
        query.lowercase(Locale.ROOT).split(Regex("[^\\p{L}\\p{N}]+")).filter(String::isNotBlank)
    }
    val results = remember(photos, terms) {
        if (terms.isEmpty()) emptyList() else photos.filter { photo ->
            val searchable = listOf(photo.displayName, photo.folder, photo.dateGroup).plus(photo.labels).joinToString(" ").lowercase(Locale.ROOT)
            terms.all { term ->
                val words = when (term) {
                    "дом", "дома", "здание", "здания" -> listOf("house", "building", "home", "architecture", "дом")
                    "дорога", "дороги", "улица", "улицы", "путь" -> listOf("road", "street", "highway", "path", "дорога")
                    "машина", "авто", "автомобиль", "машины" -> listOf("car", "vehicle", "automobile", "машина")
                    "море", "вода", "озеро", "река", "пляж" -> listOf("water", "sea", "ocean", "lake", "river", "beach", "море")
                    "дерево", "деревья", "лес", "природа" -> listOf("tree", "forest", "plant", "nature", "дерево")
                    "собака", "пёс", "пес", "щенок" -> listOf("dog", "puppy", "собака")
                    "кошка", "кот", "котёнок", "котенок" -> listOf("cat", "kitten", "кошка")
                    "человек", "люди", "лицо", "портрет" -> listOf("person", "people", "face", "portrait", "человек")
                    "еда", "пища", "блюдо", "завтрак", "обед" -> listOf("food", "dish", "meal", "еда")
                    "цветы", "цветок", "растения" -> listOf("flower", "plant", "цветок")
                    "небо", "облака", "облако" -> listOf("sky", "cloud", "небо")
                    else -> listOf(term)
                }
                words.any { searchable.contains(it) }
            }
        }
    }
    Column(Modifier.fillMaxSize()) {
        OutlinedTextField(
            value = query, onValueChange = onQueryChange, singleLine = true,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
            label = { Text("Что ищем? Например: дом, дорога") },
            leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
            trailingIcon = {
                if (query.isNotEmpty()) TextButton(onClick = { onQueryChange("") }) { Text("Очистить") }
            }
        )
        if (indexing) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (query.isBlank()) {
            Text("Поиск по содержимому фото. Индексация выполняется на устройстве.", Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.bodySmall)
        } else {
            Text("${results.size} фото", Modifier.padding(horizontal = 16.dp, vertical = 6.dp), style = MaterialTheme.typography.labelLarge)
            if (results.isEmpty() && !indexing) {
                Text("Совпадений пока нет. Попробуйте другое слово.", Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium)
            }
        }
        LazyVerticalGrid(
            columns = GridCells.Fixed(3), modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(2.dp), horizontalArrangement = Arrangement.spacedBy(2.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            items(results, key = { it.id }) { photo ->
                AsyncImage(
                    model = photo.uri, contentDescription = photo.displayName,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(4.dp))
                        .clickable { onOpen(photo) }
                )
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
        MediaStore.Images.Media.RELATIVE_PATH,
        MediaStore.Images.Media.SIZE,
        MediaStore.Images.Media.DATE_MODIFIED
    )
    context.contentResolver.query(
        MediaStore.Images.Media.EXTERNAL_CONTENT_URI, projection, null, null,
        "${MediaStore.Images.Media.DATE_TAKEN} DESC"
    )?.use { cursor ->
        val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
        val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
        val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_TAKEN)
        val pathCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.RELATIVE_PATH)
        val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.SIZE)
        val modifiedCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_MODIFIED)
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
                    searchSignature = "${cursor.getLong(modifiedCol)}:${cursor.getLong(sizeCol)}"
                )
            )
        }
    }
    return result
}
