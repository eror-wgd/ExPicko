package com.expicko.vpn

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress

object WireGuardManager {

    data class ParsedPeer(
        val publicKey: String,
        val presharedKey: String,
        val endpoint: String,
        val allowedIPs: List<String>,
        val persistentKeepalive: Int
    )

    data class ParsedWireGuard(
        val privateKey: String,
        val addresses: List<String>,
        val dnsServers: List<String>,
        val mtu: Int,
        val reserved: List<Int>?,
        val peers: List<ParsedPeer>
    )

    fun parseConf(rawConf: String): ParsedWireGuard {
        var currentSection = ""
        var privateKey = ""
        val addresses = mutableListOf<String>()
        val dnsServers = mutableListOf<String>()
        var mtu = 1380
        var reserved: List<Int>? = null

        val peers = mutableListOf<ParsedPeer>()
        var peerPub = ""
        var peerPsk = ""
        var peerEp = ""
        var peerAllowed = mutableListOf<String>()
        var peerKeepalive = 25

        fun flushPeer() {
            if (currentSection == "[peer]" && peerPub.isNotBlank() && peerEp.isNotBlank()) {
                peers.add(
                    ParsedPeer(
                        publicKey = peerPub.trim(),
                        presharedKey = peerPsk.trim(),
                        endpoint = peerEp.trim(),
                        allowedIPs = if (peerAllowed.isEmpty()) listOf("0.0.0.0/0", "::/0") else peerAllowed.toList(),
                        persistentKeepalive = peerKeepalive.coerceIn(0, 600)
                    )
                )
            }
            peerPub = ""
            peerPsk = ""
            peerEp = ""
            peerAllowed = mutableListOf()
            peerKeepalive = 25
        }

        for (rawLine in rawConf.lines()) {
            val noComment = rawLine.substringBefore("#").trim()
            if (noComment.isEmpty()) continue

            if (noComment.startsWith("[") && noComment.endsWith("]")) {
                flushPeer()
                currentSection = noComment.lowercase()
                continue
            }

            val eqIdx = noComment.indexOf('=')
            if (eqIdx <= 0) continue
            val key = noComment.substring(0, eqIdx).trim().lowercase()
            val value = noComment.substring(eqIdx + 1).trim()
            if (value.isEmpty()) continue

            if (currentSection == "[interface]" || currentSection.isEmpty()) {
                when (key) {
                    "privatekey" -> privateKey = value
                    "address" -> {
                        value.split(",").forEach { entry ->
                            val item = entry.trim()
                            if (item.isNotEmpty()) {
                                val normalized = when {
                                    item.contains('/') -> item
                                    item.contains(':') -> "$item/128"
                                    else -> "$item/32"
                                }
                                addresses.add(normalized)
                            }
                        }
                    }
                    "dns" -> {
                        value.split(",").forEach { entry ->
                            val item = entry.trim()
                            if (item.isNotEmpty()) dnsServers.add(item)
                        }
                    }
                    "mtu" -> {
                        value.toIntOrNull()?.let { parsed ->
                            if (parsed in 1280..1500) mtu = parsed
                        }
                    }
                    "reserved" -> {
                        val nums = value.split(",").mapNotNull { it.trim().toIntOrNull() }
                        if (nums.size == 3) reserved = nums
                    }
                }
            } else if (currentSection == "[peer]") {
                when (key) {
                    "publickey" -> peerPub = value
                    "presharedkey" -> peerPsk = value
                    "endpoint" -> peerEp = value
                    "allowedips" -> {
                        value.split(",").forEach { entry ->
                            val item = entry.trim()
                            if (item.isNotEmpty()) peerAllowed.add(item)
                        }
                    }
                    "persistentkeepalive" -> {
                        value.toIntOrNull()?.let { ka -> peerKeepalive = ka }
                    }
                    "reserved" -> {
                        if (reserved == null) {
                            val nums = value.split(",").mapNotNull { it.trim().toIntOrNull() }
                            if (nums.size == 3) reserved = nums
                        }
                    }
                }
            }
        }
        flushPeer()

        return ParsedWireGuard(
            privateKey = privateKey,
            addresses = if (addresses.isEmpty()) listOf("10.0.0.2/32") else addresses,
            dnsServers = if (dnsServers.isEmpty()) listOf("9.9.9.9") else dnsServers,
            mtu = mtu,
            reserved = reserved,
            peers = peers
        )
    }

    private fun isValidCurve25519Key(rawKey: String): Boolean {
        val clean = rawKey.trim()
        if (clean.isEmpty()) return false
        return try {
            val decoded = Base64.decode(clean, Base64.DEFAULT)
            decoded.size == 32
        } catch (_: Throwable) {
            false
        }
    }

    fun hasValidPeer(rawConf: String): Boolean {
        val parsed = parseConf(rawConf)
        if (!isValidCurve25519Key(parsed.privateKey)) return false
        return parsed.peers.any { p ->
            isValidCurve25519Key(p.publicKey) &&
                NetworkProbe.parseHostPort(p.endpoint, "", 0).let { (h, port) ->
                    h.isNotBlank() && port in 1..65535
                }
        }
    }

    fun extractDnsServers(rawConf: String, fallback: List<String> = listOf("9.9.9.9")): List<String> {
        val parsed = parseConf(rawConf)
        val hasExplicitDns = rawConf.lines().any { line ->
            val clean = line.substringBefore("#").trim().lowercase()
            clean.startsWith("dns") && clean.contains("=") && clean.substringAfter("=").trim().isNotEmpty()
        }
        return if (hasExplicitDns && parsed.dnsServers.isNotEmpty()) {
            parsed.dnsServers
        } else if (fallback.isNotEmpty()) {
            fallback
        } else {
            parsed.dnsServers
        }
    }

    fun buildOfficialConfigText(
        rawConf: String,
        preferIpv6: Boolean,
        fallbackDns: List<String> = listOf("9.9.9.9")
    ): String {
        val parsed = parseConf(rawConf)
        if (!isValidCurve25519Key(parsed.privateKey) || parsed.peers.isEmpty()) {
            throw IllegalStateException("WireGuard config missing PrivateKey or dialable Peer")
        }

        val effectiveAddrs = if (preferIpv6) {
            parsed.addresses
        } else {
            parsed.addresses.filter { !it.contains(':') }.ifEmpty { parsed.addresses }
        }

        val rawDnsHosts = extractDnsServers(rawConf, fallbackDns)
            .map { NetworkProbe.parseHostPort(it, "9.9.9.9", 53).first.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
        val effectiveDns = if (preferIpv6) {
            rawDnsHosts
        } else {
            rawDnsHosts.filter { !it.contains(':') }.ifEmpty { rawDnsHosts }
        }.ifEmpty { listOf("9.9.9.9") }

        val sb = StringBuilder()
        sb.append("[Interface]\n")
        sb.append("PrivateKey = ").append(parsed.privateKey.trim()).append('\n')
        sb.append("Address = ").append(effectiveAddrs.joinToString(", ")).append('\n')
        sb.append("DNS = ").append(effectiveDns.joinToString(", ")).append('\n')
        sb.append("MTU = ").append(parsed.mtu.coerceIn(1280, 1420)).append('\n')

        for (peer in parsed.peers) {
            if (!isValidCurve25519Key(peer.publicKey)) continue
            val resolvedEndpoint = resolveEndpointIfDomain(peer.endpoint)
            val (_, port) = NetworkProbe.parseHostPort(resolvedEndpoint, "", 0)
            if (port !in 1..65535) continue

            val effectiveAllowed = if (preferIpv6) {
                peer.allowedIPs
            } else {
                peer.allowedIPs.filter { !it.contains(':') }.ifEmpty { peer.allowedIPs }
            }

            sb.append("\n[Peer]\n")
            sb.append("PublicKey = ").append(peer.publicKey.trim()).append('\n')
            if (peer.presharedKey.isNotBlank() && isValidCurve25519Key(peer.presharedKey)) {
                sb.append("PresharedKey = ").append(peer.presharedKey.trim()).append('\n')
            }
            sb.append("Endpoint = ").append(resolvedEndpoint).append('\n')
            sb.append("AllowedIPs = ").append(effectiveAllowed.joinToString(", ")).append('\n')
            if (peer.persistentKeepalive > 0) {
                sb.append("PersistentKeepalive = ").append(peer.persistentKeepalive).append('\n')
            }
        }
        return sb.toString()
    }

    fun buildProbeJson(rawConf: String): String {
        val parsed = parseConf(rawConf)
        if (!isValidCurve25519Key(parsed.privateKey)) return ""
        val validPeers = parsed.peers.filter { p ->
            isValidCurve25519Key(p.publicKey) &&
                NetworkProbe.parseHostPort(p.endpoint, "", 0).let { (h, port) ->
                    h.isNotBlank() && port in 1..65535
                }
        }
        if (validPeers.isEmpty()) return ""

        val peersArr = JSONArray()
        for (p in validPeers) {
            val resolvedEndpoint = resolveEndpointIfDomain(p.endpoint)
            peersArr.put(
                JSONObject().apply {
                    put("publicKey", p.publicKey)
                    if (p.presharedKey.isNotBlank() && isValidCurve25519Key(p.presharedKey)) {
                        put("preSharedKey", p.presharedKey)
                    }
                    put("endpoint", resolvedEndpoint)
                    put("allowedIPs", JSONArray(p.allowedIPs))
                    put("keepAlive", p.persistentKeepalive)
                }
            )
        }

        val wgSettings = JSONObject().apply {
            put("secretKey", parsed.privateKey)
            put("address", JSONArray(parsed.addresses))
            put("mtu", parsed.mtu.coerceIn(1280, 1420))
            put("domainStrategy", "ForceIP")
            if (parsed.reserved != null) {
                put("reserved", JSONArray(parsed.reserved))
            }
            put("peers", peersArr)
        }

        val cleanDnsIps = parsed.dnsServers.map { ep ->
            NetworkProbe.parseHostPort(ep, "1.1.1.1", 53).first
        }.filter { !it.contains(':') }.plus("1.1.1.1").distinct()

        return JSONObject().apply {
            put("log", JSONObject().apply { put("loglevel", "none") })
            put("dns", JSONObject().apply {
                put("servers", JSONArray(cleanDnsIps))
                put("queryStrategy", "UseIPv4")
            })
            put("outbounds", JSONArray().apply {
                put(JSONObject().apply {
                    put("tag", "proxy")
                    put("protocol", "wireguard")
                    put("settings", wgSettings)
                })
            })
        }.toString()
    }

    fun buildXrayJson(rawConf: String, settings: JSONObject): String {
        val parsed = parseConf(rawConf)
        if (!isValidCurve25519Key(parsed.privateKey) || parsed.peers.isEmpty()) {
            throw IllegalStateException("WireGuard config missing PrivateKey or dialable Peer")
        }

        val socksPort = settings.optInt("socksPort", 10808)
        val httpPort = settings.optInt("httpPort", 10809)
        val addHttp = settings.optBoolean("addHttpProxyToVpn", false)
        val preferIpv6 = settings.optBoolean("preferIpv6", false)
        val useHevTun = settings.optBoolean("useHevTun", true)

        val inbounds = JSONArray()
        inbounds.put(
            JSONObject().apply {
                put("tag", "socks")
                put("port", socksPort)
                put("listen", "127.0.0.1")
                put("protocol", "socks")
                put("settings", JSONObject().apply {
                    put("auth", "noauth")
                    put("udp", true)
                    put("userLevel", 8)
                })
                put("sniffing", JSONObject().apply {
                    put("enabled", false)
                })
            }
        )
        if (addHttp) {
            inbounds.put(
                JSONObject().apply {
                    put("tag", "http")
                    put("port", httpPort)
                    put("listen", "127.0.0.1")
                    put("protocol", "http")
                    put("settings", JSONObject().apply { put("userLevel", 8) })
                }
            )
        }

        val peersArr = JSONArray()
        for (p in parsed.peers) {
            val resolvedEndpoint = resolveEndpointIfDomain(p.endpoint)
            peersArr.put(
                JSONObject().apply {
                    put("publicKey", p.publicKey)
                    if (p.presharedKey.isNotBlank()) {
                        put("preSharedKey", p.presharedKey)
                    }
                    put("endpoint", resolvedEndpoint)
                    put("allowedIPs", JSONArray(p.allowedIPs))
                    put("keepAlive", p.persistentKeepalive)
                }
            )
        }

        val wgSettings = JSONObject().apply {
            put("secretKey", parsed.privateKey)
            put("address", JSONArray(parsed.addresses))
            put("mtu", parsed.mtu.coerceIn(1280, 1420))
            put("domainStrategy", "ForceIP")
            if (parsed.reserved != null) {
                put("reserved", JSONArray(parsed.reserved))
            }
            put("peers", peersArr)
        }

        val outbounds = JSONArray().apply {
            put(JSONObject().apply {
                put("tag", "proxy")
                put("protocol", "wireguard")
                put("settings", wgSettings)
            })
            put(JSONObject().apply {
                put("tag", "direct")
                put("protocol", "freedom")
                put("settings", JSONObject())
            })
            put(JSONObject().apply {
                put("tag", "block")
                put("protocol", "blackhole")
                put("settings", JSONObject())
            })
        }

        val rawDnsIps = parsed.dnsServers.map { ep ->
            NetworkProbe.parseHostPort(ep, "9.9.9.9", 53).first
        }.distinct()
        val filteredDnsIps = if (preferIpv6) {
            rawDnsIps
        } else {
            rawDnsIps.filter { !it.contains(':') }.ifEmpty { rawDnsIps }
        }
        val cleanDnsIps = filteredDnsIps.ifEmpty { listOf("9.9.9.9") }

        val privateCidrs = JSONArray(
            listOf(
                "10.0.0.0/8",
                "172.16.0.0/12",
                "192.168.0.0/16",
                "127.0.0.0/8",
                "169.254.0.0/16",
                "fc00::/7",
                "fe80::/10"
            )
        )

        val root = JSONObject().apply {
            put("log", JSONObject().apply { put("loglevel", "error") })
            if (!useHevTun) {
                put("stats", JSONObject())
            }
            put("policy", JSONObject().apply {
                put("levels", JSONObject().apply {
                    put("8", JSONObject().apply {
                        put("handshake", 4)
                        put("connIdle", 300)
                        put("uplinkOnly", 1)
                        put("downlinkOnly", 1)
                    })
                })
                if (!useHevTun) {
                    put("system", JSONObject().apply {
                        put("statsOutboundUplink", true)
                        put("statsOutboundDownlink", true)
                    })
                }
            })
            put("dns", JSONObject().apply {
                put("servers", JSONArray(cleanDnsIps))
                put("queryStrategy", if (preferIpv6) "UseIP" else "UseIPv4")
            })
            put("inbounds", inbounds)
            put("outbounds", outbounds)
            put("routing", JSONObject().apply {
                put("domainStrategy", "AsIs")
                put("rules", JSONArray().apply {
                    put(JSONObject().apply {
                        put("type", "field")
                        put("ip", JSONArray(cleanDnsIps))
                        put("outboundTag", "proxy")
                    })
                    put(JSONObject().apply {
                        put("type", "field")
                        put("ip", privateCidrs)
                        put("outboundTag", "direct")
                    })
                })
            })
        }
        return root.toString()
    }

    private fun resolveEndpointIfDomain(endpoint: String): String {
        val (host, port) = NetworkProbe.parseHostPort(endpoint, "", 51820)
        if (host.isBlank()) return endpoint
        val isLiteralIp = host.matches(Regex("^\\d+\\.\\d+\\.\\d+\\.\\d+$")) || host.contains(":")
        if (isLiteralIp) return endpoint
        return try {
            val resolvedIp = InetAddress.getByName(host).hostAddress ?: return endpoint
            if (resolvedIp.contains(":")) "[$resolvedIp]:$port" else "$resolvedIp:$port"
        } catch (_: Throwable) {
            endpoint
        }
    }
}
