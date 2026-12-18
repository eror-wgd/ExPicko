package com.expicko.vpn

import android.content.Context
import android.util.Base64
import libv2ray.Libv2ray
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

object NetworkProbe {
    @Volatile
    private var xrayInited = false

    private val xrayMeasureLock = Any()
    private val dnsPingExecutor = ThreadPoolExecutor(
        8,
        8,
        15L,
        TimeUnit.SECONDS,
        LinkedBlockingQueue(),
        ThreadFactory { r ->
            Thread(r, "expicko-probe").apply { isDaemon = true }
        }
    ).apply {
        allowCoreThreadTimeOut(true)
    }

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .build()

    fun ensureXrayInit(context: Context) {
        if (xrayInited) return
        synchronized(this) {
            if (xrayInited) return
            try {
                val appCtx = context.applicationContext
                val assetDir = appCtx.filesDir
                for (datName in listOf("geoip.dat", "geosite.dat")) {
                    val outFile = java.io.File(assetDir, datName)
                    if (!outFile.exists() || outFile.length() == 0L) {
                        val tmpFile = java.io.File(assetDir, "$datName.${android.os.Process.myPid()}.tmp")
                        try {
                            appCtx.assets.open(datName).use { input ->
                                tmpFile.outputStream().use { output ->
                                    input.copyTo(output)
                                }
                            }
                            if (tmpFile.length() > 0L && (!outFile.exists() || outFile.length() == 0L)) {
                                if (!tmpFile.renameTo(outFile)) {
                                    tmpFile.delete()
                                }
                            } else {
                                tmpFile.delete()
                            }
                        } catch (_: Throwable) {
                            try { tmpFile.delete() } catch (_: Throwable) {}
                        }
                    }
                }
                Libv2ray.initCoreEnv(assetDir.absolutePath, "")
                xrayInited = true
            } catch (_: Throwable) {
            }
        }
    }

    fun ping(context: Context, payloadJson: String): String {
        val out = JSONObject()
        try {
            val req = JSONObject(payloadJson)
            val protocol = req.optString("protocol")
            val category = req.optString("category")
            val host = req.optString("host")
            val port = req.optInt("port", 443)

            when {
                protocol == "DoH" -> {
                    val dohUrl = req.optString("dohUrl")
                    val ms = pingDoh(dohUrl)
                    out.put("ok", ms != null)
                    out.put("latencyMs", ms ?: JSONObject.NULL)
                    out.put("usedDnsFallback", false)
                }
                protocol == "DNS" -> {
                    val rawEndpoints = mutableListOf<String>()
                    val arr = req.optJSONArray("dnsEndpoints")
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            val item = arr.optString(i).trim()
                            if (item.isNotEmpty() && item !in rawEndpoints) rawEndpoints.add(item)
                        }
                    }
                    for (field in listOf("dnsPrimary", "dnsSecondary", "dnsPrimaryIpv6", "dnsSecondaryIpv6")) {
                        val v = req.optString(field).trim()
                        if (v.isNotEmpty() && v !in rawEndpoints) rawEndpoints.add(v)
                    }
                    if (rawEndpoints.isEmpty() && host.isNotBlank()) {
                        rawEndpoints.add("$host:${port.takeIf { it > 0 } ?: 53}")
                    }

                    val parsedEndpoints = rawEndpoints.map {
                        it to parseHostPort(it, host.ifBlank { "9.9.9.9" }, port.takeIf { p -> p > 0 } ?: 53)
                    }

                    if (parsedEndpoints.isEmpty()) {
                        out.put("ok", false)
                        out.put("latencyMs", JSONObject.NULL)
                        out.put("usedDnsFallback", false)
                    } else {
                        val bestMs = pingDnsEndpointsParallel(parsedEndpoints.map { it.second }, 2700L)
                        out.put("ok", bestMs != null)
                        out.put("latencyMs", bestMs ?: JSONObject.NULL)
                        out.put("usedDnsFallback", false)
                    }
                }
                protocol == "WireGuard" -> {
                    val rawConf = req.optString("rawContent")
                    val wgDnsArg = req.optString("wgDns", "")
                        .split(",")
                        .map { it.trim() }
                        .filter { it.isNotEmpty() }
                    val dnsList = if (rawConf.isNotBlank()) {
                        WireGuardManager.extractDnsServers(rawConf, wgDnsArg)
                    } else {
                        wgDnsArg.ifEmpty { listOf("9.9.9.9") }
                    }

                    val wgRtt = if (rawConf.isNotBlank() && WireGuardManager.hasValidPeer(rawConf)) {
                        WireGuardHandshakeProbe.pingPeer(rawConf, 1400)
                    } else {
                        null
                    }

                    if (wgRtt != null && wgRtt > 0L) {
                        out.put("ok", true)
                        out.put("latencyMs", wgRtt)
                        out.put("usedDnsFallback", false)
                    } else {
                        val parsedDns = dnsList.map { parseHostPort(it, "9.9.9.9", 53) }
                        val fbMs = pingDnsEndpointsParallel(parsedDns, 2500L)
                        out.put("ok", fbMs != null)
                        out.put("latencyMs", fbMs ?: JSONObject.NULL)
                        out.put("usedDnsFallback", fbMs != null)
                    }
                }
                category == "json" -> {
                    val rawConf = req.optString("rawContent")
                    if (rawConf.isNotBlank() && WireGuardHandshakeProbe.isWireGuardJson(rawConf)) {
                        val wgRtt = WireGuardHandshakeProbe.pingJsonWireGuard(rawConf, 1500)
                        val ok = wgRtt != null && wgRtt > 0L
                        out.put("ok", ok)
                        out.put("latencyMs", if (ok) wgRtt else JSONObject.NULL)
                        out.put("usedDnsFallback", false)
                    } else {
                        val probeJson = req.optString("xrayProbeJson")
                        if (probeJson.isBlank() || !isValidXrayProbeJson(probeJson)) {
                            out.put("ok", false)
                            out.put("latencyMs", JSONObject.NULL)
                            out.put("usedDnsFallback", false)
                        } else {
                            val endpointInfo = extractProbeEndpointInfo(probeJson)
                            val tcpPrecheckFailed = if (endpointInfo != null && endpointInfo.third) {
                                pingTcp(endpointInfo.first, endpointInfo.second, 2200) == null
                            } else {
                                false
                            }
                            if (tcpPrecheckFailed) {
                                out.put("ok", false)
                                out.put("latencyMs", JSONObject.NULL)
                                out.put("usedDnsFallback", false)
                            } else {
                                ensureXrayInit(context)
                                var realDelay = -1L
                                synchronized(xrayMeasureLock) {
                                    realDelay = try {
                                        Libv2ray.measureOutboundDelay(probeJson, "https://www.gstatic.com/generate_204")
                                    } catch (_: Throwable) {
                                        -1L
                                    }
                                }
                                val ok = realDelay > 0L
                                out.put("ok", ok)
                                out.put("latencyMs", if (ok) realDelay else JSONObject.NULL)
                                out.put("usedDnsFallback", false)
                            }
                        }
                    }
                }
                category == "v2ray" -> {
                    val probeJson = req.optString("xrayProbeJson", req.optString("xrayJson"))
                    if (probeJson.isBlank() || !isValidXrayProbeJson(probeJson)) {
                        out.put("ok", false)
                        out.put("latencyMs", JSONObject.NULL)
                        out.put("usedDnsFallback", false)
                    } else {
                        val endpointInfo = extractProbeEndpointInfo(probeJson)
                        val useTcpPrecheck = endpointInfo?.third ?: true
                        val precheckHost = endpointInfo?.first?.takeIf { it.isNotBlank() } ?: host
                        val precheckPort = endpointInfo?.second?.takeIf { it in 1..65535 }
                            ?: (port.takeIf { it > 0 } ?: 443)
                        val tcpOk = !useTcpPrecheck || pingTcp(precheckHost, precheckPort, 2200) != null
                        if (!tcpOk) {
                            out.put("ok", false)
                            out.put("latencyMs", JSONObject.NULL)
                            out.put("usedDnsFallback", false)
                        } else {
                            ensureXrayInit(context)
                            var realDelay = -1L
                            synchronized(xrayMeasureLock) {
                                realDelay = try {
                                    Libv2ray.measureOutboundDelay(probeJson, "https://www.gstatic.com/generate_204")
                                } catch (_: Throwable) {
                                    -1L
                                }
                            }
                            val ok = realDelay > 0L
                            out.put("ok", ok)
                            out.put("latencyMs", if (ok) realDelay else JSONObject.NULL)
                            out.put("usedDnsFallback", false)
                        }
                    }
                }
                else -> {
                    val tcpMs = pingTcp(host, port.takeIf { it > 0 } ?: 443, 2500)
                    out.put("ok", tcpMs != null)
                    out.put("latencyMs", tcpMs ?: JSONObject.NULL)
                    out.put("usedDnsFallback", false)
                }
            }
        } catch (_: Throwable) {
            out.put("ok", false)
            out.put("latencyMs", JSONObject.NULL)
            out.put("usedDnsFallback", false)
        }
        return out.toString()
    }

    fun probeHealthyDnsRanked(endpoints: List<Pair<String, Int>>): List<Pair<String, Int>> {
        if (endpoints.isEmpty()) return emptyList()
        val latencies = java.util.concurrent.atomic.AtomicLongArray(endpoints.size)
        for (i in endpoints.indices) latencies.set(i, -1L)
        val remaining = AtomicInteger(endpoints.size)
        val allDone = CountDownLatch(1)

        endpoints.forEachIndexed { idx, ep ->
            try {
                dnsPingExecutor.execute {
                    try {
                        val ms = pingUdpDns(ep.first, ep.second, 650)
                            ?: pingUdpDns(ep.first, ep.second, 800)
                            ?: pingTcpDns(ep.first, ep.second, 800)
                        if (ms != null) {
                            latencies.set(idx, ms)
                        }
                    } catch (_: Throwable) {
                    } finally {
                        if (remaining.decrementAndGet() <= 0) {
                            allDone.countDown()
                        }
                    }
                }
            } catch (_: Throwable) {
                if (remaining.decrementAndGet() <= 0) {
                    allDone.countDown()
                }
            }
        }

        try {
            allDone.await(1800L, TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {
        }

        return endpoints.indices
            .filter { latencies.get(it) > 0L }
            .map { endpoints[it] }
    }

    fun probeDnsReachable(endpoints: List<Pair<String, Int>>): Boolean {
        if (endpoints.isEmpty()) return false
        val anyOk = AtomicBoolean(false)
        val remaining = AtomicInteger(endpoints.size)
        val signal = CountDownLatch(1)
        for ((h, p) in endpoints) {
            try {
                dnsPingExecutor.execute {
                    try {
                        val ms = pingUdpDns(h, p, 1100) ?: pingTcpDns(h, p, 1000)
                        if (ms != null) {
                            anyOk.set(true)
                            signal.countDown()
                        }
                    } catch (_: Throwable) {
                    } finally {
                        if (remaining.decrementAndGet() == 0) {
                            signal.countDown()
                        }
                    }
                }
            } catch (_: Throwable) {
                if (remaining.decrementAndGet() == 0) {
                    signal.countDown()
                }
            }
        }
        try {
            signal.await(1600L, TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {
        }
        return anyOk.get()
    }

    fun probeDohReachable(dohUrl: String?): Boolean {
        if (dohUrl.isNullOrBlank()) return false
        return pingDoh(dohUrl) != null
    }

    private fun pingDnsEndpointsParallel(endpoints: List<Pair<String, Int>>, timeoutMs: Long): Long? {
        if (endpoints.isEmpty()) return null
        val latencies = Collections.synchronizedList(mutableListOf<Long>())
        val remaining = AtomicInteger(endpoints.size)
        val firstSignal = CountDownLatch(1)
        val allSignal = CountDownLatch(1)
        for ((h, p) in endpoints) {
            try {
                dnsPingExecutor.execute {
                    try {
                        val ms = pingUdpDns(h, p, 1200) ?: pingTcpDns(h, p, 1000)
                        if (ms != null) {
                            latencies.add(ms)
                            firstSignal.countDown()
                        }
                    } catch (_: Throwable) {
                    } finally {
                        if (remaining.decrementAndGet() <= 0) {
                            firstSignal.countDown()
                            allSignal.countDown()
                        }
                    }
                }
            } catch (_: Throwable) {
                if (remaining.decrementAndGet() <= 0) {
                    firstSignal.countDown()
                    allSignal.countDown()
                }
            }
        }
        try {
            firstSignal.await(timeoutMs, TimeUnit.MILLISECONDS)
            if (remaining.get() > 0) {
                allSignal.await(250L, TimeUnit.MILLISECONDS)
            }
        } catch (_: InterruptedException) {
        }
        return synchronized(latencies) { latencies.minOrNull() }
    }

    fun fetchSubscription(url: String): String {
        val out = JSONObject()
        return try {
            val req = Request.Builder()
                .url(url)
                .header("User-Agent", "v2rayNG/1.9.16")
                .build()
            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    out.put("ok", false)
                } else {
                    out.put("ok", true)
                    out.put("content", resp.body?.string() ?: "")
                    out.put("userinfo", resp.header("subscription-userinfo") ?: "")
                    out.put("profileTitle", resp.header("profile-title") ?: "")
                }
            }
            out.toString()
        } catch (_: Throwable) {
            out.put("ok", false)
            out.toString()
        }
    }

    fun geoip(hostsJson: String): String {
        val out = JSONObject()
        try {
            val arr = JSONArray(hostsJson)
            val hostToIp = mutableMapOf<String, String>()
            val uniqueIps = LinkedHashSet<String>()
            for (i in 0 until minOf(arr.length(), 150)) {
                val host = arr.optString(i).trim()
                if (host.isEmpty() || hostToIp.containsKey(host)) continue
                try {
                    val ip = InetAddress.getByName(host).hostAddress ?: continue
                    hostToIp[host] = ip
                    uniqueIps.add(ip)
                } catch (_: Throwable) {
                }
            }

            val ipToCountry = mutableMapOf<String, String>()
            val ipChunks = uniqueIps.toList().chunked(100)
            for (chunk in ipChunks) {
                try {
                    val batchBody = JSONArray()
                    for (ip in chunk) batchBody.put(ip)
                    val req = Request.Builder()
                        .url("http://ip-api.com/batch?fields=query,status,countryCode")
                        .post(batchBody.toString().toRequestBody("application/json".toMediaType()))
                        .build()
                    httpClient.newCall(req).execute().use { resp ->
                        if (resp.isSuccessful) {
                            val body = resp.body?.string() ?: return@use
                            val resArr = JSONArray(body)
                            for (j in 0 until resArr.length()) {
                                val item = resArr.optJSONObject(j) ?: continue
                                if (item.optString("status") == "success") {
                                    val q = item.optString("query")
                                    val cc = item.optString("countryCode").uppercase()
                                    if (q.isNotEmpty() && cc.length == 2) {
                                        ipToCountry[q] = cc
                                    }
                                }
                            }
                        }
                    }
                } catch (_: Throwable) {
                }
            }

            for (ip in uniqueIps) {
                if (ipToCountry.containsKey(ip)) continue
                try {
                    val req = Request.Builder().url("https://ipwho.is/$ip").build()
                    httpClient.newCall(req).execute().use { resp ->
                        if (resp.isSuccessful) {
                            val j = JSONObject(resp.body?.string() ?: return@use)
                            if (j.optBoolean("success", false)) {
                                val cc = j.optString("country_code").uppercase()
                                if (cc.length == 2) ipToCountry[ip] = cc
                            }
                        }
                    }
                } catch (_: Throwable) {
                }
            }

            for ((host, ip) in hostToIp) {
                val cc = ipToCountry[ip]
                if (cc != null) out.put(host, cc)
            }
        } catch (_: Throwable) {
        }
        return out.toString()
    }

    private fun pingTcp(host: String, port: Int, timeoutMs: Int): Long? {
        if (host.isBlank() || port !in 1..65535) return null
        return try {
            val start = System.nanoTime()
            Socket().use { s ->
                s.connect(InetSocketAddress(host, port), timeoutMs)
            }
            maxOf(1L, (System.nanoTime() - start) / 1_000_000L)
        } catch (_: Throwable) {
            null
        }
    }

    private fun pingUdpDns(host: String, port: Int, timeoutMs: Int = 1200): Long? {
        if (host.isBlank() || port !in 1..65535) return null
        return try {
            val query = byteArrayOf(
                0x12, 0x34, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                0x07, 0x65, 0x78, 0x61, 0x6d, 0x70, 0x6c, 0x65, 0x03, 0x63, 0x6f, 0x6d,
                0x00, 0x00, 0x01, 0x00, 0x01
            )
            val addr = InetAddress.getByName(host)
            DatagramSocket().use { sock ->
                sock.soTimeout = timeoutMs
                val start = System.nanoTime()
                sock.send(DatagramPacket(query, query.size, addr, port))
                val resp = ByteArray(512)
                val pkt = DatagramPacket(resp, resp.size)
                sock.receive(pkt)
                if (pkt.length < 12) return null
                maxOf(1L, (System.nanoTime() - start) / 1_000_000L)
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun pingTcpDns(host: String, port: Int, timeoutMs: Int): Long? {
        if (host.isBlank() || port !in 1..65535) return null
        return try {
            val query = byteArrayOf(
                0x00, 0x1D,
                0x12, 0x35, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                0x07, 0x65, 0x78, 0x61, 0x6d, 0x70, 0x6c, 0x65, 0x03, 0x63, 0x6f, 0x6d,
                0x00, 0x00, 0x01, 0x00, 0x01
            )
            val start = System.nanoTime()
            Socket().use { sock ->
                sock.soTimeout = timeoutMs
                sock.connect(InetSocketAddress(host, port), timeoutMs)
                val out = sock.getOutputStream()
                val inp = sock.getInputStream()
                out.write(query)
                out.flush()
                val hdr = ByteArray(2)
                if (inp.read(hdr, 0, 2) < 2) return null
                val msgLen = ((hdr[0].toInt() and 0xFF) shl 8) or (hdr[1].toInt() and 0xFF)
                if (msgLen < 12 || msgLen > 8192) return null
                val body = ByteArray(minOf(msgLen, 64))
                if (inp.read(body) < 12) return null
            }
            maxOf(1L, (System.nanoTime() - start) / 1_000_000L)
        } catch (_: Throwable) {
            null
        }
    }

    private fun pingDoh(dohUrl: String): Long? {
        if (!dohUrl.startsWith("https://")) return null
        return try {
            val dnsQuery = byteArrayOf(
                0xab.toByte(), 0xcd.toByte(), 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                0x07, 0x65, 0x78, 0x61, 0x6d, 0x70, 0x6c, 0x65, 0x03, 0x63, 0x6f, 0x6d, 0x00, 0x00, 0x01, 0x00, 0x01
            )
            val req = Request.Builder()
                .url(dohUrl)
                .post(dnsQuery.toRequestBody("application/dns-message".toMediaType()))
                .header("Accept", "application/dns-message")
                .build()
            val start = System.nanoTime()
            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val bytes = resp.body?.bytes() ?: return null
                if (bytes.size < 12) return null
                maxOf(1L, (System.nanoTime() - start) / 1_000_000L)
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun isValidRealityPublicKey(raw: String): Boolean {
        val clean = raw.replace("\\s".toRegex(), "")
        if (clean.isEmpty()) return false
        val normalized = clean.replace('-', '+').replace('_', '/')
        val padded = when (normalized.length % 4) {
            2 -> "$normalized=="
            3 -> "$normalized="
            else -> normalized
        }
        return try {
            Base64.decode(padded, Base64.DEFAULT).size == 32
        } catch (_: Throwable) {
            false
        }
    }

    private fun extractProbeEndpointInfo(probeJson: String): Triple<String, Int, Boolean>? {
        return try {
            val root = JSONObject(probeJson)
            val outbounds = root.optJSONArray("outbounds") ?: return null
            if (outbounds.length() == 0) return null
            val first = outbounds.optJSONObject(0) ?: return null
            val proto = first.optString("protocol").trim().lowercase()
            val settings = first.optJSONObject("settings") ?: return null

            var host = ""
            var port = 0
            when (proto) {
                "vless", "vmess" -> {
                    val node = settings.optJSONArray("vnext")?.optJSONObject(0) ?: return null
                    host = node.optString("address").trim()
                    port = node.optInt("port", 0)
                }
                "trojan", "shadowsocks", "socks", "http" -> {
                    val srv = settings.optJSONArray("servers")?.optJSONObject(0) ?: return null
                    host = srv.optString("address").trim()
                    port = srv.optInt("port", 0)
                }
                "freedom" -> {
                    return Triple("", 0, false)
                }
                else -> return null
            }

            val stream = first.optJSONObject("streamSettings")
            val dialerProxy = stream?.optJSONObject("sockopt")?.optString("dialerProxy")?.trim().orEmpty()
            val network = stream?.optString("network")?.trim()?.lowercase().orEmpty()
            val isUdpTransport = network in setOf("kcp", "mkcp", "quic")
            val isLoopback = host == "127.0.0.1" || host == "::1" || host.equals("localhost", ignoreCase = true)
            val useTcpPrecheck = host.isNotBlank() && port in 1..65535 && !isLoopback && dialerProxy.isEmpty() && !isUdpTransport
            Triple(host, port, useTcpPrecheck)
        } catch (_: Throwable) {
            null
        }
    }

    private fun isValidXrayProbeJson(rawJson: String): Boolean {
        return try {
            val root = JSONObject(rawJson)
            val outbounds = root.optJSONArray("outbounds") ?: return false
            if (outbounds.length() == 0) return false
            val first = outbounds.optJSONObject(0) ?: return false
            val proto = first.optString("protocol").trim().lowercase()
            val settings = first.optJSONObject("settings") ?: return false
            when (proto) {
                "vless", "vmess" -> {
                    val vnext = settings.optJSONArray("vnext") ?: return false
                    if (vnext.length() == 0) return false
                    val node = vnext.optJSONObject(0) ?: return false
                    val addr = node.optString("address").trim()
                    val port = node.optInt("port", 0)
                    val users = node.optJSONArray("users") ?: return false
                    if (addr.isEmpty() || port !in 1..65535 || users.length() == 0) return false
                    val user = users.optJSONObject(0) ?: return false
                    if (user.optString("id").trim().isEmpty()) return false
                }
                "trojan" -> {
                    val servers = settings.optJSONArray("servers") ?: return false
                    if (servers.length() == 0) return false
                    val srv = servers.optJSONObject(0) ?: return false
                    val addr = srv.optString("address").trim()
                    val port = srv.optInt("port", 0)
                    val pass = srv.optString("password").trim()
                    if (addr.isEmpty() || port !in 1..65535 || pass.isEmpty()) return false
                }
                "shadowsocks" -> {
                    val servers = settings.optJSONArray("servers") ?: return false
                    if (servers.length() == 0) return false
                    val srv = servers.optJSONObject(0) ?: return false
                    val addr = srv.optString("address").trim()
                    val port = srv.optInt("port", 0)
                    val method = srv.optString("method").trim()
                    val pass = srv.optString("password").trim()
                    if (addr.isEmpty() || port !in 1..65535 || method.isEmpty() || pass.isEmpty()) return false
                }
                "socks", "http" -> {
                    val servers = settings.optJSONArray("servers") ?: return false
                    if (servers.length() == 0) return false
                    val srv = servers.optJSONObject(0) ?: return false
                    val addr = srv.optString("address").trim()
                    val port = srv.optInt("port", 0)
                    if (addr.isEmpty() || port !in 1..65535) return false
                }
                "freedom" -> {
                    val hasFrag = settings.optJSONObject("fragment") != null
                    val noises = settings.optJSONArray("noises")
                    val hasNoise = noises != null && noises.length() > 0
                    if (!hasFrag && !hasNoise) return false
                }
                else -> return false
            }
            val stream = first.optJSONObject("streamSettings")
            if (stream != null && stream.optString("security").equals("reality", ignoreCase = true)) {
                val reality = stream.optJSONObject("realitySettings") ?: return false
                if (!isValidRealityPublicKey(reality.optString("publicKey"))) return false
            }
            true
        } catch (_: Throwable) {
            false
        }
    }

    fun parseHostPort(endpoint: String, fallbackHost: String, fallbackPort: Int): Pair<String, Int> {
        val clean = endpoint.trim()
        if (clean.isEmpty()) return Pair(fallbackHost, fallbackPort)
        val bracketMatch = Regex("^\\[([^\\]]+)\\]:?(\\d{1,5})?$").find(clean)
        if (bracketMatch != null) {
            val h = bracketMatch.groupValues[1]
            val p = bracketMatch.groupValues[2].toIntOrNull() ?: fallbackPort
            return Pair(h, p)
        }
        val colonIdx = clean.lastIndexOf(':')
        if (colonIdx > 0 && clean.count { it == ':' } == 1) {
            val h = clean.substring(0, colonIdx)
            val p = clean.substring(colonIdx + 1).toIntOrNull() ?: fallbackPort
            return Pair(h, p)
        }
        return Pair(clean, fallbackPort)
    }
}
