package com.localcloud.mobile.sync

import android.os.Build
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

data class HandshakeResponse(
    val service: String,
    val pcDeviceName: String,
    val protocol: String,
    val activeUserId: String = "",
    val activeUserName: String = "",
    val syncFolderPath: String = ""
)

data class SyncManifest(
    val physicalFileCount: Int,
    val trackedFileCount: Int,
    val missingFileCount: Int,
    val physicallyPresentHashes: Set<String>,
    val missingFileNames: List<String>
)

data class StoryItemInput(
    val id: String,
    val name: String,
    val folder: String,
    val takenAt: String
)

data class StoryGroup(
    val id: String,
    val title: String,
    val subtitle: String,
    val itemIds: List<String>
)

class LocalCloudApi {
    private val client = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .build()

    private val deviceName: String get() = "Android (${Build.MODEL})"

    suspend fun handshake(baseUrl: String): Result<HandshakeResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val clean = baseUrl.trimEnd('/')
            val req = Request.Builder().url("$clean/api/sync/handshake").get().build()
            client.newCall(req).execute().use { res ->
                check(res.isSuccessful) { "HTTP ${res.code}" }
                val obj = JSONObject(res.body?.string().orEmpty())
                HandshakeResponse(
                    service = obj.optString("service", "localcloud"),
                    pcDeviceName = obj.optString("pcDeviceName", "PC Host"),
                    protocol = obj.optString("protocol", "wifi-sync-v2"),
                    activeUserId = obj.optString("activeUserId"),
                    activeUserName = obj.optString("activeUserName"),
                    syncFolderPath = obj.optString("syncFolderPath")
                )
            }
        }
    }

    /**
     * Сопряжение с ПК: отправляет код подтверждения с экрана компьютера и
     * возвращает подписанный токен устройства для последующих sync-запросов.
     */
    suspend fun pair(baseUrl: String, code: String, userId: String? = null): Result<String> =
        withContext(Dispatchers.IO) {
            runCatching {
                val clean = baseUrl.trimEnd('/')
                val body = JSONObject().put("code", code).put("deviceName", deviceName)
                if (!userId.isNullOrBlank()) body.put("userId", userId)
                val req = Request.Builder()
                    .url("$clean/api/pair/ping")
                    .header("X-Device-Name", deviceName)
                    .post(body.toString().toRequestBody("application/json".toMediaType()))
                    .build()
                client.newCall(req).execute().use { res ->
                    val text = res.body?.string().orEmpty()
                    check(res.isSuccessful) { "HTTP ${res.code}" }
                    val token = JSONObject(text).optString("deviceToken")
                    check(token.isNotBlank()) { "Сервер не выдал токен устройства." }
                    token
                }
            }
        }

    suspend fun fetchSyncManifest(baseUrl: String, deviceToken: String = ""): SyncManifest = withContext(Dispatchers.IO) {
        val clean = baseUrl.trimEnd('/')
        val req = Request.Builder().url("$clean/api/sync/manifest").apply {
            if (deviceToken.isNotBlank()) header("X-Device-Token", deviceToken)
        }.get().build()
        client.newCall(req).execute().use { res ->
            check(res.isSuccessful) { "Manifest HTTP ${res.code}" }
            val obj = JSONObject(res.body?.string().orEmpty())
            val arr = obj.optJSONArray("files")
            val hashes = buildSet {
                if (arr == null) return@buildSet
                for (i in 0 until arr.length()) {
                    val file = arr.getJSONObject(i)
                    val sha = file.optString("sha256")
                    // Older desktop builds don't report this field; retain compatibility.
                    if (sha.isNotBlank() && file.optBoolean("physicallyPresent", true)) add(sha)
                }
            }
            val missingNames = buildList {
                if (arr != null) for (i in 0 until arr.length()) {
                    val file = arr.getJSONObject(i)
                    if (!file.optBoolean("physicallyPresent", true)) add(file.optString("name", "Файл"))
                }
            }
            SyncManifest(
                physicalFileCount = obj.optInt("physicalFileCount", hashes.size),
                trackedFileCount = obj.optInt("trackedFileCount", arr?.length() ?: hashes.size),
                missingFileCount = obj.optInt("missingFileCount", 0),
                physicallyPresentHashes = hashes,
                missingFileNames = missingNames
            )
        }
    }

    /**
     * Отправляет реальные даты съёмки уже лежащих на ПК фото (SHA-256 → ISO-дата).
     * Нужно, чтобы старые загрузки (без даты съёмки) встали в тот же порядок,
     * что и галерея телефона.
     */
    suspend fun syncPhotoTimes(
        baseUrl: String,
        deviceToken: String,
        entries: Map<String, String>
    ): Int = withContext(Dispatchers.IO) {
        if (entries.isEmpty()) return@withContext 0
        val clean = baseUrl.trimEnd('/')
        val items = JSONArray()
        for ((sha, takenAt) in entries) {
            items.put(JSONObject().put("sha256", sha).put("takenAt", takenAt))
        }
        val body = JSONObject().put("items", items).toString().toRequestBody("application/json".toMediaType())
        val req = Request.Builder()
            .url("$clean/api/sync/photo-times")
            .apply { if (deviceToken.isNotBlank()) header("X-Device-Token", deviceToken) }
            .post(body)
            .build()
        client.newCall(req).execute().use { res ->
            check(res.isSuccessful) { "PhotoTimes HTTP ${res.code}" }
            JSONObject(res.body?.string().orEmpty()).optInt("updated", 0)
        }
    }

    suspend fun fetchRemoteHashes(baseUrl: String): Set<String> =
        fetchSyncManifest(baseUrl).physicallyPresentHashes

    suspend fun reportSyncProgress(baseUrl: String, progress: Int, total: Int, deviceToken: String = "") = withContext(Dispatchers.IO) {
        val body = JSONObject().put("progress", progress).put("total", total)
            .toString().toRequestBody("application/json".toMediaType())
        val request = Request.Builder().url("${baseUrl.trimEnd('/')}/api/sync/progress").apply {
            if (deviceToken.isNotBlank()) header("X-Device-Token", deviceToken)
        }.post(body).build()
        client.newCall(request).execute().use { check(it.isSuccessful) }
    }

    suspend fun uploadMediaBytes(
        baseUrl: String,
        fileName: String,
        mimeType: String,
        deviceFolder: String,
        bytes: ByteArray,
        deviceToken: String = "",
        takenAt: String = ""
    ): Boolean = withContext(Dispatchers.IO) {
        val clean = baseUrl.trimEnd('/')
        val encodedName = URLEncoder.encode(fileName, "UTF-8")
        val body = bytes.toRequestBody(mimeType.toMediaType())
        val req = Request.Builder()
            .url("$clean/api/files/upload")
            .header("X-File-Name", encodedName)
            .header("X-Mime-Type", mimeType)
            .header("X-Device-Folder", deviceFolder)
            .apply {
                if (deviceToken.isNotBlank()) header("X-Device-Token", deviceToken)
                // Реальная дата съёмки: ПК показывает фото в том же порядке, что и галерея.
                if (takenAt.isNotBlank()) header("X-File-Taken-At", takenAt)
            }
            .post(body)
            .build()

        client.newCall(req).execute().use { it.isSuccessful }
    }

    /**
     * Сторис («воспоминания»): сервер группирует фото единым алгоритмом —
     * тот же, что используется веб-версией на ПК. Возвращает коллекции с id фото.
     */
    suspend fun fetchStories(
        baseUrl: String,
        deviceToken: String,
        items: List<StoryItemInput>
    ): List<StoryGroup> = withContext(Dispatchers.IO) {
        val clean = baseUrl.trimEnd('/')
        val itemsArray = JSONArray()
        for (item in items) {
            itemsArray.put(
                JSONObject()
                    .put("id", item.id)
                    .put("name", item.name)
                    .put("folder", item.folder)
                    .put("takenAt", item.takenAt)
            )
        }
        val body = JSONObject().put("items", itemsArray)
            .toString().toRequestBody("application/json".toMediaType())
        val req = Request.Builder().url("$clean/api/stories").apply {
            if (deviceToken.isNotBlank()) header("X-Device-Token", deviceToken)
        }.post(body).build()
        client.newCall(req).execute().use { res ->
            check(res.isSuccessful) { "Stories HTTP ${res.code}" }
            val obj = JSONObject(res.body?.string().orEmpty())
            val storiesArray = obj.optJSONArray("stories") ?: return@use emptyList()
            buildList {
                for (i in 0 until storiesArray.length()) {
                    val story = storiesArray.getJSONObject(i)
                    val idsArray = story.optJSONArray("itemIds")
                    val ids = buildList {
                        if (idsArray != null) {
                            for (j in 0 until idsArray.length()) add(idsArray.getString(j))
                        }
                    }
                    add(
                        StoryGroup(
                            id = story.optString("id"),
                            title = story.optString("title"),
                            subtitle = story.optString("subtitle"),
                            itemIds = ids
                        )
                    )
                }
            }
        }
    }

    /**
     * Фото удалены с телефона: просим сервер переместить синхронизированные копии
     * (по SHA-256) в корзину на ПК, откуда их можно восстановить.
     */
    suspend fun deleteOnPc(baseUrl: String, deviceToken: String, hashes: List<String>): Int =
        withContext(Dispatchers.IO) {
            val hashesArray = JSONArray().apply { hashes.forEach { put(it) } }
            val body = JSONObject().put("hashes", hashesArray)
                .toString().toRequestBody("application/json".toMediaType())
            val req = Request.Builder().url("${baseUrl.trimEnd('/')}/api/sync/delete").apply {
                if (deviceToken.isNotBlank()) header("X-Device-Token", deviceToken)
            }.post(body).build()
            client.newCall(req).execute().use { res ->
                check(res.isSuccessful) { "Delete HTTP ${res.code}" }
                JSONObject(res.body?.string().orEmpty()).optInt("trashed", 0)
            }
        }
}
