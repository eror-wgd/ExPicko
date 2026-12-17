package com.expicko.vpn

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject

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
        if (snapshot == next) return
        snapshot = next
        if (uiVisible) {
            listener?.invoke(next)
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
