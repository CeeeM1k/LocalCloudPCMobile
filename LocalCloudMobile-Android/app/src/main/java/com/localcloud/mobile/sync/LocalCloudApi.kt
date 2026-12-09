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

class LocalCloudApi {
    private val client = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .build()

    suspend fun handshake(baseUrl: String, token: String = ""): Result<HandshakeResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val clean = baseUrl.trimEnd('/')
            val builder = Request.Builder().url("$clean/api/sync/handshake").get()
            if (token.isNotBlank()) builder.header("Authorization", "Bearer $token")
            val req = builder.build()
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

    suspend fun pairDevice(baseUrl: String, pairingCode: String, deviceName: String): Result<Triple<String, String, String>> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject().put("pairingCode", pairingCode).put("deviceName", deviceName)
            val req = Request.Builder()
                .url("${baseUrl.trimEnd('/')}/api/devices/pair")
                .post(payload.toString().toRequestBody("application/json".toMediaType()))
                .build()
            client.newCall(req).execute().use { response ->
                val body = JSONObject(response.body?.string().orEmpty())
                check(response.isSuccessful) { body.optString("error", "Не удалось связать устройства.") }
                Triple(body.getString("deviceToken"), body.optString("pcDeviceName", "Компьютер"), body.optString("deviceFolder", ""))
            }
        }
    }

    suspend fun heartbeat(baseUrl: String, token: String): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val req = Request.Builder()
                .url("${baseUrl.trimEnd('/')}/api/devices/heartbeat")
                .header("Authorization", "Bearer $token")
                .post("{}".toRequestBody("application/json".toMediaType()))
                .build()
            client.newCall(req).execute().use { response ->
                val body = JSONObject(response.body?.string().orEmpty())
                check(response.isSuccessful) { body.optString("error", "Нет связи с компьютером.") }
                body.optString("pcDeviceName", "Компьютер")
            }
        }
    }

    suspend fun fetchRemoteHashes(baseUrl: String, token: String): Set<String> = withContext(Dispatchers.IO) {
        val clean = baseUrl.trimEnd('/')
        val req = Request.Builder().url("$clean/api/sync/manifest").header("Authorization", "Bearer $token").get().build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return@withContext emptySet()
            val obj = JSONObject(res.body?.string().orEmpty())
            val arr = obj.optJSONArray("files") ?: return@withContext emptySet()
            buildSet {
                for (i in 0 until arr.length()) {
                    val sha = arr.getJSONObject(i).optString("sha256")
                    if (sha.isNotBlank()) add(sha)
                }
            }
        }
    }

    suspend fun uploadMediaBytes(
        baseUrl: String,
        fileName: String,
        mimeType: String,
        deviceFolder: String,
        token: String,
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
            .header("Authorization", "Bearer $token")
            .post(body)
            .build()

        client.newCall(req).execute().use { response ->
            if (response.isSuccessful) return@withContext true
            if (response.code == 200) {
                val body = JSONObject(response.body?.string().orEmpty())
                return@withContext body.optBoolean("deduplicated", false)
            }
            false
        }
    }
}
