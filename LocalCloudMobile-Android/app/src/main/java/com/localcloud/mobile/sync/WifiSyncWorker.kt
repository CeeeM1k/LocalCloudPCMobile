package com.localcloud.mobile.sync

import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.provider.MediaStore
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.localcloud.mobile.data.ConflictPolicy
import com.localcloud.mobile.data.SyncSettingsStore
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

class WifiSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    private val settingsStore = SyncSettingsStore(appContext)
    private val api = LocalCloudApi()

    override suspend fun doWork(): Result {
        val config = settingsStore.config.value
        if (!config.enabled) return Result.success()
        if (config.pcDeviceToken.isBlank()) return Result.success()
        if (config.wifiOnly && !isOnWifi()) return Result.retry()
        if (!passesBatteryRules(config.chargingOnly, config.minBatteryPercent)) return Result.retry()

        val handshake = api.handshake(config.pcHostUrl, config.pcDeviceToken)
        if (handshake.isFailure) return Result.retry()
        if (api.heartbeat(config.pcHostUrl, config.pcDeviceToken).isFailure) return Result.retry()

        val remoteHashes = if (config.conflictPolicy == ConflictPolicy.SKIP_HASH) {
            api.fetchRemoteHashes(config.pcHostUrl, config.pcDeviceToken)
        } else {
            emptySet()
        }

        val enabledFolderPaths = config.syncFolders.filter { it.enabled }.map { it.path }
        if (enabledFolderPaths.isEmpty()) return Result.success()

        val resolver = applicationContext.contentResolver
        val projection = arrayOf(
            MediaStore.Images.Media._ID,
            MediaStore.Images.Media.DISPLAY_NAME,
            MediaStore.Images.Media.MIME_TYPE,
            MediaStore.Images.Media.RELATIVE_PATH,
            MediaStore.Images.Media.DATE_MODIFIED
        )

        resolver.query(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            projection,
            null,
            null,
            "${MediaStore.Images.Media.DATE_TAKEN} DESC"
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
            val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
            val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.MIME_TYPE)
            val pathCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.RELATIVE_PATH)
            val modifiedCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_MODIFIED)

            while (cursor.moveToNext()) {
                val relPath = cursor.getString(pathCol).orEmpty().trimEnd('/')
                if (enabledFolderPaths.none { relPath.contains(it, ignoreCase = true) }) continue

                val id = cursor.getLong(idCol)
                val name = cursor.getString(nameCol) ?: "IMG_$id.jpg"
                val mime = cursor.getString(mimeCol) ?: "image/jpeg"
                val contentUri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)

                val mediaKey = "$id:${cursor.getLong(modifiedCol)}"
                if (settingsStore.wasMediaSynced(mediaKey)) continue

                val bytes = resolver.openInputStream(contentUri)?.use { it.readBytes() } ?: continue
                val sha = sha256(bytes)
                if (config.conflictPolicy == ConflictPolicy.SKIP_HASH && remoteHashes.contains(sha)) {
                    settingsStore.markMediaSynced(mediaKey)
                    continue
                }
                val deviceTargetPath = "local:${config.pcDeviceFolder}"
                if (api.uploadMediaBytes(config.pcHostUrl, name, mime, deviceTargetPath, config.pcDeviceToken, bytes)) {
                    settingsStore.markMediaSynced(mediaKey)
                }
            }
        }

        settingsStore.update { it.copy(lastSyncTimestamp = System.currentTimeMillis()) }
        return Result.success()
    }

    private fun isOnWifi(): Boolean {
        val cm = applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
    }

    private fun passesBatteryRules(chargingOnly: Boolean, minBattery: Int): Boolean {
        val intent = applicationContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            ?: return true
        val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        val isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
            status == BatteryManager.BATTERY_STATUS_FULL
        if (chargingOnly && !isCharging) return false
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, 100)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
        val pct = (level * 100) / scale.coerceAtLeast(1)
        return pct >= minBattery
    }

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    companion object {
        private const val PERIODIC_WORK_NAME = "localcloud_wifi_periodic_sync"
        private const val IMMEDIATE_WORK_NAME = "localcloud_wifi_immediate_sync"

        fun schedulePeriodic(context: Context, wifiOnly: Boolean, chargingOnly: Boolean) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                .setRequiresCharging(chargingOnly)
                .build()

            val request = PeriodicWorkRequestBuilder<WifiSyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()

            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                PERIODIC_WORK_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                request
            )
        }

        fun syncNow(context: Context) {
            val request = OneTimeWorkRequestBuilder<WifiSyncWorker>().build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                IMMEDIATE_WORK_NAME,
                ExistingWorkPolicy.REPLACE,
                request
            )
        }
    }
}
