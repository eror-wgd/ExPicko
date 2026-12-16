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
    companion object {
        @Volatile
        private var sharedBackend: GoBackend? = null
        private val backendLock = Any()

        fun getBackend(context: Context): GoBackend {
            sharedBackend?.let { return it }
            synchronized(backendLock) {
                sharedBackend?.let { return it }
                return GoBackend(context.applicationContext).also { sharedBackend = it }
            }
        }

        private val allowedInterfaceKeys = setOf(
            "address", "dns", "excludedapplications", "includedapplications",
            "listenport", "mtu", "privatekey"
        )
        private val allowedPeerKeys = setOf(
            "allowedips", "endpoint", "persistentkeepalive", "presharedkey", "publickey"
        )

        fun hasValidPeer(rawConf: String): Boolean {
            var inPeer = false
            var hasPubKey = false
            for (rawLine in rawConf.lines()) {
                val noComment = rawLine.substringBefore("#").trim()
                if (noComment.isEmpty()) continue
                if (noComment.startsWith("[") && noComment.endsWith("]")) {
                    if (inPeer && hasPubKey) return true
                    inPeer = noComment.equals("[Peer]", ignoreCase = true)
                    hasPubKey = false
                    continue
                }
                if (inPeer) {
                    val eqIdx = noComment.indexOf('=')
                    if (eqIdx > 0) {
                        val key = noComment.substring(0, eqIdx).trim().lowercase()
                        val value = noComment.substring(eqIdx + 1).trim()
                        if (key == "publickey" && value.isNotEmpty()) {
                            hasPubKey = true
                        }
                    }
                }
            }
            return inPeer && hasPubKey
        }
    }

    private val backend = getBackend(context)

    @Volatile
    private var stopping = false

    @Volatile
    private var isUp = false

    private val tunnel = object : Tunnel {
        override fun getName(): String = "expicko_wg0"
        override fun onStateChange(newState: Tunnel.State) {
            if (newState == Tunnel.State.DOWN && !stopping && isUp) {
                isUp = false
                onUnexpectedDown?.invoke()
            }
        }
    }

    private fun sanitizeWireGuardConf(rawConf: String): String {
        val outLines = mutableListOf<String>()
        var currentSection = ""
        val currentPeerLines = mutableListOf<String>()
        var currentPeerHasPublicKey = false

        fun flushPeer() {
            if (currentSection == "[peer]" && currentPeerHasPublicKey) {
                outLines.add("[Peer]")
                outLines.addAll(currentPeerLines)
            }
            currentPeerLines.clear()
            currentPeerHasPublicKey = false
        }

        for (rawLine in rawConf.lines()) {
            val noComment = rawLine.substringBefore("#").trim()
            if (noComment.isEmpty()) continue

            if (noComment.startsWith("[") && noComment.endsWith("]")) {
                flushPeer()
                currentSection = noComment.lowercase()
                if (currentSection == "[interface]") {
                    outLines.add("[Interface]")
                }
                continue
            }

            val eqIdx = noComment.indexOf('=')
            if (eqIdx <= 0) continue

            val key = noComment.substring(0, eqIdx).trim()
            val keyLower = key.lowercase()
            val value = noComment.substring(eqIdx + 1).trim()

            if (currentSection == "[interface]") {
                if (keyLower !in allowedInterfaceKeys) continue
                if (keyLower == "dns") {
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
                } else if (value.isNotEmpty()) {
                    outLines.add("$key = $value")
                }
            } else if (currentSection == "[peer]") {
                if (keyLower !in allowedPeerKeys) continue
                if (keyLower == "publickey" && value.isNotEmpty()) {
                    currentPeerHasPublicKey = true
                    currentPeerLines.add("PublicKey = $value")
                } else if (keyLower == "allowedips" && value.isEmpty()) {
                    currentPeerLines.add("AllowedIPs = 0.0.0.0/0, ::/0")
                } else if (value.isNotEmpty()) {
                    currentPeerLines.add("$key = $value")
                }
            }
        }
        flushPeer()
        return outLines.joinToString("\n")
    }

    fun start(rawConf: String) {
        stopping = false
        isUp = false
        val cleaned = sanitizeWireGuardConf(rawConf)
        val config = Config.parse(BufferedReader(StringReader(cleaned)))
        backend.setState(tunnel, Tunnel.State.UP, config)
        isUp = true
    }

    fun stop() {
        stopping = true
        isUp = false
        try {
            backend.setState(tunnel, Tunnel.State.DOWN, null)
        } catch (_: Throwable) {
        }
    }

    fun getStats(): Pair<Long, Long> {
        return try {
            val stats: Statistics = backend.getStatistics(tunnel)
            Pair(stats.totalRx(), stats.totalTx())
        } catch (_: Throwable) {
            Pair(0L, 0L)
        }
    }
}
