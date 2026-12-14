package com.localcloud.mobile.sync

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

data class HandshakeResponse(
    val service: String,
    val pcDeviceName: String,
    val protocol: String
)

data class SyncManifest(
    val physicalFileCount: Int,
    val trackedFileCount: Int,
    val missingFileCount: Int,
    val physicallyPresentHashes: Set<String>,
    val missingFileNames: List<String>
)

class LocalCloudApi {
    private val client = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .build()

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
                    protocol = obj.optString("protocol", "wifi-sync-v2")
                )
            }
        }
    }

    suspend fun fetchSyncManifest(baseUrl: String): SyncManifest = withContext(Dispatchers.IO) {
        val clean = baseUrl.trimEnd('/')
        val req = Request.Builder().url("$clean/api/sync/manifest").get().build()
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

    suspend fun fetchRemoteHashes(baseUrl: String): Set<String> =
        fetchSyncManifest(baseUrl).physicallyPresentHashes

    suspend fun reportSyncProgress(baseUrl: String, progress: Int, total: Int) = withContext(Dispatchers.IO) {
        val body = JSONObject().put("progress", progress).put("total", total)
            .toString().toRequestBody("application/json".toMediaType())
        val request = Request.Builder().url("${baseUrl.trimEnd('/')}/api/sync/progress").post(body).build()
        client.newCall(request).execute().use { check(it.isSuccessful) }
    }

    suspend fun uploadMediaBytes(
        baseUrl: String,
        fileName: String,
        mimeType: String,
        deviceFolder: String,
        bytes: ByteArray
    ): Boolean = withContext(Dispatchers.IO) {
        val clean = baseUrl.trimEnd('/')
        val encodedName = URLEncoder.encode(fileName, "UTF-8")
        val body = bytes.toRequestBody(mimeType.toMediaType())
        val req = Request.Builder()
            .url("$clean/api/files/upload")
            .header("X-File-Name", encodedName)
            .header("X-Mime-Type", mimeType)
            .header("X-Device-Folder", deviceFolder)
            .post(body)
            .build()

        client.newCall(req).execute().use { it.isSuccessful }
    }
}
