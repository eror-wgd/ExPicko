package com.expicko.vpn

import android.content.Context
import libv2ray.CoreCallbackHandler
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
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.TimeUnit

object NetworkProbe {
    @Volatile
    private var xrayInited = false

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .build()

    private val xrayPingSemaphore = java.util.concurrent.Semaphore(2)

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
                    val (dnsHost, dnsPort) = parseHostPort(req.optString("dnsPrimary"), host, port.takeIf { it > 0 } ?: 53)
                    val ms = pingUdpDns(dnsHost, dnsPort) ?: pingTcp(dnsHost, dnsPort, 2200)
                    out.put("ok", ms != null)
                    out.put("latencyMs", ms ?: JSONObject.NULL)
                    out.put("usedDnsFallback", false)
                }
                protocol == "WireGuard" -> {
                    val epMs = pingTcp(host, port.takeIf { it > 0 } ?: 51820, 1800)
                    if (epMs != null) {
                        out.put("ok", true)
                        out.put("latencyMs", epMs)
                        out.put("usedDnsFallback", false)
                    } else {
                        val firstDns = req.optString("wgDns", "9.9.9.9").split(",")[0].trim()
                        val (fbHost, fbPort) = parseHostPort(firstDns, "9.9.9.9", 53)
                        val fbMs = pingUdpDns(fbHost, fbPort) ?: pingTcp(fbHost, fbPort, 2000)
                        out.put("ok", fbMs != null)
                        out.put("latencyMs", fbMs ?: JSONObject.NULL)
                        out.put("usedDnsFallback", fbMs != null)
                    }
                }
                category == "v2ray" || category == "json" -> {
                    ensureXrayInit(context)
                    val xrayJson = req.optString("xrayJson")
                    val wantExitCountry = req.optBoolean("detectExitCountry", false)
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
                        if (wantExitCountry && xrayJson.isNotBlank()) {
                            val exitCc = detectXrayExitCountry(context, xrayJson)
                            if (exitCc != null) {
                                out.put("exitCountryCode", exitCc)
                            }
                        }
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

            // Fallback via ipwho.is for any unresolved IP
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

    fun detectXrayExitCountryJson(context: Context, xrayJson: String): String {
        val out = JSONObject()
        val cc = detectXrayExitCountry(context, xrayJson)
        if (cc != null) {
            out.put("ok", true)
            out.put("countryCode", cc)
        } else {
            out.put("ok", false)
        }
        return out.toString()
    }

    fun detectXrayExitCountry(context: Context, xrayJson: String): String? {
        if (xrayJson.isBlank()) return null
        ensureXrayInit(context)
        val freePort = try {
            ServerSocket(0).use { it.localPort }
        } catch (_: Exception) {
            return null
        }
        val probeJson = try {
            val root = JSONObject(xrayJson)
            root.remove("stats")
            root.remove("fakedns")
            val inbounds = root.optJSONArray("inbounds") ?: JSONArray()
            val newInbounds = JSONArray()
            var hasSocks = false
            for (i in 0 until inbounds.length()) {
                val ib = inbounds.optJSONObject(i) ?: continue
                if (ib.optString("protocol").equals("socks", ignoreCase = true)) {
                    ib.put("port", freePort)
                    ib.put("listen", "127.0.0.1")
                    newInbounds.put(ib)
                    hasSocks = true
                }
            }
            if (!hasSocks) {
                val socksIb = JSONObject()
                socksIb.put("tag", "socks")
                socksIb.put("port", freePort)
                socksIb.put("listen", "127.0.0.1")
                socksIb.put("protocol", "socks")
                socksIb.put("settings", JSONObject().put("auth", "noauth").put("udp", false))
                newInbounds.put(socksIb)
            }
            root.put("inbounds", newInbounds)
            root.toString()
        } catch (_: Exception) {
            return null
        }

        var controller: libv2ray.CoreController? = null
        return try {
            xrayPingSemaphore.acquire()
            controller = Libv2ray.newCoreController(object : CoreCallbackHandler {
                override fun startup(): Long = 0L
                override fun shutdown(): Long = 0L
                override fun onEmitStatus(l: Long, s: String?): Long = 0L
            })
            controller.startLoop(probeJson, 0)

            // Wait briefly for loopback SOCKS5 port to open (max ~900ms)
            var ready = false
            for (attempt in 0 until 18) {
                try {
                    Socket().use { s ->
                        s.connect(InetSocketAddress("127.0.0.1", freePort), 60)
                    }
                    ready = true
                    break
                } catch (_: Exception) {
                    Thread.sleep(50)
                }
            }
            if (!ready) return null

            val socksClient = OkHttpClient.Builder()
                .proxy(Proxy(Proxy.Type.SOCKS, InetSocketAddress("127.0.0.1", freePort)))
                .connectTimeout(4, TimeUnit.SECONDS)
                .readTimeout(4, TimeUnit.SECONDS)
                .build()

            for (probeUrl in listOf(
                "http://ip-api.com/json/?fields=status,countryCode",
                "https://api.country.is/",
                "https://ipwho.is/"
            )) {
                try {
                    val req = Request.Builder().url(probeUrl).build()
                    socksClient.newCall(req).execute().use { resp ->
                        if (resp.isSuccessful) {
                            val body = resp.body?.string() ?: return@use
                            val j = JSONObject(body)
                            val cc = (
                                j.optString("country")
                                    .ifBlank { j.optString("countryCode") }
                                    .ifBlank { j.optString("country_code") }
                            ).trim().uppercase()
                            if (cc.length == 2 && cc != "ZZ") return cc
                        }
                    }
                } catch (_: Exception) {
                }
            }
            null
        } catch (_: Exception) {
            null
        } finally {
            try {
                controller?.stopLoop()
            } catch (_: Exception) {
            }
            xrayPingSemaphore.release()
        }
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
