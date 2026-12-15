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

    private val allowedInterfaceKeys = setOf(
        "address", "dns", "excludedapplications", "includedapplications",
        "listenport", "mtu", "privatekey"
    )
    private val allowedPeerKeys = setOf(
        "allowedips", "endpoint", "persistentkeepalive", "presharedkey", "publickey"
    )

    private fun sanitizeWireGuardConf(rawConf: String): String {
        val outLines = mutableListOf<String>()
        var currentSection = ""
        for (rawLine in rawConf.lines()) {
            val noComment = rawLine.substringBefore("#").trim()
            if (noComment.isEmpty()) continue

            if (noComment.startsWith("[") && noComment.endsWith("]")) {
                currentSection = noComment.lowercase()
                outLines.add(noComment)
                continue
            }

            val eqIdx = noComment.indexOf('=')
            if (eqIdx > 0) {
                val key = noComment.substring(0, eqIdx).trim()
                val keyLower = key.lowercase()
                val value = noComment.substring(eqIdx + 1).trim()

                if (currentSection == "[interface]" && keyLower !in allowedInterfaceKeys) continue
                if (currentSection == "[peer]" && keyLower !in allowedPeerKeys) continue

                if (keyLower == "dns") {
                    // WireGuard Config.parse rejects :port suffixes (e.g. 9.9.9.9:53)
                    val cleanIps = value.split(",")
                        .mapNotNull { entry ->
                            val item = entry.trim()
                            if (item.isEmpty()) return@mapNotNull null
                            val bracket = Regex("^\\[([^\\]]+)\\](?::\\d+)?$").find(item)
                            if (bracket != null) {
                                bracket.groupValues[1]
                            } else if (item.count { it == ':' } == 1) {
                                item.substringBefore(':')
                            } else {
                                item
                            }
                        }
                        .filter { it.isNotBlank() }
                    if (cleanIps.isNotEmpty()) {
                        outLines.add("DNS = ${cleanIps.joinToString(", ")}")
                    }
                    continue
                } else if (keyLower == "address") {
                    val cleanAddrs = value.split(",")
                        .mapNotNull { entry ->
                            val item = entry.trim()
                            if (item.isEmpty()) return@mapNotNull null
                            if (item.contains('/')) item
                            else if (item.contains(':')) "$item/128"
                            else "$item/32"
                        }
                    if (cleanAddrs.isNotEmpty()) {
                        outLines.add("Address = ${cleanAddrs.joinToString(", ")}")
                    }
                    continue
                } else if (keyLower == "allowedips" && value.isEmpty()) {
                    outLines.add("AllowedIPs = 0.0.0.0/0, ::/0")
                    continue
                }
            }
            outLines.add(noComment)
        }
        return outLines.joinToString("\n")
    }

    fun start(rawConf: String) {
        stopping = false
        val cleaned = sanitizeWireGuardConf(rawConf)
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
