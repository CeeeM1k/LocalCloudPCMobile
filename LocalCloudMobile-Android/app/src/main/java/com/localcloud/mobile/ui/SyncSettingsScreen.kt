package com.localcloud.mobile.ui

import android.os.Build
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.localcloud.mobile.data.ConflictPolicy
import com.localcloud.mobile.data.SyncSettingsStore
import com.localcloud.mobile.data.UploadQuality
import com.localcloud.mobile.sync.DiscoveredPcHost
import com.localcloud.mobile.sync.LocalCloudApi
import com.localcloud.mobile.sync.WifiSyncWorker
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

@Composable
fun SyncSettingsScreen(settingsStore: SyncSettingsStore, discoveredHosts: List<DiscoveredPcHost>, onSyncNow: () -> Unit) {
    val context = LocalContext.current
    val config by settingsStore.config.collectAsState()
    val scope = rememberCoroutineScope()
    val api = remember { LocalCloudApi() }
    val scannerOptions = remember { GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build() }
    var status by remember { mutableStateOf<String?>(null) }
    var connected by remember { mutableStateOf(false) }
    var pairing by remember { mutableStateOf(false) }

    fun connect(baseUrl: String, code: String) {
        pairing = true
        status = "Подключаемся к компьютеру…"
        scope.launch {
            api.pairDevice(baseUrl, code, Build.MODEL.ifBlank { "Телефон Android" }).fold(
                onSuccess = { (token, pcName, deviceFolder) ->
                    settingsStore.update { it.copy(pcHostUrl = baseUrl.trimEnd('/'), pcDeviceName = pcName, pcDeviceToken = token, pcDeviceFolder = deviceFolder) }
                    connected = true
                    status = "Телефон связан с компьютером «$pcName»."
                    WifiSyncWorker.syncNow(context)
                },
                onFailure = { connected = false; status = it.message ?: "Не удалось связать устройства. Проверьте сеть Wi‑Fi." }
            )
            pairing = false
        }
    }

    LaunchedEffect(config.pcHostUrl, config.pcDeviceToken) {
        if (config.pcDeviceToken.isBlank()) {
            connected = false
            status = "Отсканируйте QR-код в настройках синхронизации на компьютере."
        } else while (true) {
            api.heartbeat(config.pcHostUrl, config.pcDeviceToken).fold(
                onSuccess = { name -> connected = true; status = "Связано с компьютером «$name». Устройство запомнено." },
                onFailure = { connected = false; status = "Нет связи с компьютером. Проверим снова через несколько секунд." }
            )
            delay(20_000)
        }
    }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item {
            OutlinedCard(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Связь с компьютером", style = MaterialTheme.typography.titleLarge)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AssistChip(onClick = {}, label = { Text(if (connected) "СВЯЗАНО" else "НЕТ СВЯЗИ") })
                        Text(status.orEmpty(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (config.pcDeviceToken.isNotBlank()) {
                        Text("Компьютер: ${config.pcDeviceName}", style = MaterialTheme.typography.bodyMedium)
                        Text(config.pcHostUrl, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Button(enabled = !pairing, onClick = {
                        GmsBarcodeScanning.getClient(context, scannerOptions).startScan()
                            .addOnSuccessListener { barcode ->
                                runCatching { JSONObject(barcode.rawValue.orEmpty()) }.fold(
                                    onSuccess = { qr ->
                                        val host = qr.optString("url").trimEnd('/')
                                        val code = qr.optString("pairingCode")
                                        if ((host.startsWith("http://") || host.startsWith("https://")) && code.isNotBlank()) connect(host, code)
                                        else status = "Этот QR-код не содержит данных для связи с LocalCloud."
                                    },
                                    onFailure = { status = "Не удалось прочитать QR-код. Попробуйте ещё раз." }
                                )
                            }
                            .addOnCanceledListener { status = "Сканирование отменено." }
                            .addOnFailureListener { status = "Сканер недоступен. Проверьте сервисы Google Play." }
                    }, modifier = Modifier.fillMaxWidth()) {
                        Icon(Icons.Rounded.QrCodeScanner, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text(if (pairing) "Подключение…" else if (connected) "Связать другой компьютер" else "Сканировать QR-код компьютера")
                    }
                    Text("Телефон и компьютер должны быть в одной сети Wi‑Fi.", style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        if (discoveredHosts.isNotEmpty()) item {
            OutlinedCard(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Компьютеры в этой сети", style = MaterialTheme.typography.titleMedium)
                    discoveredHosts.forEach { host -> ListItem(headlineContent = { Text(host.serviceName) }, supportingContent = { Text(host.baseUrl) }, trailingContent = { TextButton(onClick = { status = "Откройте экран синхронизации на компьютере и отсканируйте его QR-код." }) { Text("Как связать") } }) }
                }
            }
        }
        item {
            OutlinedCard(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Автоматическая синхронизация", style = MaterialTheme.typography.titleMedium)
                    SettingSwitch("Включить синхронизацию", config.enabled) { value -> settingsStore.update { it.copy(enabled = value) } }
                    SettingSwitch("Только по Wi‑Fi", config.wifiOnly) { value -> settingsStore.update { it.copy(wifiOnly = value) } }
                    SettingSwitch("Только при зарядке", config.chargingOnly) { value -> settingsStore.update { it.copy(chargingOnly = value) } }
                    SettingSwitch("Исходное качество фото", config.uploadQuality == UploadQuality.ORIGINAL) { value -> settingsStore.update { it.copy(uploadQuality = if (value) UploadQuality.ORIGINAL else UploadQuality.STORAGE_SAVER) } }
                    SettingSwitch("Пропускать дубликаты", config.conflictPolicy == ConflictPolicy.SKIP_HASH) { value -> settingsStore.update { it.copy(conflictPolicy = if (value) ConflictPolicy.SKIP_HASH else ConflictPolicy.KEEP_BOTH) } }
                }
            }
        }
        item {
            OutlinedCard(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Папки телефона для загрузки", style = MaterialTheme.typography.titleMedium)
                    config.syncFolders.forEach { folder ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(folder.label); Text(folder.path, style = MaterialTheme.typography.bodySmall) }
                            Switch(checked = folder.enabled, onCheckedChange = { enabled -> settingsStore.update { current -> current.copy(syncFolders = current.syncFolders.map { if (it.path == folder.path) it.copy(enabled = enabled) else it }) } })
                        }
                    }
                    Button(onClick = onSyncNow, enabled = connected, modifier = Modifier.fillMaxWidth()) { Icon(Icons.Rounded.Sync, contentDescription = null); Spacer(Modifier.width(8.dp)); Text("Синхронизировать сейчас") }
                }
            }
        }
    }
}

@Composable
private fun SettingSwitch(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Text(label)
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
