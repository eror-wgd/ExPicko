package com.expicko.vpn

import android.content.Context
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
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

object NetworkProbe {
    @Volatile
    private var xrayInited = false

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .build()

    private val xrayPingSemaphore = java.util.concurrent.Semaphore(2)
    private val dnsPingExecutor = Executors.newCachedThreadPool()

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
                        try {
                            appCtx.assets.open(datName).use { input ->
                                outFile.outputStream().use { output ->
                                    input.copyTo(output)
                                }
                            }
                        } catch (_: Exception) {
                        }
                    }
                }
                Libv2ray.initCoreEnv(assetDir.absolutePath, "")
                xrayInited = true
            } catch (_: Exception) {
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
                        val latencies = Collections.synchronizedList(mutableListOf<Long>())
                        val latch = CountDownLatch(parsedEndpoints.size)
                        for ((_, hp) in parsedEndpoints) {
                            dnsPingExecutor.execute {
                                try {
                                    val ms = pingUdpDns(hp.first, hp.second) ?: pingTcp(hp.first, hp.second, 2000)
                                    if (ms != null) latencies.add(ms)
                                } finally {
                                    latch.countDown()
                                }
                            }
                        }
                        latch.await(2700, TimeUnit.MILLISECONDS)
                        val bestMs = latencies.minOrNull()
                        out.put("ok", bestMs != null)
                        out.put("latencyMs", bestMs ?: JSONObject.NULL)
                        out.put("usedDnsFallback", false)
                    }
                }
                protocol == "WireGuard" -> {
                    val epMs = if (host.isNotBlank() && host != "127.0.0.1") {
                        pingTcp(host, port.takeIf { it > 0 } ?: 51820, 1800)
                    } else null
                    if (epMs != null) {
                        out.put("ok", true)
                        out.put("latencyMs", epMs)
                        out.put("usedDnsFallback", false)
                    } else {
                        val dnsList = req.optString("wgDns", "9.9.9.9")
                            .split(",")
                            .map { it.trim() }
                            .filter { it.isNotEmpty() }
                            .ifEmpty { listOf("9.9.9.9") }
                        val latencies = Collections.synchronizedList(mutableListOf<Long>())
                        val latch = CountDownLatch(dnsList.size)
                        for (ep in dnsList) {
                            val (fbHost, fbPort) = parseHostPort(ep, "9.9.9.9", 53)
                            dnsPingExecutor.execute {
                                try {
                                    val ms = pingUdpDns(fbHost, fbPort) ?: pingTcp(fbHost, fbPort, 2000)
                                    if (ms != null) latencies.add(ms)
                                } finally {
                                    latch.countDown()
                                }
                            }
                        }
                        latch.await(2500, TimeUnit.MILLISECONDS)
                        val fbMs = latencies.minOrNull()
                        out.put("ok", fbMs != null)
                        out.put("latencyMs", fbMs ?: JSONObject.NULL)
                        out.put("usedDnsFallback", fbMs != null)
                    }
                }
                category == "v2ray" || category == "json" -> {
                    ensureXrayInit(context)
                    val xrayJson = req.optString("xrayJson")
                    val delay = if (xrayJson.isNotBlank()) {
                        var measured = -1L
                        try {
                            xrayPingSemaphore.acquire()
                            measured = Libv2ray.measureOutboundDelay(xrayJson, "https://www.gstatic.com/generate_204")
                        } catch (_: Exception) {
                            measured = -1L
                        } finally {
                            xrayPingSemaphore.release()
                        }
                        measured
                    } else -1L
                    if (delay > 0) {
                        out.put("ok", true)
                        out.put("latencyMs", delay)
                        out.put("usedDnsFallback", false)
                    } else {
                        val tcpMs = pingTcp(host, port.takeIf { it > 0 } ?: 443, 2500)
                        out.put("ok", tcpMs != null)
                        out.put("latencyMs", tcpMs ?: JSONObject.NULL)
                        out.put("usedDnsFallback", false)
                    }
                }
                else -> {
                    val tcpMs = pingTcp(host, port.takeIf { it > 0 } ?: 443, 2500)
                    out.put("ok", tcpMs != null)
                    out.put("latencyMs", tcpMs ?: JSONObject.NULL)
                    out.put("usedDnsFallback", false)
                }
            }
        } catch (_: Exception) {
            out.put("ok", false)
            out.put("latencyMs", JSONObject.NULL)
            out.put("usedDnsFallback", false)
        }
        return out.toString()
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
        } catch (_: Exception) {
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
                } catch (_: Exception) {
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
                } catch (_: Exception) {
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
                } catch (_: Exception) {
                }
            }

            for ((host, ip) in hostToIp) {
                val cc = ipToCountry[ip]
                if (cc != null) out.put(host, cc)
            }
        } catch (_: Exception) {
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
        } catch (_: Exception) {
            null
        }
    }

    private fun pingUdpDns(host: String, port: Int): Long? {
        if (host.isBlank() || port !in 1..65535) return null
        return try {
            val query = byteArrayOf(
                0x12, 0x34, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                0x00, 0x00, 0x01, 0x00, 0x01
            )
            val addr = InetAddress.getByName(host)
            DatagramSocket().use { sock ->
                sock.soTimeout = 2200
                val start = System.nanoTime()
                sock.send(DatagramPacket(query, query.size, addr, port))
                val resp = ByteArray(512)
                sock.receive(DatagramPacket(resp, resp.size))
                maxOf(1L, (System.nanoTime() - start) / 1_000_000L)
            }
        } catch (_: Exception) {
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
        } catch (_: Exception) {
            null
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
