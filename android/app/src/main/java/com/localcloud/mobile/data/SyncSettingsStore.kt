package com.localcloud.mobile.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject

enum class UploadQuality { ORIGINAL, STORAGE_SAVER }
enum class ConflictPolicy { SKIP_HASH, KEEP_BOTH, OVERWRITE }

data class SyncFolderRule(
    val path: String,
    val label: String,
    val enabled: Boolean
)

data class WifiSyncConfig(
    val enabled: Boolean = true,
    val pcHostUrl: String = "",
    val pcDeviceName: String = "PC LocalCloud Host",
    val pairingCode: String = "",
    val deviceToken: String = "",
    val pairedUserId: String = "",
    val discoveryMdns: Boolean = true,
    val wifiOnly: Boolean = true,
    val allowedSsids: List<String> = emptyList(),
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
    val lastSyncTimestamp: Long = 0L,
    val syncInProgress: Boolean = false,
    val syncCurrentPhotoId: Long = 0L,
    val syncProgress: Int = 0,
    val syncTotal: Int = 0,
    val darkTheme: Boolean = false,
    val syncFailureCount: Int = 0,
    val syncFailureReason: String = "",
    val syncedPhotoIds: Set<Long> = emptySet(),
    val syncedPhotoHashes: Map<Long, String> = emptyMap()
)

class SyncSettingsStore(context: Context) {
    private val prefs = context.getSharedPreferences("localcloud_sync_prefs", Context.MODE_PRIVATE)
    private val _config = MutableStateFlow(loadConfig())
    val config: StateFlow<WifiSyncConfig> = _config.asStateFlow()

    init {
        prefs.registerOnSharedPreferenceChangeListener { _, key ->
            if (key == "config_json") _config.value = loadConfig()
        }
    }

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
            val syncedIds = buildSet {
                val arr = obj.optJSONArray("syncedPhotoIds") ?: JSONArray()
                for (i in 0 until arr.length()) add(arr.getLong(i))
            }
            val syncedHashes = buildMap {
                val hashes = obj.optJSONObject("syncedPhotoHashes") ?: JSONObject()
                val keys = hashes.keys()
                while (keys.hasNext()) {
                    val id = keys.next().toLongOrNull() ?: continue
                    val hash = hashes.optString(id.toString())
                    if (hash.isNotBlank()) put(id, hash)
                }
            }

            WifiSyncConfig(
                enabled = obj.optBoolean("enabled", true),
                pcHostUrl = obj.optString("pcHostUrl", ""),
                pcDeviceName = obj.optString("pcDeviceName", "PC LocalCloud Host"),
                pairingCode = obj.optString("pairingCode", ""),
                deviceToken = obj.optString("deviceToken", ""),
                pairedUserId = obj.optString("pairedUserId", ""),
                discoveryMdns = obj.optBoolean("discoveryMdns", true),
                wifiOnly = obj.optBoolean("wifiOnly", true),
                allowedSsids = ssids,
                chargingOnly = obj.optBoolean("chargingOnly", false),
                minBatteryPercent = obj.optInt("minBatteryPercent", 20),
                uploadQuality = UploadQuality.valueOf(obj.optString("uploadQuality", "ORIGINAL")),
                conflictPolicy = ConflictPolicy.valueOf(obj.optString("conflictPolicy", "SKIP_HASH")),
                twoWayDelete = obj.optBoolean("twoWayDelete", false),
                syncFolders = folders,
                lastSyncTimestamp = obj.optLong("lastSyncTimestamp", 0L),
                syncInProgress = obj.optBoolean("syncInProgress", false),
                syncCurrentPhotoId = obj.optLong("syncCurrentPhotoId", 0L),
                syncProgress = obj.optInt("syncProgress", 0),
                syncTotal = obj.optInt("syncTotal", 0),
                darkTheme = obj.optBoolean("darkTheme", false),
                syncFailureCount = obj.optInt("syncFailureCount", 0),
                syncFailureReason = obj.optString("syncFailureReason", ""),
                syncedPhotoIds = syncedIds,
                syncedPhotoHashes = syncedHashes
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
            put("pairingCode", updated.pairingCode)
            put("deviceToken", updated.deviceToken)
            put("pairedUserId", updated.pairedUserId)
            put("discoveryMdns", updated.discoveryMdns)
            put("wifiOnly", updated.wifiOnly)
            put("allowedSsids", JSONArray(updated.allowedSsids))
            put("chargingOnly", updated.chargingOnly)
            put("minBatteryPercent", updated.minBatteryPercent)
            put("uploadQuality", updated.uploadQuality.name)
            put("conflictPolicy", updated.conflictPolicy.name)
            put("twoWayDelete", updated.twoWayDelete)
            put("lastSyncTimestamp", updated.lastSyncTimestamp)
            put("syncInProgress", updated.syncInProgress)
            put("syncCurrentPhotoId", updated.syncCurrentPhotoId)
            put("syncProgress", updated.syncProgress)
            put("syncTotal", updated.syncTotal)
            put("darkTheme", updated.darkTheme)
            put("syncFailureCount", updated.syncFailureCount)
            put("syncFailureReason", updated.syncFailureReason)
            put("syncedPhotoIds", JSONArray(updated.syncedPhotoIds.toList()))
            put("syncedPhotoHashes", JSONObject().apply {
                updated.syncedPhotoHashes.forEach { (id, hash) -> put(id.toString(), hash) }
            })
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
}
