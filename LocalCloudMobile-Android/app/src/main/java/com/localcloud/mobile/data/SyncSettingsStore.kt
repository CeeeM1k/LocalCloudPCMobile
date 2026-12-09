package com.localcloud.mobile.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

enum class UploadQuality { ORIGINAL, STORAGE_SAVER }
enum class ConflictPolicy { SKIP_HASH, KEEP_BOTH, OVERWRITE }

data class SyncFolderRule(
    val path: String,
    val label: String,
    val enabled: Boolean
)

data class WifiSyncConfig(
    val enabled: Boolean = true,
    val pcHostUrl: String = "http://192.168.1.42:3000",
    val pcDeviceName: String = "PC LocalCloud Host",
    val pcDeviceToken: String = "",
    val pcDeviceFolder: String = "",
    val pairingCode: String = "",
    val discoveryMdns: Boolean = true,
    val wifiOnly: Boolean = true,
    val allowedSsids: List<String> = listOf("Home-WiFi-5G"),
    val chargingOnly: Boolean = false,
    val minBatteryPercent: Int = 20,
    val uploadQuality: UploadQuality = UploadQuality.ORIGINAL,
    val conflictPolicy: ConflictPolicy = ConflictPolicy.SKIP_HASH,
    val twoWayDelete: Boolean = false,
    val syncFolders: List<SyncFolderRule> = listOf(
        SyncFolderRule("DCIM/Camera", "Camera", true),
        SyncFolderRule("Pictures/Screenshots", "Screenshots", true),
        SyncFolderRule("Movies/ScreenRecordings", "Screen Recordings", false),
        SyncFolderRule("Download", "Downloads", false)
    ),
    val lastSyncTimestamp: Long = 0L
)

class SyncSettingsStore(context: Context) {
    private val prefs = context.getSharedPreferences("localcloud_sync_prefs", Context.MODE_PRIVATE)
    private val syncedMedia = ConcurrentHashMap.newKeySet<String>().apply {
        addAll(prefs.getStringSet("synced_media_keys", emptySet()).orEmpty())
    }
    private val _config = MutableStateFlow(loadConfig())
    val config: StateFlow<WifiSyncConfig> = _config.asStateFlow()

    private fun loadConfig(): WifiSyncConfig {
        val raw = prefs.getString("config_json", null) ?: return WifiSyncConfig()
        return try {
            val obj = JSONObject(raw)
            val ssids = buildList {
                val arr = obj.optJSONArray("allowedSsids") ?: JSONArray()
                for (i in 0 until arr.length()) add(arr.getString(i))
            }
            val folders = buildList {
                val arr = obj.optJSONArray("syncFolders") ?: JSONArray()
                for (i in 0 until arr.length()) {
                    val f = arr.getJSONObject(i)
                    add(SyncFolderRule(f.getString("path"), f.getString("label"), f.getBoolean("enabled")))
                }
            }.ifEmpty { WifiSyncConfig().syncFolders }

            WifiSyncConfig(
                enabled = obj.optBoolean("enabled", true),
                pcHostUrl = obj.optString("pcHostUrl", "http://192.168.1.42:3000"),
                pcDeviceName = obj.optString("pcDeviceName", "PC LocalCloud Host"),
                pcDeviceToken = obj.optString("pcDeviceToken", ""),
                pcDeviceFolder = obj.optString("pcDeviceFolder", ""),
                pairingCode = obj.optString("pairingCode", ""),
                discoveryMdns = obj.optBoolean("discoveryMdns", true),
                wifiOnly = obj.optBoolean("wifiOnly", true),
                allowedSsids = ssids,
                chargingOnly = obj.optBoolean("chargingOnly", false),
                minBatteryPercent = obj.optInt("minBatteryPercent", 20),
                uploadQuality = UploadQuality.valueOf(obj.optString("uploadQuality", "ORIGINAL")),
                conflictPolicy = ConflictPolicy.valueOf(obj.optString("conflictPolicy", "SKIP_HASH")),
                twoWayDelete = obj.optBoolean("twoWayDelete", false),
                syncFolders = folders,
                lastSyncTimestamp = obj.optLong("lastSyncTimestamp", 0L)
            )
        } catch (_: Exception) {
            WifiSyncConfig()
        }
    }

    fun update(transform: (WifiSyncConfig) -> WifiSyncConfig) {
        val updated = transform(_config.value)
        _config.value = updated
        val json = JSONObject().apply {
            put("enabled", updated.enabled)
            put("pcHostUrl", updated.pcHostUrl)
            put("pcDeviceName", updated.pcDeviceName)
            put("pcDeviceToken", updated.pcDeviceToken)
            put("pcDeviceFolder", updated.pcDeviceFolder)
            put("pairingCode", updated.pairingCode)
            put("discoveryMdns", updated.discoveryMdns)
            put("wifiOnly", updated.wifiOnly)
            put("allowedSsids", JSONArray(updated.allowedSsids))
            put("chargingOnly", updated.chargingOnly)
            put("minBatteryPercent", updated.minBatteryPercent)
            put("uploadQuality", updated.uploadQuality.name)
            put("conflictPolicy", updated.conflictPolicy.name)
            put("twoWayDelete", updated.twoWayDelete)
            put("lastSyncTimestamp", updated.lastSyncTimestamp)
            put("syncFolders", JSONArray().apply {
                updated.syncFolders.forEach { rule ->
                    put(JSONObject().apply {
                        put("path", rule.path)
                        put("label", rule.label)
                        put("enabled", rule.enabled)
                    })
                }
            })
        }
        prefs.edit().putString("config_json", json.toString()).apply()
    }

    fun wasMediaSynced(key: String): Boolean = syncedMedia.contains(key)

    @Synchronized
    fun markMediaSynced(key: String) {
        syncedMedia.add(key)
        prefs.edit().putStringSet("synced_media_keys", HashSet(syncedMedia)).apply()
    }
}
