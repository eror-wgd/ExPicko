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

    private fun isIpv6LiteralOrCidr(value: String): Boolean {
        val clean = value.trim()
        return clean.contains(':')
    }

    private fun filterByAddressFamily(
        items: List<String>,
        allowV4: Boolean,
        allowV6: Boolean
    ): List<String> {
        return items.filter { entry ->
            val isV6 = isIpv6LiteralOrCidr(entry)
            (allowV6 && isV6) || (allowV4 && !isV6)
        }
    }

    fun parseConf(rawConf: String): ParsedWireGuard {
        var currentSection = ""
        var privateKey = ""
        val addresses = mutableListOf<String>()
        val dnsServers = mutableListOf<String>()
        var mtu = 1280
        var reserved: List<Int>? = null

        val rawPeers = mutableListOf<ParsedPeer>()
        var peerPub = ""
        var peerPsk = ""
        var peerEp = ""
        var peerAllowed = mutableListOf<String>()
        var peerKeepalive = 25

        fun flushPeer() {
            if (currentSection == "[peer]" && peerPub.isNotBlank() && peerEp.isNotBlank()) {
                rawPeers.add(
                    ParsedPeer(
                        publicKey = peerPub.trim(),
                        presharedKey = peerPsk.trim(),
                        endpoint = peerEp.trim(),
                        allowedIPs = peerAllowed.toList(),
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

        val finalAddresses = if (addresses.isEmpty()) listOf("10.0.0.2/32") else addresses.toList()
        val hasV4Addr = finalAddresses.any { !it.contains(':') }
        val hasV6Addr = finalAddresses.any { it.contains(':') }

        val defaultAllowed = buildList {
            if (hasV4Addr) add("0.0.0.0/0")
            if (hasV6Addr) add("::/0")
        }.ifEmpty { listOf("0.0.0.0/0") }

        val finalPeers = rawPeers.map { p ->
            val filteredAllowed = if (p.allowedIPs.isEmpty()) {
                defaultAllowed
            } else {
                filterByAddressFamily(p.allowedIPs, allowV4 = hasV4Addr, allowV6 = hasV6Addr)
                    .ifEmpty { defaultAllowed }
            }
            p.copy(allowedIPs = filteredAllowed)
        }

        val filteredDns = filterByAddressFamily(dnsServers, allowV4 = hasV4Addr, allowV6 = hasV6Addr)

        return ParsedWireGuard(
            privateKey = privateKey,
            addresses = finalAddresses,
            dnsServers = filteredDns,
            mtu = mtu,
            reserved = reserved,
            peers = finalPeers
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
        val hasV4 = parsed.addresses.any { !it.contains(':') }
        val hasV6 = parsed.addresses.any { it.contains(':') }
        val hasExplicitDns = rawConf.lines().any { line ->
            val clean = line.substringBefore("#").trim().lowercase()
            clean.startsWith("dns") && clean.contains("=") && clean.substringAfter("=").trim().isNotEmpty()
        }
        val rawResult = if (hasExplicitDns && parsed.dnsServers.isNotEmpty()) {
            parsed.dnsServers
        } else {
            val filteredFallback = filterByAddressFamily(fallback, allowV4 = hasV4, allowV6 = hasV6)
            if (filteredFallback.isNotEmpty()) {
                filteredFallback
            } else if (hasV6 && !hasV4) {
                listOf("2620:fe::fe")
            } else {
                listOf("9.9.9.9")
            }
        }
        return filterByAddressFamily(rawResult, allowV4 = hasV4, allowV6 = hasV6)
    }

    fun buildOfficialConfigText(
        rawConf: String,
        @Suppress("UNUSED_PARAMETER") preferIpv6: Boolean,
        fallbackDns: List<String> = listOf("9.9.9.9")
    ): String {
        val parsed = parseConf(rawConf)
        if (!isValidCurve25519Key(parsed.privateKey) || parsed.peers.isEmpty()) {
            throw IllegalStateException("WireGuard config missing PrivateKey or dialable Peer")
        }

        val hasV4 = parsed.addresses.any { !it.contains(':') }
        val hasV6 = parsed.addresses.any { it.contains(':') }

        val effectiveAddrs = parsed.addresses
        val rawDnsHosts = extractDnsServers(rawConf, fallbackDns)
            .map { NetworkProbe.parseHostPort(it, if (hasV6 && !hasV4) "2620:fe::fe" else "9.9.9.9", 53).first.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
        val effectiveDns = filterByAddressFamily(rawDnsHosts, allowV4 = hasV4, allowV6 = hasV6)
            .ifEmpty {
                if (hasV6 && !hasV4) listOf("2620:fe::fe") else listOf("9.9.9.9")
            }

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

            val defaultAllowed = buildList {
                if (hasV4) add("0.0.0.0/0")
                if (hasV6) add("::/0")
            }.ifEmpty { listOf("0.0.0.0/0") }

            val effectiveAllowed = filterByAddressFamily(peer.allowedIPs, allowV4 = hasV4, allowV6 = hasV6)
                .ifEmpty { defaultAllowed }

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
        val hasV4 = parsed.addresses.any { !it.contains(':') }
        val hasV6 = parsed.addresses.any { it.contains(':') }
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

        val cleanDnsIps = filterByAddressFamily(
            parsed.dnsServers.map { ep -> NetworkProbe.parseHostPort(ep, "1.1.1.1", 53).first },
            allowV4 = hasV4,
            allowV6 = hasV6
        ).ifEmpty {
            if (hasV6 && !hasV4) listOf("2606:4700:4700::1111") else listOf("1.1.1.1")
        }.distinct()

        val queryStrategy = when {
            hasV4 && hasV6 -> "UseIP"
            hasV6 -> "UseIPv6"
            else -> "UseIPv4"
        }

        return JSONObject().apply {
            put("log", JSONObject().apply { put("loglevel", "none") })
            put("dns", JSONObject().apply {
                put("servers", JSONArray(cleanDnsIps))
                put("queryStrategy", queryStrategy)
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

        val hasV4 = parsed.addresses.any { !it.contains(':') }
        val hasV6 = parsed.addresses.any { it.contains(':') }

        val socksPort = settings.optInt("socksPort", 10808)
        val httpPort = settings.optInt("httpPort", 10809)
        val addHttp = settings.optBoolean("addHttpProxyToVpn", false)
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
            NetworkProbe.parseHostPort(ep, if (hasV6 && !hasV4) "2620:fe::fe" else "9.9.9.9", 53).first
        }.distinct()
        val cleanDnsIps = filterByAddressFamily(rawDnsIps, allowV4 = hasV4, allowV6 = hasV6)
            .ifEmpty {
                if (hasV6 && !hasV4) listOf("2620:fe::fe") else listOf("9.9.9.9")
            }

        val queryStrategy = when {
            hasV4 && hasV6 -> "UseIP"
            hasV6 -> "UseIPv6"
            else -> "UseIPv4"
        }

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
                put("queryStrategy", queryStrategy)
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
