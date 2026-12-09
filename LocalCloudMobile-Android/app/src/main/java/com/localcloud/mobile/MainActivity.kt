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
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Collections
import androidx.compose.material.icons.rounded.PhotoLibrary
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.localcloud.mobile.data.SyncSettingsStore
import com.localcloud.mobile.sync.PcDiscoveryManager
import com.localcloud.mobile.sync.WifiSyncWorker
import com.localcloud.mobile.ui.*
import java.text.SimpleDateFormat
import java.util.*

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme {
                LocalCloudApp()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LocalCloudApp() {
    val context = LocalContext.current
    val settingsStore = remember { SyncSettingsStore(context) }
    val discoveryManager = remember { PcDiscoveryManager(context) }
    val discoveredHosts by discoveryManager.hosts.collectAsState()
    val config by settingsStore.config.collectAsState()

    var currentTab by remember { mutableIntStateOf(0) }
    var photos by remember { mutableStateOf<List<DevicePhoto>>(emptyList()) }
    var selectedIds by remember { mutableStateOf<Set<Long>>(emptySet()) }
    var viewingIndex by remember { mutableStateOf<Int?>(null) }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        photos = queryDevicePhotos(context)
    }

    LaunchedEffect(Unit) {
        discoveryManager.startDiscovery()
        WifiSyncWorker.schedulePeriodic(context, config.wifiOnly, config.chargingOnly)
        val perms = if (Build.VERSION.SDK_INT >= 33) {
            arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO)
        } else {
            arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        permissionLauncher.launch(perms)
    }

    DisposableEffect(Unit) {
        onDispose { discoveryManager.stopDiscovery() }
    }

    if (viewingIndex != null) {
        PhotoViewerScreen(
            photos = photos,
            initialIndex = viewingIndex ?: 0,
            onBack = { viewingIndex = null },
            onShare = {},
            onFavorite = {},
            onDelete = {}
        )
        return
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = if (selectedIds.isNotEmpty()) "${selectedIds.size} selected" else "LocalCloud Photos"
                    )
                },
                actions = {
                    IconButton(onClick = { WifiSyncWorker.syncNow(context) }) {
                        Icon(Icons.Rounded.Sync, contentDescription = "Sync now")
                    }
                }
            )
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = currentTab == 0,
                    onClick = { currentTab = 0 },
                    icon = { Icon(Icons.Rounded.PhotoLibrary, contentDescription = null) },
                    label = { Text("Photos") }
                )
                NavigationBarItem(
                    selected = currentTab == 1,
                    onClick = { currentTab = 1 },
                    icon = { Icon(Icons.Rounded.Collections, contentDescription = null) },
                    label = { Text("Collections") }
                )
                NavigationBarItem(
                    selected = currentTab == 2,
                    onClick = { currentTab = 2 },
                    icon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                    label = { Text("Search") }
                )
                NavigationBarItem(
                    selected = currentTab == 3,
                    onClick = { currentTab = 3 },
                    icon = { Icon(Icons.Rounded.Sync, contentDescription = null) },
                    label = { Text("Sync") }
                )
            }
        }
    ) { innerPadding ->
        Box(modifier = Modifier.padding(innerPadding)) {
            AnimatedContent(
                targetState = currentTab,
                transitionSpec = { fadeIn() togetherWith fadeOut() },
                label = "tabTransition"
            ) { tab ->
                when (tab) {
                    0 -> PhotosTimelineScreen(
                        photos = photos,
                        memories = photos.take(3).mapIndexed { idx, p ->
                            MemoryHighlight("mem-$idx", p.dateGroup, p.folder, p.uri)
                        },
                        selectedIds = selectedIds,
                        onToggleSelect = { id ->
                            selectedIds = if (selectedIds.contains(id)) selectedIds - id else selectedIds + id
                        },
                        onOpenPhoto = { photo ->
                            viewingIndex = photos.indexOfFirst { it.id == photo.id }.coerceAtLeast(0)
                        },
                        onOpenMemory = { mem ->
                            viewingIndex = photos.indexOfFirst { it.uri == mem.coverUri }.coerceAtLeast(0)
                        }
                    )
                    3 -> SyncSettingsScreen(
                        settingsStore = settingsStore,
                        discoveredHosts = discoveredHosts,
                        onSyncNow = { WifiSyncWorker.syncNow(context) }
                    )
                    else -> SyncSettingsScreen(
                        settingsStore = settingsStore,
                        discoveredHosts = discoveredHosts,
                        onSyncNow = { WifiSyncWorker.syncNow(context) }
                    )
                }
            }
        }
    }
}

private fun queryDevicePhotos(context: android.content.Context): List<DevicePhoto> {
    val result = mutableListOf<DevicePhoto>()
    val formatter = SimpleDateFormat("MMM d, yyyy", Locale.getDefault())
    val projection = arrayOf(
        MediaStore.Images.Media._ID,
        MediaStore.Images.Media.DISPLAY_NAME,
        MediaStore.Images.Media.DATE_TAKEN,
        MediaStore.Images.Media.RELATIVE_PATH
    )
    context.contentResolver.query(
        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
        projection,
        null,
        null,
        "${MediaStore.Images.Media.DATE_TAKEN} DESC"
    )?.use { cursor ->
        val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
        val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
        val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_TAKEN)
        val pathCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.RELATIVE_PATH)
        while (cursor.moveToNext()) {
            val id = cursor.getLong(idCol)
            val taken = cursor.getLong(dateCol)
            val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
            result.add(
                DevicePhoto(
                    id = id,
                    uri = uri,
                    displayName = cursor.getString(nameCol) ?: "Photo",
                    dateGroup = if (taken > 0) formatter.format(Date(taken)) else "Recent",
                    syncedToPc = false,
                    folder = cursor.getString(pathCol) ?: "DCIM/Camera"
                )
            )
        }
    }
    return result
}

