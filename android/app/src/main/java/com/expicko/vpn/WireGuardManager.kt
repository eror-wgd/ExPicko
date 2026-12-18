package com.expicko.vpn

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.net.Inet4Address
import java.net.Inet6Address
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
                            val normalized = normalizeCidrEntry(entry, isAllowedIp = false)
                            if (normalized != null) {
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
                            val normalized = normalizeCidrEntry(entry, isAllowedIp = true)
                            if (normalized != null) peerAllowed.add(normalized)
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
            privateKey = canonicalizeCurve25519Key(privateKey) ?: privateKey.trim(),
            addresses = finalAddresses,
            dnsServers = filteredDns,
            mtu = mtu,
            reserved = reserved,
            peers = finalPeers
        )
    }

    private fun isValidIpv4Literal(raw: String): Boolean {
        val parts = raw.trim().split('.')
        if (parts.size != 4) return false
        return parts.all { p ->
            val n = p.toIntOrNull()
            n != null && n in 0..255 && p == n.toString()
        }
    }

    private fun isValidIpv6Literal(raw: String): Boolean {
        val clean = raw.trim().removePrefix("[").removeSuffix("]")
        if (!clean.contains(':')) return false
        if (!clean.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' || it == ':' || it == '.' }) {
            return false
        }
        return try {
            InetAddress.getByName(clean) is Inet6Address
        } catch (_: Throwable) {
            false
        }
    }

    private fun normalizeCidrEntry(rawEntry: String, isAllowedIp: Boolean): String? {
        val compact = rawEntry.replace("\\s+".toRegex(), "")
        if (compact.isEmpty()) return null
        val slashIdx = compact.indexOf('/')
        val rawIp = (if (slashIdx >= 0) compact.substring(0, slashIdx) else compact)
            .removePrefix("[")
            .removeSuffix("]")
        val rawPrefix = if (slashIdx >= 0) compact.substring(slashIdx + 1) else null

        val isV4 = isValidIpv4Literal(rawIp)
        val isV6 = !isV4 && isValidIpv6Literal(rawIp)
        if (!isV4 && !isV6) return null

        val maxPrefix = if (isV6) 128 else 32
        val minPrefix = if (isAllowedIp) 0 else 1
        val prefix = if (rawPrefix == null) {
            maxPrefix
        } else {
            val parsed = rawPrefix.toIntOrNull() ?: return null
            if (parsed !in minPrefix..maxPrefix) return null
            parsed
        }
        return "$rawIp/$prefix"
    }

    private fun canonicalizeCurve25519Key(rawKey: String): String? {
        val stripped = rawKey.trim().replace("\\s+".toRegex(), "")
        if (stripped.isEmpty()) return null
        val std = stripped.replace('-', '+').replace('_', '/')
        val padLen = (4 - (std.length % 4)) % 4
        val padded = if (padLen == 0) std else std + "=".repeat(padLen)
        return try {
            val decoded = Base64.decode(padded, Base64.DEFAULT)
            if (decoded.size == 32) {
                Base64.encodeToString(decoded, Base64.NO_WRAP)
            } else {
                null
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun normalizeWgDnsLiteral(rawDns: String, allowV4: Boolean, allowV6: Boolean): String? {
        val host = NetworkProbe.parseHostPort(rawDns, "", 53).first
            .trim()
            .substringBefore("/")
            .removePrefix("[")
            .removeSuffix("]")
        if (host.isEmpty()) return null
        if (isValidIpv4Literal(host)) {
            return if (allowV4) host else null
        }
        if (isValidIpv6Literal(host)) {
            return if (allowV6) host else null
        }
        return try {
            val resolved = InetAddress.getAllByName(host)
            for (addr in resolved) {
                if (allowV4 && addr is Inet4Address) return addr.hostAddress
                if (allowV6 && addr is Inet6Address) return addr.hostAddress
            }
            null
        } catch (_: Throwable) {
            null
        }
    }

    private fun isValidCurve25519Key(rawKey: String): Boolean {
        return canonicalizeCurve25519Key(rawKey) != null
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
        val cleanPriv = canonicalizeCurve25519Key(parsed.privateKey)
        if (cleanPriv == null || parsed.peers.isEmpty()) {
            throw IllegalStateException("WireGuard config missing PrivateKey or dialable Peer")
        }

        val hasV4 = parsed.addresses.any { !it.contains(':') }
        val hasV6 = parsed.addresses.any { it.contains(':') }

        val effectiveAddrs = parsed.addresses
        val rawDnsHosts = extractDnsServers(rawConf, fallbackDns)
            .mapNotNull { normalizeWgDnsLiteral(it, allowV4 = hasV4, allowV6 = hasV6) }
            .distinct()
        val effectiveDns = rawDnsHosts.ifEmpty {
            if (hasV6 && !hasV4) listOf("2620:fe::fe") else listOf("9.9.9.9")
        }

        val sb = StringBuilder()
        sb.append("[Interface]\n")
        sb.append("PrivateKey = ").append(cleanPriv).append('\n')
        sb.append("Address = ").append(effectiveAddrs.joinToString(", ")).append('\n')
        sb.append("DNS = ").append(effectiveDns.joinToString(", ")).append('\n')
        sb.append("MTU = ").append(parsed.mtu.coerceIn(1280, 1420)).append('\n')

        for (peer in parsed.peers) {
            val cleanPub = canonicalizeCurve25519Key(peer.publicKey) ?: continue
            val resolvedEndpoint = resolveEndpointIfDomain(peer.endpoint)
            val (epHost, port) = NetworkProbe.parseHostPort(resolvedEndpoint, "", 0)
            if (epHost.isBlank() || port !in 1..65535) continue

            val defaultAllowed = buildList {
                if (hasV4) add("0.0.0.0/0")
                if (hasV6) add("::/0")
            }.ifEmpty { listOf("0.0.0.0/0") }

            val effectiveAllowed = filterByAddressFamily(peer.allowedIPs, allowV4 = hasV4, allowV6 = hasV6)
                .ifEmpty { defaultAllowed }

            sb.append("\n[Peer]\n")
            sb.append("PublicKey = ").append(cleanPub).append('\n')
            val cleanPsk = if (peer.presharedKey.isNotBlank()) canonicalizeCurve25519Key(peer.presharedKey) else null
            if (cleanPsk != null) {
                sb.append("PresharedKey = ").append(cleanPsk).append('\n')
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
        val (rawHost, port) = NetworkProbe.parseHostPort(endpoint, "", 51820)
        val host = rawHost.trim().removePrefix("[").removeSuffix("]")
        if (host.isBlank() || port !in 1..65535) return endpoint
        if (isValidIpv4Literal(host)) return "$host:$port"
        if (isValidIpv6Literal(host)) return "[$host]:$port"
        return try {
            val resolvedIp = InetAddress.getByName(host).hostAddress ?: return endpoint
            if (resolvedIp.contains(":")) "[$resolvedIp]:$port" else "$resolvedIp:$port"
        } catch (_: Throwable) {
            endpoint
        }
    }
}
