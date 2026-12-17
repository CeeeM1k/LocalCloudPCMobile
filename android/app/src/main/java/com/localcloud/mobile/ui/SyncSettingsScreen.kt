package com.localcloud.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountCircle
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.material.icons.rounded.WifiOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.localcloud.mobile.data.ConflictPolicy
import com.localcloud.mobile.data.SyncSettingsStore
import com.localcloud.mobile.data.SyncFolderRule
import com.localcloud.mobile.data.UploadQuality
import com.localcloud.mobile.sync.DiscoveredPcHost
import com.localcloud.mobile.sync.HandshakeResponse
import com.localcloud.mobile.sync.LocalCloudApi
import kotlinx.coroutines.launch

@Composable
fun SyncSettingsScreen(
    settingsStore: SyncSettingsStore,
    discoveredHosts: List<DiscoveredPcHost>,
    deviceFolders: List<SyncFolderRule>,
    onSyncNow: () -> Unit,
    onConnectionChanged: (Boolean) -> Unit
) {
    val context = LocalContext.current
    val config by settingsStore.config.collectAsState()
    val scope = rememberCoroutineScope()
    val api = remember { LocalCloudApi() }
    val scanner = remember { GmsBarcodeScanning.getClient(context) }
    var hostInput by remember(config.pcHostUrl) { mutableStateOf(config.pcHostUrl) }
    var connected by remember { mutableStateOf(false) }
    var connectionMessage by remember { mutableStateOf<String?>(null) }
    var handshakeInfo by remember { mutableStateOf<HandshakeResponse?>(null) }
    var testing by remember { mutableStateOf(false) }
    var physicalFileCount by remember { mutableIntStateOf(0) }
    var trackedFileCount by remember { mutableIntStateOf(0) }
    var missingFileCount by remember { mutableIntStateOf(0) }
    var missingFileNames by remember { mutableStateOf<List<String>>(emptyList()) }
    val visibleFolders = remember(config.syncFolders, deviceFolders) {
        deviceFolders.map { discovered ->
            config.syncFolders.find { it.path.equals(discovered.path, ignoreCase = true) } ?: discovered
        } + config.syncFolders.filter { configured ->
            deviceFolders.none { it.path.equals(configured.path, ignoreCase = true) }
        }
    }

    fun testAndSave(url: String) {
        val normalized = url.trim().trimEnd('/')
        if (connected && normalized == config.pcHostUrl.trimEnd('/')) {
            connectionMessage = "Устройства подключены, повторное подключение не требуется."
            return
        }
        if (!normalized.startsWith("http://") && !normalized.startsWith("https://")) {
            connectionMessage = "Введите адрес ПК, например http://192.168.1.10:3000"
            connected = false
            onConnectionChanged(false)
            return
        }
        hostInput = normalized
        testing = true
        scope.launch {
            val result = api.handshake(normalized)
            connected = result.isSuccess
            handshakeInfo = result.getOrNull()
            onConnectionChanged(connected)
            connectionMessage = result.fold(
                onSuccess = { "Подключено к компьютеру «${it.pcDeviceName}»" },
                onFailure = { "Не удалось подключиться. Проверьте сеть и адрес ПК." }
            )
            if (result.isSuccess) {
                settingsStore.update { it.copy(pcHostUrl = normalized, pcDeviceName = result.getOrThrow().pcDeviceName) }
            }
            testing = false
        }
    }

    /** Сопряжение по QR с кодом подтверждения: получает токен устройства и сохраняет его. */
    fun pairAndSave(url: String, code: String, userId: String?) {
        val normalized = url.trim().trimEnd('/')
        hostInput = normalized
        testing = true
        scope.launch {
            val result = api.pair(normalized, code, userId)
            result.fold(
                onSuccess = { token ->
                    connected = true
                    onConnectionChanged(true)
                    settingsStore.update {
                        it.copy(
                            pcHostUrl = normalized,
                            deviceToken = token,
                            // Сохраняем код: без него worker не сможет автоматически
                            // перепрячься при 401 (токен подписан этим кодом).
                            pairingCode = code,
                            pairedUserId = userId ?: it.pairedUserId
                        )
                    }
                    connectionMessage = "Устройство сопряжено. Фото будут синхронизироваться автоматически."
                },
                onFailure = { error ->
                    connected = false
                    onConnectionChanged(false)
                    connectionMessage = if (error.message?.contains("403") == true) {
                        "Неверный код подтверждения. Отсканируйте свежий QR-код на компьютере."
                    } else {
                        "Не удалось выполнить сопряжение. Проверьте сеть и адрес ПК."
                    }
                }
            )
            testing = false
        }
    }

    LaunchedEffect(config.pcHostUrl) {
        if (config.pcHostUrl.isNotBlank()) {
            val result = api.handshake(config.pcHostUrl)
            connected = result.isSuccess
            handshakeInfo = result.getOrNull()
            onConnectionChanged(connected)
            connectionMessage = if (connected) "Компьютер доступен" else "Компьютер не найден в сети"
        } else {
            connected = false
            handshakeInfo = null
            onConnectionChanged(false)
        }
    }

    LaunchedEffect(config.pcHostUrl, connected, config.deviceToken, config.lastSyncTimestamp) {
        if (connected && config.pcHostUrl.isNotBlank()) {
            runCatching { api.fetchSyncManifest(config.pcHostUrl, config.deviceToken) }.onSuccess { manifest ->
                physicalFileCount = manifest.physicalFileCount
                trackedFileCount = manifest.trackedFileCount
                missingFileCount = manifest.missingFileCount
                missingFileNames = manifest.missingFileNames
            }
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Card(colors = CardDefaults.cardColors(containerColor = if (connected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant)) {
                Row(
                    Modifier.fillMaxWidth().padding(18.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(if (connected) Icons.Rounded.Wifi else Icons.Rounded.WifiOff, contentDescription = null)
                    Column(Modifier.weight(1f)) {
                        Text(if (connected) "Компьютер подключён" else "Нет подключения к ПК", style = MaterialTheme.typography.titleMedium)
                        Text(
                            if (connected && config.syncInProgress) {
                                "Синхронизация ${config.syncProgress}/${config.syncTotal} · на диске: $physicalFileCount · не хватает: $missingFileCount"
                            } else if (connected) {
                                "На диске: $physicalFileCount · в библиотеке: $trackedFileCount · отсутствует: $missingFileCount"
                            }
                            else connectionMessage ?: "Подключите телефон к LocalCloud на компьютере",
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                    if (connected) Icon(Icons.Rounded.CheckCircle, contentDescription = "Подключено")
                }
            }
        }
        item {
            val profileName = handshakeInfo?.activeUserName?.takeIf { it.isNotBlank() }
            val profileFolder = handshakeInfo?.syncFolderPath?.takeIf { it.isNotBlank() }
            if (connected && (profileName != null || profileFolder != null)) {
                Card {
                    Row(
                        Modifier.fillMaxWidth().padding(16.dp),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Rounded.AccountCircle, contentDescription = null)
                        Column(Modifier.weight(1f)) {
                            Text(
                                profileName ?: "Профиль на компьютере",
                                style = MaterialTheme.typography.titleMedium
                            )
                            if (profileFolder != null) {
                                Text("Фото сохраняются в папку: $profileFolder", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        }
        if (config.syncFailureReason.isNotBlank()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)
                ) {
                    Row(
                        Modifier.fillMaxWidth().padding(16.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Rounded.Warning, contentDescription = null)
                        Column(Modifier.weight(1f)) {
                            Text("Синхронизация не удалась", style = MaterialTheme.typography.titleSmall)
                            Text(config.syncFailureReason, style = MaterialTheme.typography.bodySmall)
                            Text(
                                "Что сделать: нажмите «Синхронизировать сейчас» ниже. Если не поможет — отсканируйте свежий QR-код с экрана ПК (Настройки → Синхронизация → Подключить телефон).",
                                style = MaterialTheme.typography.bodySmall
                            )
                        }
                    }
                }
            }
        }
        item {
            Card {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Подключение к компьютеру", style = MaterialTheme.typography.titleMedium)
                    Text("Телефон и компьютер должны быть в одной Wi‑Fi сети.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    OutlinedTextField(
                        value = hostInput, onValueChange = { hostInput = it },
                        label = { Text("Адрес компьютера") }, placeholder = { Text("http://192.168.1.10:3000") },
                        singleLine = true, modifier = Modifier.fillMaxWidth()
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { testAndSave(hostInput) }, enabled = !testing, modifier = Modifier.weight(1f)) {
                            if (testing) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                            else Text("Проверить и сохранить")
                        }
                        OutlinedButton(onClick = {
                            scanner.startScan()
                                .addOnSuccessListener { barcode ->
                                    val value = barcode.rawValue.orEmpty()
                                    val uri = runCatching { android.net.Uri.parse(value) }.getOrNull()
                                    val baseUrl = runCatching {
                                        if (uri != null && uri.scheme in listOf("http", "https") && !uri.host.isNullOrBlank()) {
                                            "${uri.scheme}://${uri.encodedAuthority}"
                                        } else null
                                    }.getOrNull()
                                    if (baseUrl == null) {
                                        connectionMessage = "В QR-коде не найден адрес LocalCloud."
                                    } else {
                                        val code = uri?.getQueryParameter("code").orEmpty()
                                        val userId = uri?.getQueryParameter("userId")
                                        if (code.isNotBlank()) pairAndSave(baseUrl, code, userId)
                                        else testAndSave(baseUrl)
                                    }
                                }
                                .addOnFailureListener { connectionMessage = "Не удалось открыть сканер QR-кода." }
                        }) {
                            Icon(Icons.Rounded.QrCodeScanner, contentDescription = "Сканировать QR-код")
                        }
                    }
                    Button(onClick = onSyncNow, enabled = !config.syncInProgress, modifier = Modifier.fillMaxWidth()) {
                        Icon(Icons.Rounded.Sync, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text(if (config.syncInProgress) "Синхронизация идёт…" else "Синхронизировать сейчас")
                    }
                    if (config.syncFailureCount > 0) {
                        Text(
                            "Не удалось передать ${config.syncFailureCount} файлов. Причина: ${config.syncFailureReason}",
                            color = MaterialTheme.colorScheme.error,
                            style = MaterialTheme.typography.bodySmall
                        )
                        OutlinedButton(onClick = onSyncNow, enabled = !config.syncInProgress, modifier = Modifier.fillMaxWidth()) {
                            Text("Повторить принудительно")
                        }
                    }
                }
            }
        }
        if (connected && missingFileCount > 0) {
            item {
                Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)) {
                    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("На ПК отсутствуют $missingFileCount файлов", style = MaterialTheme.typography.titleSmall)
                        Text(
                            "Возможные причины: файл не прочитан с телефона, соединение прервалось, на ПК нет места или запись заблокирована. Нажмите повторную принудительную синхронизацию.",
                            style = MaterialTheme.typography.bodySmall
                        )
                        missingFileNames.take(5).forEach { Text("• $it", style = MaterialTheme.typography.bodySmall) }
                        Button(onClick = onSyncNow, enabled = !config.syncInProgress, modifier = Modifier.fillMaxWidth()) {
                            Text("Загрузить отсутствующие заново")
                        }
                    }
                }
            }
        }
        if (discoveredHosts.isNotEmpty()) {
            item { Text("Компьютеры в этой сети", style = MaterialTheme.typography.titleMedium) }
            items(discoveredHosts) { host ->
                Card(onClick = { hostInput = host.baseUrl; testAndSave(host.baseUrl) }) {
                    ListItem(
                        headlineContent = { Text(host.serviceName) },
                        supportingContent = { Text(host.baseUrl) },
                        trailingContent = { TextButton(onClick = { hostInput = host.baseUrl; testAndSave(host.baseUrl) }) { Text("Подключить") } }
                    )
                }
            }
        }
        item {
            Card {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Автоматическая синхронизация", style = MaterialTheme.typography.titleMedium)
                    SettingSwitch("Включить синхронизацию", config.enabled) { settingsStore.update { c -> c.copy(enabled = it) } }
                    SettingSwitch("Только через Wi‑Fi", config.wifiOnly) { settingsStore.update { c -> c.copy(wifiOnly = it) } }
                    SettingSwitch("Только при зарядке", config.chargingOnly) { settingsStore.update { c -> c.copy(chargingOnly = it) } }
                    SettingSwitch("Сохранять оригинальное качество", config.uploadQuality == UploadQuality.ORIGINAL) {
                        settingsStore.update { c -> c.copy(uploadQuality = if (it) UploadQuality.ORIGINAL else UploadQuality.STORAGE_SAVER) }
                    }
                    SettingSwitch("Пропускать дубликаты", config.conflictPolicy == ConflictPolicy.SKIP_HASH) {
                        settingsStore.update { c -> c.copy(conflictPolicy = if (it) ConflictPolicy.SKIP_HASH else ConflictPolicy.KEEP_BOTH) }
                    }
                }
            }
        }
        item {
            Card {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Папки телефона", style = MaterialTheme.typography.titleMedium)
                    visibleFolders.forEach { folder ->
                        SettingSwitch(folder.label, folder.enabled) { enabled ->
                            settingsStore.update { current ->
                                val currentRule = current.syncFolders.find { it.path.equals(folder.path, ignoreCase = true) }
                                val nextRule = folder.copy(enabled = enabled)
                                current.copy(
                                    syncFolders = if (currentRule == null) current.syncFolders + nextRule
                                    else current.syncFolders.map { if (it.path.equals(folder.path, ignoreCase = true)) nextRule else it }
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingSwitch(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
