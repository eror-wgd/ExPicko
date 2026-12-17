package com.expicko.vpn

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject
import java.io.File

data class VpnSnapshot(
    val status: String = "disconnected",
    val configId: String? = null,
    val wgFallbackToDns: Boolean = false,
    val activeDnsUsed: String? = null,
    val rxBytes: Long = 0L,
    val txBytes: Long = 0L,
    val rxSpeedBps: Long = 0L,
    val txSpeedBps: Long = 0L,
    val error: String? = null,
    val errorTimestamp: Long = 0L
) {
    fun toJson(): String {
        val obj = JSONObject()
        obj.put("status", status)
        if (configId != null) obj.put("configId", configId) else obj.put("configId", JSONObject.NULL)
        obj.put("wgFallbackToDns", wgFallbackToDns)
        if (activeDnsUsed != null) obj.put("activeDnsUsed", activeDnsUsed) else obj.put("activeDnsUsed", JSONObject.NULL)
        obj.put("rxBytes", rxBytes)
        obj.put("txBytes", txBytes)
        obj.put("rxSpeedBps", rxSpeedBps)
        obj.put("txSpeedBps", txSpeedBps)
        if (error != null) obj.put("error", error)
        obj.put("errorTimestamp", errorTimestamp)
        return obj.toString()
    }
}

object VpnStateHolder {
    private const val META_FILE = "vpn_state_meta.json"

    @Volatile
    var appContext: Context? = null

    @Volatile
    var snapshot: VpnSnapshot = VpnSnapshot()
        private set

    private val _uiVisibleFlow = MutableStateFlow(false)
    val uiVisibleFlow: StateFlow<Boolean> = _uiVisibleFlow

    @Volatile
    var uiVisible: Boolean = false
        set(value) {
            field = value
            _uiVisibleFlow.value = value
        }

    @Volatile
    var listener: ((VpnSnapshot) -> Unit)? = null

    fun update(next: VpnSnapshot) {
        val prev = snapshot
        if (prev == next) return
        snapshot = next

        val lifecycleChanged = prev.status != next.status ||
            prev.configId != next.configId ||
            prev.wgFallbackToDns != next.wgFallbackToDns ||
            prev.activeDnsUsed != next.activeDnsUsed ||
            prev.errorTimestamp != next.errorTimestamp

        val ctx = appContext
        if (lifecycleChanged && ctx != null) {
            writeLifecycleMeta(ctx, next)
        }

        if (uiVisible || lifecycleChanged) {
            listener?.invoke(next)
            if (ctx != null) {
                try {
                    val intent = Intent(ExPickoVpnService.ACTION_VPN_STATE)
                        .setPackage(ctx.packageName)
                        .putExtra(ExPickoVpnService.EXTRA_SNAPSHOT, next.toJson())
                    ctx.sendBroadcast(intent)
                } catch (_: Throwable) {
                }
            }
        }
    }

    private fun writeLifecycleMeta(ctx: Context, next: VpnSnapshot) {
        try {
            val file = File(ctx.filesDir, META_FILE)
            if (next.status == "disconnected" && next.error == null) {
                if (file.exists()) file.delete()
                return
            }
            val meta = JSONObject().apply {
                put("status", next.status)
                if (next.configId != null) put("configId", next.configId) else put("configId", JSONObject.NULL)
                put("wgFallbackToDns", next.wgFallbackToDns)
                if (next.activeDnsUsed != null) put("activeDnsUsed", next.activeDnsUsed) else put("activeDnsUsed", JSONObject.NULL)
                put("rxBytes", 0L)
                put("txBytes", 0L)
                put("rxSpeedBps", 0L)
                put("txSpeedBps", 0L)
                if (next.error != null) put("error", next.error)
                put("errorTimestamp", next.errorTimestamp)
            }
            val tmp = File(ctx.filesDir, "$META_FILE.tmp")
            tmp.writeText(meta.toString())
            if (!tmp.renameTo(file)) {
                file.writeText(meta.toString())
                tmp.delete()
            }
        } catch (_: Throwable) {
        }
    }

    fun hasActiveSystemVpn(ctx: Context): Boolean {
        return try {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
            @Suppress("DEPRECATION")
            val nets = cm.allNetworks
            for (n in nets) {
                val caps = cm.getNetworkCapabilities(n) ?: continue
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return true
            }
            false
        } catch (_: Throwable) {
            false
        }
    }

    fun readFallbackSnapshotJson(ctx: Context): String {
        return try {
            val file = File(ctx.filesDir, META_FILE)
            if (!file.exists()) return VpnSnapshot().toJson()
            val raw = file.readText()
            val obj = JSONObject(raw)
            val st = obj.optString("status", "disconnected")
            if ((st == "connected" || st == "connecting") && !hasActiveSystemVpn(ctx)) {
                VpnSnapshot().toJson()
            } else {
                raw
            }
        } catch (_: Throwable) {
            VpnSnapshot().toJson()
        }
    }
}

object AppLaunchState {
    @Volatile
    var coldLaunchPending: Boolean = true

    fun consumeColdLaunch(): Boolean {
        val current = coldLaunchPending
        coldLaunchPending = false
        return current
    }

    fun markColdLaunch() {
        coldLaunchPending = true
    }
}
