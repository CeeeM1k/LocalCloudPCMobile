package com.localcloud.mobile.sync

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class DiscoveredPcHost(
    val serviceName: String,
    val hostAddress: String,
    val port: Int
) {
    val baseUrl: String get() = "http://$hostAddress:$port"
}

/**
 * Discovers running `localcloud` desktop apps on the local Wi-Fi network via mDNS (_localcloud._tcp.)
 */
class PcDiscoveryManager(context: Context) {
    private val nsdManager = context.getSystemService(Context.NSD_SERVICE) as NsdManager
    private val _hosts = MutableStateFlow<List<DiscoveredPcHost>>(emptyList())
    val hosts: StateFlow<List<DiscoveredPcHost>> = _hosts.asStateFlow()

    private var discoveryListener: NsdManager.DiscoveryListener? = null

    fun startDiscovery() {
        if (discoveryListener != null) return
        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(regType: String) {}
            override fun onServiceFound(service: NsdServiceInfo) {
                if (service.serviceType.contains("_localcloud._tcp")) {
                    @Suppress("DEPRECATION")
                    nsdManager.resolveService(service, object : NsdManager.ResolveListener {
                        override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) {}
                        override fun onServiceResolved(info: NsdServiceInfo) {
                            val host = info.host?.hostAddress ?: return
                            if (!(host.startsWith("127.") || host.startsWith("192."))) return
                            val entry = DiscoveredPcHost(info.serviceName, host, info.port)
                            _hosts.value = (_hosts.value + entry).distinctBy { it.baseUrl }
                        }
                    })
                }
            }
            override fun onServiceLost(service: NsdServiceInfo) {
                _hosts.value = _hosts.value.filterNot { it.serviceName == service.serviceName }
            }
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) { stopDiscovery() }
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) { stopDiscovery() }
        }
        discoveryListener = listener
        try {
            nsdManager.discoverServices("_localcloud._tcp.", NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (_: Exception) {
            discoveryListener = null
        }
    }

    fun stopDiscovery() {
        discoveryListener?.let {
            try {
                nsdManager.stopServiceDiscovery(it)
            } catch (_: Exception) {}
        }
        discoveryListener = null
    }
}
