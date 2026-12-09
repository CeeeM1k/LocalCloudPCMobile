package com.localcloud.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.localcloud.mobile.data.ConflictPolicy
import com.localcloud.mobile.data.SyncSettingsStore
import com.localcloud.mobile.data.UploadQuality
import com.localcloud.mobile.sync.DiscoveredPcHost
import com.localcloud.mobile.sync.LocalCloudApi
import kotlinx.coroutines.launch

@Composable
fun SyncSettingsScreen(
    settingsStore: SyncSettingsStore,
    discoveredHosts: List<DiscoveredPcHost>,
    onSyncNow: () -> Unit
) {
    val config by settingsStore.config.collectAsState()
    val scope = rememberCoroutineScope()
    val api = remember { LocalCloudApi() }
    var hostInput by remember(config.pcHostUrl) { mutableStateOf(config.pcHostUrl) }
    var testResult by remember { mutableStateOf<String?>(null) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Wi-Fi PC Sync", style = MaterialTheme.typography.titleLarge)
                    Text(
                        text = "Back up photos directly to your PC localcloud app",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Switch(
                    checked = config.enabled,
                    onCheckedChange = { enabled -> settingsStore.update { it.copy(enabled = enabled) } }
                )
            }
        }

        item {
            OutlinedCard(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("PC Host Connection", style = MaterialTheme.typography.titleMedium)
                    OutlinedTextField(
                        value = hostInput,
                        onValueChange = { hostInput = it },
                        label = { Text("PC Server URL") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = {
                            settingsStore.update { it.copy(pcHostUrl = hostInput.trim()) }
                            scope.launch {
                                testResult = api.handshake(hostInput.trim()).fold(
                                    onSuccess = { "Connected to ${it.pcDeviceName}" },
                                    onFailure = { "Reachability failed: ${it.message}" }
                                )
                            }
                        }) {
                            Text("Test & Save")
                        }
                        OutlinedButton(onClick = onSyncNow) {
                            Text("Sync Now")
                        }
                    }
                    testResult?.let {
                        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                    }
                }
            }
        }

        if (discoveredHosts.isNotEmpty()) {
            item {
                Text("Discovered on Wi-Fi (_localcloud._tcp)", style = MaterialTheme.typography.titleSmall)
            }
            items(discoveredHosts) { host ->
                ListItem(
                    headlineContent = { Text(host.serviceName) },
                    supportingContent = { Text(host.baseUrl) },
                    trailingContent = {
                        TextButton(onClick = {
                            hostInput = host.baseUrl
                            settingsStore.update { it.copy(pcHostUrl = host.baseUrl, pcDeviceName = host.serviceName) }
                        }) { Text("Use") }
                    }
                )
            }
        }

        item {
            OutlinedCard(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Transfer & Battery Rules", style = MaterialTheme.typography.titleMedium)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Sync on Wi-Fi only")
                        Switch(
                            checked = config.wifiOnly,
                            onCheckedChange = { v -> settingsStore.update { it.copy(wifiOnly = v) } }
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Only while charging")
                        Switch(
                            checked = config.chargingOnly,
                            onCheckedChange = { v -> settingsStore.update { it.copy(chargingOnly = v) } }
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Original Quality")
                        Switch(
                            checked = config.uploadQuality == UploadQuality.ORIGINAL,
                            onCheckedChange = { orig ->
                                settingsStore.update {
                                    it.copy(uploadQuality = if (orig) UploadQuality.ORIGINAL else UploadQuality.STORAGE_SAVER)
                                }
                            }
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Skip duplicates (SHA-256)")
                        Switch(
                            checked = config.conflictPolicy == ConflictPolicy.SKIP_HASH,
                            onCheckedChange = { skip ->
                                settingsStore.update {
                                    it.copy(conflictPolicy = if (skip) ConflictPolicy.SKIP_HASH else ConflictPolicy.KEEP_BOTH)
                                }
                            }
                        )
                    }
                }
            }
        }

        item {
            Text("Device Folders", style = MaterialTheme.typography.titleMedium)
        }

        items(config.syncFolders) { folder ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(folder.label, style = MaterialTheme.typography.bodyLarge)
                    Text(folder.path, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Switch(
                    checked = folder.enabled,
                    onCheckedChange = { enabled ->
                        settingsStore.update { current ->
                            current.copy(
                                syncFolders = current.syncFolders.map {
                                    if (it.path == folder.path) it.copy(enabled = enabled) else it
                                }
                            )
                        }
                    }
                )
            }
        }
    }
}

