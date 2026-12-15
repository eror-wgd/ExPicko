package com.expicko.vpn

import android.content.Context
import com.wireguard.android.backend.GoBackend
import com.wireguard.android.backend.Statistics
import com.wireguard.android.backend.Tunnel
import com.wireguard.config.Config
import java.io.BufferedReader
import java.io.StringReader

class WireGuardManager(
    context: Context,
    private val onUnexpectedDown: (() -> Unit)? = null
) {
    private val backend = GoBackend(context.applicationContext)

    @Volatile
    private var stopping = false

    private val tunnel = object : Tunnel {
        override fun getName(): String = "expicko_wg0"
        override fun onStateChange(newState: Tunnel.State) {
            if (newState == Tunnel.State.DOWN && !stopping) {
                onUnexpectedDown?.invoke()
            }
        }
    }

    fun start(rawConf: String) {
        stopping = false
        val cleaned = rawConf
            .lines()
            .filterNot { it.trim().startsWith("#") }
            .joinToString("\n")
        val config = Config.parse(BufferedReader(StringReader(cleaned)))
        backend.setState(tunnel, Tunnel.State.UP, config)
    }

    fun stop() {
        stopping = true
        try {
            backend.setState(tunnel, Tunnel.State.DOWN, null)
        } catch (_: Exception) {
        }
    }

    fun getStats(): Pair<Long, Long> {
        return try {
            val stats: Statistics = backend.getStatistics(tunnel)
            Pair(stats.totalRx(), stats.totalTx())
        } catch (_: Exception) {
            Pair(0L, 0L)
        }
    }
}
