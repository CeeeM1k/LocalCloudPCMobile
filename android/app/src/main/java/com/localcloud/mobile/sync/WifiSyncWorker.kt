package com.localcloud.mobile.sync

import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.provider.MediaStore
import android.net.Uri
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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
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
        if (config.wifiOnly && !isOnWifi()) return Result.retry()
        if (!passesBatteryRules(config.chargingOnly, config.minBatteryPercent)) return Result.retry()

        val handshake = api.handshake(config.pcHostUrl)
        if (handshake.isFailure) {
            // Раньше сбой связи проглатывался молча — пользователь видел только
            // пустые облачка. Теперь показываем причину в настройках.
            settingsStore.update {
                it.copy(
                    syncFailureCount = 1,
                    syncFailureReason = if (config.pcHostUrl.isBlank()) {
                        "Адрес компьютера не указан: отсканируйте QR-код на компьютере"
                    } else {
                        "Компьютер ${config.pcHostUrl} не отвечает. Проверьте, что LocalCloud запущен на ПК и телефон в той же Wi‑Fi сети."
                    }
                )
            }
            return Result.retry()
        }

        // Без токена устройства sync-эндпоинты закрыты. Если токен пропал (истёк),
        // но код сопряжения сохранён — перепариваемся автоматически.
        var deviceToken = config.deviceToken
        if (deviceToken.isBlank() && config.pairingCode.isNotBlank()) {
            deviceToken = api
                .pair(config.pcHostUrl, config.pairingCode, config.pairedUserId.ifBlank { null })
                .getOrNull()
                .orEmpty()
            if (deviceToken.isNotBlank()) settingsStore.update { it.copy(deviceToken = deviceToken) }
        }
        if (deviceToken.isBlank()) {
            settingsStore.update {
                it.copy(syncFailureCount = 1, syncFailureReason = "Устройство не сопряжено: отсканируйте QR-код на компьютере")
            }
            return Result.failure()
        }

        val enabledFolderPaths = config.syncFolders.filter { it.enabled }.map { it.path }
        if (enabledFolderPaths.isEmpty()) return Result.success()

        val takenAtFormat = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        val resolver = applicationContext.contentResolver
        val projection = arrayOf(
            MediaStore.Images.Media._ID,
            MediaStore.Images.Media.DISPLAY_NAME,
            MediaStore.Images.Media.MIME_TYPE,
            MediaStore.Images.Media.RELATIVE_PATH,
            MediaStore.Images.Media.DATE_TAKEN
        )

        val selectedPhotos = mutableListOf<SyncPhoto>()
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
            val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_TAKEN)

            while (cursor.moveToNext()) {
                val relPath = cursor.getString(pathCol).orEmpty().trim('/')
                if (enabledFolderPaths.none { folder ->
                        relPath.equals(folder.trim('/'), ignoreCase = true) ||
                            relPath.startsWith("${folder.trim('/')}/", ignoreCase = true)
                    }) continue
                val id = cursor.getLong(idCol)
                val taken = cursor.getLong(dateCol)
                selectedPhotos += SyncPhoto(
                    id = id,
                    uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id),
                    name = cursor.getString(nameCol) ?: "IMG_$id.jpg",
                    mime = cursor.getString(mimeCol) ?: "image/jpeg",
                    folder = relPath.ifBlank { "DCIM/Camera" },
                    takenAt = if (taken > 0) takenAtFormat.format(Date(taken)) else ""
                )
            }
        }

        // Список файлов с ПК: при 401 (токен больше не действителен) автоматически
        // перепрягаемся по сохранённому коду и повторяем запрос один раз.
        val manifestResult = runCatching { api.fetchSyncManifest(config.pcHostUrl, deviceToken) }
        var manifest = manifestResult.getOrNull()
        if (manifest == null) {
            val error = manifestResult.exceptionOrNull()
            val canRepair = error?.message?.contains("401") == true && config.pairingCode.isNotBlank()
            if (canRepair) {
                val freshToken = api
                    .pair(config.pcHostUrl, config.pairingCode, config.pairedUserId.ifBlank { null })
                    .getOrNull()
                if (!freshToken.isNullOrBlank()) {
                    deviceToken = freshToken
                    settingsStore.update { it.copy(deviceToken = freshToken) }
                    manifest = runCatching { api.fetchSyncManifest(config.pcHostUrl, freshToken) }.getOrNull()
                }
            }
            if (manifest == null) {
                settingsStore.update {
                    it.copy(
                        syncFailureCount = 1,
                        syncFailureReason = if (config.pairingCode.isBlank()) {
                            "Устройство не сопряжено: отсканируйте QR-код на компьютере заново"
                        } else {
                            "Не удалось получить список файлов с ПК. Проверьте, что компьютер и телефон в одной сети."
                        }
                    )
                }
                return Result.retry()
            }
        }
        val remoteHashes = manifest.physicallyPresentHashes.toMutableSet()
        val syncedIds = config.syncedPhotoIds.toMutableSet()
        val syncedHashes = config.syncedPhotoHashes.toMutableMap()
        syncedHashes.entries.removeAll { it.value !in remoteHashes }
        syncedIds.retainAll(syncedHashes.keys)
        val localHashes = mutableMapOf<Long, String>()
        settingsStore.update {
            it.copy(syncInProgress = true, syncProgress = 0, syncTotal = selectedPhotos.size)
        }
        runCatching { api.reportSyncProgress(config.pcHostUrl, 0, selectedPhotos.size, deviceToken) }
        var completed = 0
        var allUploaded = true
        val failedReasons = mutableListOf<String>()
        return try {
            for (photo in selectedPhotos) {
                settingsStore.update { it.copy(syncCurrentPhotoId = photo.id) }
                val bytes = resolver.openInputStream(photo.uri)?.use { it.readBytes() }
                if (bytes == null) {
                    allUploaded = false
                    failedReasons += "${photo.name}: телефон не дал прочитать файл (возможно, он удалён или доступ ограничен)"
                } else {
                    val sha = sha256(bytes)
                    localHashes[photo.id] = sha
                    val alreadyPresent = config.conflictPolicy == ConflictPolicy.SKIP_HASH && sha in remoteHashes
                    if (alreadyPresent) {
                        syncedIds += photo.id
                        syncedHashes[photo.id] = sha
                    } else {
                        val uploaded = runCatching {
                            api.uploadMediaBytes(
                                config.pcHostUrl,
                                photo.name,
                                photo.mime,
                                photo.folder,
                                bytes,
                                deviceToken,
                                photo.takenAt
                            )
                        }.getOrDefault(false)
                        if (uploaded) {
                            remoteHashes += sha
                            syncedIds += photo.id
                            syncedHashes[photo.id] = sha
                        } else {
                            syncedIds -= photo.id
                            syncedHashes.remove(photo.id)
                            allUploaded = false
                            failedReasons += "${photo.name}: ПК не подтвердил сохранение; проверьте сеть и свободное место"
                        }
                    }
                }
                completed++
                settingsStore.update {
                    it.copy(
                        syncCurrentPhotoId = 0L,
                        syncProgress = completed,
                        syncedPhotoIds = syncedIds.toSet(),
                        syncedPhotoHashes = syncedHashes.toMap()
                    )
                }
            }
            // Чиним порядок на ПК: отправляем реальные даты съёмки для всех
            // обработанных фото (включая те, что уже были на ПК).
            runCatching {
                val byId = selectedPhotos.associateBy { it.id }
                val times = buildMap {
                    for ((id, sha) in localHashes) {
                        val takenAt = byId[id]?.takenAt.orEmpty()
                        if (takenAt.isNotBlank()) put(sha, takenAt)
                    }
                }
                api.syncPhotoTimes(config.pcHostUrl, deviceToken, times)
            }
            if (!allUploaded) {
                settingsStore.update {
                    it.copy(
                        syncFailureCount = failedReasons.size,
                        syncFailureReason = failedReasons.take(3).joinToString("; ")
                    )
                }
                runCatching { api.reportSyncProgress(config.pcHostUrl, completed, selectedPhotos.size, deviceToken) }
                return Result.retry()
            }
            val verifiedResult = runCatching { api.fetchSyncManifest(config.pcHostUrl, deviceToken) }
            val verifiedManifest = verifiedResult.getOrNull() ?: run {
                settingsStore.update {
                    it.copy(
                        syncFailureCount = 1,
                        syncFailureReason = "Файлы переданы, но ПК не ответил на итоговую проверку. Повторите синхронизацию."
                    )
                }
                return Result.retry()
            }
            val stillMissing = selectedPhotos.any { photo ->
                val sha = localHashes[photo.id] ?: return@any true
                sha !in verifiedManifest.physicallyPresentHashes
            }
            if (stillMissing) {
                val count = selectedPhotos.count { photo ->
                    localHashes[photo.id]?.let { it !in verifiedManifest.physicallyPresentHashes } ?: true
                }
                settingsStore.update {
                    it.copy(syncFailureCount = count, syncFailureReason = "ПК не подтвердил наличие файла после передачи; повторная принудительная проверка предложена")
                }
                return Result.retry()
            }
            settingsStore.update {
                it.copy(
                    lastSyncTimestamp = System.currentTimeMillis(),
                    syncProgress = selectedPhotos.size,
                    syncTotal = selectedPhotos.size,
                    syncedPhotoIds = syncedIds.toSet(),
                    syncedPhotoHashes = syncedHashes.toMap(),
                    syncFailureCount = 0,
                    syncFailureReason = ""
                )
            }
            runCatching { api.reportSyncProgress(config.pcHostUrl, selectedPhotos.size, selectedPhotos.size, deviceToken) }
            Result.success()
        } catch (error: Exception) {
            settingsStore.update {
                it.copy(
                    syncFailureCount = 1,
                    syncFailureReason = "Сбой синхронизации: ${error.message ?: error.javaClass.simpleName}"
                )
            }
            Result.retry()
        } finally {
            settingsStore.update { it.copy(syncInProgress = false, syncCurrentPhotoId = 0L) }
            runCatching { api.reportSyncProgress(config.pcHostUrl, selectedPhotos.size, selectedPhotos.size, deviceToken) }
        }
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

    private data class SyncPhoto(
        val id: Long,
        val uri: Uri,
        val name: String,
        val mime: String,
        val folder: String,
        val takenAt: String
    )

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
