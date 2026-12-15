package com.expicko.vpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import libv2ray.CoreCallbackHandler
import libv2ray.CoreController
import libv2ray.Libv2ray
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.util.concurrent.TimeUnit

class ExPickoVpnService : VpnService() {

    companion object {
        const val ACTION_START = "com.expicko.vpn.START"
        const val ACTION_STOP = "com.expicko.vpn.STOP"
        const val EXTRA_PAYLOAD = "payload"
        private const val CHANNEL_ID = "expicko_vpn_channel"
        private const val NOTIFICATION_ID = 1001
    }

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val engineMutex = Mutex()
    private val engineLock = Any()
    private var activeJob: Job? = null
    private var statsJob: Job? = null
    private var exitGeoJob: Job? = null

    private var tunPfd: ParcelFileDescriptor? = null
    private var coreController: CoreController? = null
    private var useHevTunActive = false
    private var wgManager: WireGuardManager? = null
    private var dnsLoop: LocalDnsTunnelLoop? = null

    private var currentConfigId: String? = null
    @Volatile
    private var detectedExitCountry: String? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                activeJob?.cancel()
                serviceScope.launch {
                    engineMutex.withLock {
                        stopAllEngines()
                    }
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                }
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val payloadRaw = intent.getStringExtra(EXTRA_PAYLOAD) ?: return START_NOT_STICKY
                startForegroundCompat("ExPickoVPN", "Connecting...")
                activeJob?.cancel()
                activeJob = serviceScope.launch {
                    engineMutex.withLock {
                        handleStart(payloadRaw)
                    }
                }
                return START_STICKY
            }
        }
        return START_NOT_STICKY
    }

    override fun onRevoke() {
        activeJob?.cancel()
        serviceScope.launch {
            engineMutex.withLock {
                stopAllEngines()
            }
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
        super.onRevoke()
    }

    override fun onDestroy() {
        activeJob?.cancel()
        stopAllEngines()
        super.onDestroy()
    }

    private suspend fun handleStart(payloadRaw: String) {
        stopAllEngines(emitDisconnected = false)
        detectedExitCountry = null

        val payload = try {
            JSONObject(payloadRaw)
        } catch (_: Exception) {
            VpnStateHolder.update(
                VpnSnapshot(
                    status = "disconnected",
                    error = "Invalid payload",
                    errorTimestamp = System.currentTimeMillis()
                )
            )
            stopSelf()
            return
        }

        val configId = payload.optString("configId")
        val name = payload.optString("name", "ExPickoVPN")
        val protocol = payload.optString("protocol")
        val category = payload.optString("category")
        val settings = payload.optJSONObject("settings") ?: JSONObject()
        currentConfigId = configId

        VpnStateHolder.update(
            VpnSnapshot(
                status = "connecting",
                configId = configId
            )
        )

        try {
            when {
                category == "v2ray" || category == "json" -> {
                    startXrayEngine(configId, name, protocol, payload.optString("xrayJson"), settings)
                }
                protocol == "WireGuard" -> {
                    val rawConf = payload.optString("rawContent")
                    val wgObj = payload.optJSONObject("wireguard")
                    val wgDns = wgObj?.optString("dns", "1.1.1.1")
                        ?.split(",")?.firstOrNull()?.trim().orEmpty().ifEmpty { "1.1.1.1" }
                    startWireGuardWithFallback(configId, name, rawConf, wgDns)
                }
                protocol == "DNS" -> {
                    val dnsObj = payload.optJSONObject("dns")
                    val endpoints = mutableListOf<Pair<String, Int>>()
                    val primary = dnsObj?.optString("primary").orEmpty()
                    val secondary = dnsObj?.optString("secondary").orEmpty()
                    val primaryV6 = dnsObj?.optString("primaryIpv6").orEmpty()
                    val secondaryV6 = dnsObj?.optString("secondaryIpv6").orEmpty()
                    if (primary.isNotBlank()) endpoints.add(NetworkProbe.parseHostPort(primary, "9.9.9.9", 53))
                    if (secondary.isNotBlank()) endpoints.add(NetworkProbe.parseHostPort(secondary, "149.112.112.112", 53))
                    if (primaryV6.isNotBlank()) endpoints.add(NetworkProbe.parseHostPort(primaryV6, "2620:fe::fe", 53))
                    if (secondaryV6.isNotBlank()) endpoints.add(NetworkProbe.parseHostPort(secondaryV6, "2620:fe::9", 53))
                    if (endpoints.isEmpty()) endpoints.add(Pair("9.9.9.9", 53))
                    startDnsOrDohTunnel(configId, name, "DNS", null, endpoints, wgFallback = false)
                }
                protocol == "DoH" -> {
                    val dohUrl = payload.optString("dohUrl", payload.optString("rawContent"))
                    startDnsOrDohTunnel(configId, name, "DOH", dohUrl, emptyList(), wgFallback = false)
                }
                else -> {
                    throw IllegalArgumentException("Unsupported protocol: $protocol")
                }
            }
        } catch (e: Exception) {
            stopAllEngines(emitDisconnected = false)
            VpnStateHolder.update(
                VpnSnapshot(
                    status = "disconnected",
                    configId = null,
                    error = e.message ?: "Connection failed",
                    errorTimestamp = System.currentTimeMillis()
                )
            )
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    private fun startXrayEngine(
        configId: String,
        name: String,
        protocol: String,
        xrayJson: String,
        settings: JSONObject
    ) {
        if (xrayJson.isBlank()) throw IllegalStateException("Empty Xray config")

        val mtu = settings.optInt("vpnMtu", 1500).coerceIn(1280, 9000)
        val vpnDns = settings.optString("vpnDns", "9.9.9.9").trim().ifEmpty { "9.9.9.9" }
        val useHevTun = settings.optBoolean("useHevTun", true)
        val socksPort = settings.optInt("socksPort", 10808)
        val hevLogLevel = settings.optString("hevTunLogLevel", "warn")
        val ifaceRaw = settings.optString("vpnInterfaceAddress", "10.10.14.x")
        val tunIp = ifaceRaw.replace("x", "1").substringBefore("/").ifBlank { "10.10.14.1" }

        NetworkProbe.ensureXrayInit(this)
        val controller = Libv2ray.newCoreController(object : CoreCallbackHandler {
            override fun startup(): Long = 0L
            override fun shutdown(): Long = 0L
            override fun onEmitStatus(l: Long, s: String?): Long = 0L
        })
        coreController = controller

        val builder = Builder()
            .setSession(name)
            .setMtu(mtu)
            .addAddress(tunIp, 24)
            .addRoute("0.0.0.0", 0)
            .addDnsServer(vpnDns)
            .addDisallowedApplication(packageName)

        val preferIpv6 = settings.optBoolean("preferIpv6", false)
        if (preferIpv6) {
            builder.addAddress("fd00:10:10::1", 64)
            builder.addRoute("::", 0)
        }

        val pfd = builder.establish() ?: throw IllegalStateException("Failed to establish VPN TUN")
        tunPfd = pfd

        if (useHevTun) {
            controller.startLoop(xrayJson, 0)
            val tproxyConf = File(filesDir, "tproxy.conf")
            val ipv6Line = if (preferIpv6) "\n                  ipv6: 'fd00:10:10::1'" else ""
            tproxyConf.writeText(
                """
                tunnel:
                  name: tun0
                  mtu: $mtu
                  multi-queue: false
                  ipv4: $tunIp$ipv6Line
                socks5:
                  port: $socksPort
                  address: 127.0.0.1
                  udp: 'udp'
                misc:
                  task-stack-size: 81920
                  tcp-buffer-size: 65536
                  connect-timeout: 5000
                  read-write-timeout: 60000
                  log-level: '$hevLogLevel'
                """.trimIndent()
            )
            HevTProxyBridge.start(tproxyConf.absolutePath, pfd.fd)
            useHevTunActive = true
        } else {
            useHevTunActive = false
            controller.startLoop(xrayJson, pfd.fd)
        }

        val tunnelLabel = protocol.ifBlank { "Xray" }
        startForegroundCompat("ExPickoVPN · $name", "Connected · $tunnelLabel Tunnel")
        VpnStateHolder.update(
            VpnSnapshot(
                status = "connected",
                configId = configId,
                wgFallbackToDns = false,
                activeDnsUsed = null,
                exitCountryCode = detectedExitCountry
            )
        )
        startXrayExitCountryProbe(configId, name, tunnelLabel, socksPort)
        startXrayStatsLoop(configId)
    }

    private fun startXrayExitCountryProbe(
        configId: String,
        name: String,
        tunnelLabel: String,
        socksPort: Int
    ) {
        exitGeoJob?.cancel()
        exitGeoJob = serviceScope.launch {
            delay(450)
            val cc = queryExitCountryOverSocks(socksPort) ?: return@launch
            if (currentConfigId == configId && isActive) {
                detectedExitCountry = cc
                startForegroundCompat("ExPickoVPN · $name", "Connected · $tunnelLabel · $cc")
                val cur = VpnStateHolder.snapshot
                if (cur.status == "connected" && cur.configId == configId) {
                    VpnStateHolder.update(cur.copy(exitCountryCode = cc))
                }
            }
        }
    }

    private fun queryExitCountryOverSocks(socksPort: Int): String? {
        return try {
            val client = OkHttpClient.Builder()
                .proxy(Proxy(Proxy.Type.SOCKS, InetSocketAddress("127.0.0.1", socksPort)))
                .connectTimeout(5, TimeUnit.SECONDS)
                .readTimeout(5, TimeUnit.SECONDS)
                .build()

            for (probeUrl in listOf(
                "https://api.country.is/",
                "http://ip-api.com/json/?fields=status,countryCode",
                "https://ipwho.is/"
            )) {
                try {
                    val req = Request.Builder().url(probeUrl).build()
                    client.newCall(req).execute().use { resp ->
                        if (resp.isSuccessful) {
                            val body = resp.body?.string() ?: return@use
                            val j = JSONObject(body)
                            val cc = (
                                j.optString("country")
                                    .ifBlank { j.optString("countryCode") }
                                    .ifBlank { j.optString("country_code") }
                            )
                                .trim()
                                .uppercase()
                            if (cc.length == 2 && cc != "ZZ") return cc
                        }
                    }
                } catch (_: Exception) {
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun startXrayStatsLoop(configId: String) {
        statsJob?.cancel()
        statsJob = serviceScope.launch {
            var prevRx = 0L
            var prevTx = 0L
            while (isActive) {
                delay(1000)
                var totalRx = prevRx
                var totalTx = prevTx
                if (useHevTunActive) {
                    val arr = HevTProxyBridge.stats()
                    if (arr != null && arr.size >= 4) {
                        totalTx = arr[1]
                        totalRx = arr[3]
                    }
                } else {
                    val (downDelta, upDelta) = queryXrayTrafficDelta(coreController)
                    totalRx += downDelta
                    totalTx += upDelta
                }
                val rxSpeed = maxOf(0L, totalRx - prevRx)
                val txSpeed = maxOf(0L, totalTx - prevTx)
                prevRx = totalRx
                prevTx = totalTx

                VpnStateHolder.update(
                    VpnSnapshot(
                        status = "connected",
                        configId = configId,
                        wgFallbackToDns = false,
                        activeDnsUsed = null,
                        exitCountryCode = detectedExitCountry,
                        rxBytes = totalRx,
                        txBytes = totalTx,
                        rxSpeedBps = rxSpeed,
                        txSpeedBps = txSpeed
                    )
                )
            }
        }
    }

    private suspend fun startWireGuardWithFallback(
        configId: String,
        name: String,
        rawConf: String,
        wgDns: String
    ) {
        val manager = WireGuardManager(this) {
            stopAllEngines(emitDisconnected = true)
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
        wgManager = manager
        var wgStarted = false
        try {
            manager.start(rawConf)
            wgStarted = true
        } catch (_: Exception) {
            wgStarted = false
        }

        if (wgStarted) {
            // Trigger an immediate DNS packet through the WireGuard TUN so handshake happens right away
            serviceScope.launch {
                try {
                    val probeQuery = byteArrayOf(
                        0x19, 0x20, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                        0x07, 0x65, 0x78, 0x61, 0x6d, 0x70, 0x6c, 0x65, 0x03, 0x63, 0x6f, 0x6d,
                        0x00, 0x00, 0x01, 0x00, 0x01
                    )
                    DatagramSocket().use { sock ->
                        sock.soTimeout = 1500
                        sock.send(DatagramPacket(probeQuery, probeQuery.size, InetAddress.getByName("1.1.1.1"), 53))
                        val resp = ByteArray(512)
                        sock.receive(DatagramPacket(resp, resp.size))
                    }
                } catch (_: Exception) {
                }
            }

            // Monitor handshake / real download RX for up to 3.5 seconds
            var gotDownload = false
            for (attempt in 0 until 7) {
                delay(500)
                val (rx, _) = manager.getStats()
                if (rx > 0L) {
                    gotDownload = true
                    break
                }
            }

            if (gotDownload) {
                startForegroundCompat("ExPickoVPN · $name", "WireGuard Connected")
                VpnStateHolder.update(
                    VpnSnapshot(
                        status = "connected",
                        configId = configId,
                        wgFallbackToDns = false,
                        activeDnsUsed = wgDns
                    )
                )
                statsJob?.cancel()
                statsJob = serviceScope.launch {
                    var prevRx = 0L
                    var prevTx = 0L
                    while (isActive) {
                        delay(1000)
                        val (rx, tx) = manager.getStats()
                        val rxSpeed = maxOf(0L, rx - prevRx)
                        val txSpeed = maxOf(0L, tx - prevTx)
                        prevRx = rx
                        prevTx = tx
                        VpnStateHolder.update(
                            VpnSnapshot(
                                status = "connected",
                                configId = configId,
                                wgFallbackToDns = false,
                                activeDnsUsed = wgDns,
                                rxBytes = rx,
                                txBytes = tx,
                                rxSpeedBps = rxSpeed,
                                txSpeedBps = txSpeed
                            )
                        )
                    }
                }
                return
            }

            // No RX download received -> seamlessly fall back to this WireGuard config's DNS
            manager.stop()
            delay(250)
        }

        val fallbackPair = NetworkProbe.parseHostPort(wgDns, "9.9.9.9", 53)
        startDnsOrDohTunnel(
            configId = configId,
            name = name,
            mode = "DNS",
            dohUrl = null,
            dnsServers = listOf(fallbackPair),
            wgFallback = true
        )
    }

    private fun startDnsOrDohTunnel(
        configId: String,
        name: String,
        mode: String,
        dohUrl: String?,
        dnsServers: List<Pair<String, Int>>,
        wgFallback: Boolean
    ) {
        val builder = Builder()
            .setSession(name)
            .setMtu(1500)
            .addAddress("10.10.14.1", 24)
            .addRoute("10.10.14.2", 32)
            .addDnsServer("10.10.14.2")
            .addAddress("fd00:10:10::1", 64)
            .addRoute("fd00:10:10::2", 128)
            .addDnsServer("fd00:10:10::2")
            .addDisallowedApplication(packageName)

        val pfd = builder.establish() ?: throw IllegalStateException("Failed to establish DNS TUN")
        tunPfd = pfd

        val loop = LocalDnsTunnelLoop(
            vpnService = this,
            tunPfd = pfd,
            mode = mode,
            dohUrl = dohUrl,
            dnsServers = dnsServers
        )
        dnsLoop = loop

        if (!loop.probeConnection()) {
            throw IllegalStateException(
                if (mode == "DOH") "DoH server unreachable" else "DNS server unreachable"
            )
        }
        loop.start()

        val activeDnsLabel = if (mode == "DOH") {
            dohUrl ?: "DoH"
        } else {
            dnsServers.firstOrNull()?.let { "${it.first}:${it.second}" } ?: "9.9.9.9"
        }

        startForegroundCompat("ExPickoVPN · $name", "Connected · $activeDnsLabel")
        VpnStateHolder.update(
            VpnSnapshot(
                status = "connected",
                configId = configId,
                wgFallbackToDns = wgFallback,
                activeDnsUsed = activeDnsLabel,
                rxBytes = loop.rxBytes.get(),
                txBytes = loop.txBytes.get()
            )
        )

        statsJob?.cancel()
        statsJob = serviceScope.launch {
            var prevRx = 0L
            var prevTx = 0L
            while (isActive) {
                delay(1000)
                val rx = loop.rxBytes.get()
                val tx = loop.txBytes.get()
                val rxSpeed = maxOf(0L, rx - prevRx)
                val txSpeed = maxOf(0L, tx - prevTx)
                prevRx = rx
                prevTx = tx
                VpnStateHolder.update(
                    VpnSnapshot(
                        status = "connected",
                        configId = configId,
                        wgFallbackToDns = wgFallback,
                        activeDnsUsed = activeDnsLabel,
                        rxBytes = rx,
                        txBytes = tx,
                        rxSpeedBps = rxSpeed,
                        txSpeedBps = txSpeed
                    )
                )
            }
        }
    }

    private fun stopAllEngines(emitDisconnected: Boolean = true) {
        synchronized(engineLock) {
            statsJob?.cancel()
            statsJob = null
            exitGeoJob?.cancel()
            exitGeoJob = null
            detectedExitCountry = null

            try {
                dnsLoop?.stop()
            } catch (_: Exception) {
            }
            dnsLoop = null

            try {
                wgManager?.stop()
            } catch (_: Exception) {
            }
            wgManager = null

            val hadHev = useHevTunActive
            if (hadHev) {
                HevTProxyBridge.stop()
                useHevTunActive = false
                try {
                    Thread.sleep(80)
                } catch (_: Exception) {
                }
            }

            try {
                coreController?.stopLoop()
            } catch (_: Exception) {
            }
            coreController = null

            try {
                tunPfd?.close()
            } catch (_: Exception) {
            }
            tunPfd = null

            if (emitDisconnected) {
                VpnStateHolder.update(VpnSnapshot(status = "disconnected", configId = null))
            }
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "ExPickoVPN Tunnel",
                NotificationManager.IMPORTANCE_LOW
            )
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(channel)
        }
    }

    private fun startForegroundCompat(title: String, text: String) {
        val openIntent = Intent(this, MainActivity::class.java)
        val openPi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopIntent = Intent(this, ExPickoVpnService::class.java).apply { action = ACTION_STOP }
        val stopPi = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(openPi)
            .addAction(0, "Disconnect", stopPi)
            .setOngoing(true)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun queryXrayTrafficDelta(controller: CoreController?): Pair<Long, Long> {
        if (controller == null) return Pair(0L, 0L)
        return try {
            val method = controller.javaClass.methods.firstOrNull {
                it.name == "queryAllOutboundTrafficStats" && it.parameterCount == 0
            } ?: return Pair(0L, 0L)
            val raw = method.invoke(controller) as? String ?: return Pair(0L, 0L)
            if (raw.isBlank()) return Pair(0L, 0L)

            var down = 0L
            var up = 0L
            for (entry in raw.split(";")) {
                if (entry.isBlank()) continue
                val parts = entry.split(",")
                if (parts.size < 3) continue
                val direction = parts[1].trim().lowercase()
                val bytes = parts[2].trim().toLongOrNull() ?: 0L
                if (bytes <= 0L) continue
                when {
                    direction.startsWith("down") -> down += bytes
                    direction.startsWith("up") -> up += bytes
                }
            }
            Pair(down, up)
        } catch (_: Exception) {
            Pair(0L, 0L)
        }
    }

    private object HevTProxyBridge {
        private val serviceClass: Class<*>? by lazy {
            try {
                Class.forName("hev.htproxy.TProxyService")
            } catch (_: Throwable) {
                null
            }
        }

        fun start(configPath: String, fd: Int) {
            val cls = serviceClass ?: throw IllegalStateException("hev-socks5-tunnel.aar missing")
            val method = cls.getDeclaredMethod("TProxyStartService", String::class.java, Int::class.javaPrimitiveType)
            method.isAccessible = true
            method.invoke(null, configPath, fd)
        }

        fun stop() {
            try {
                val cls = serviceClass ?: return
                val method = cls.getDeclaredMethod("TProxyStopService")
                method.isAccessible = true
                method.invoke(null)
            } catch (_: Throwable) {
            }
        }

        fun stats(): LongArray? {
            return try {
                val cls = serviceClass ?: return null
                val method = cls.getDeclaredMethod("TProxyGetStats")
                method.isAccessible = true
                method.invoke(null) as? LongArray
            } catch (_: Throwable) {
                null
            }
        }
    }
}
