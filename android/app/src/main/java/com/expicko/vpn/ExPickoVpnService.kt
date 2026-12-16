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
import org.json.JSONObject
import java.io.File
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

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

    private var tunPfd: ParcelFileDescriptor? = null
    private var coreController: CoreController? = null
    private var useHevTunActive = false
    private var wgManager: WireGuardManager? = null
    private var dnsLoop: LocalDnsTunnelLoop? = null

    @Volatile
    private var wireGuardManagedActive = false

    @Volatile
    private var wireGuardTransitionAt = 0L

    private var currentConfigId: String? = null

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
        // When switching TO WireGuard, GoBackend$VpnService takes the system VPN slot
        // and triggers onRevoke() on ExPickoVpnService. Ignore that self-takeover!
        if (wireGuardManagedActive || (wgManager != null && System.currentTimeMillis() - wireGuardTransitionAt < 15_000L)) {
            stopXrayAndDnsOnly()
            return
        }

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
        stopAllEngines(emitDisconnected = false)
        super.onDestroy()
    }

    private suspend fun handleStart(payloadRaw: String) {
        val hadWireGuard = wireGuardManagedActive || wgManager != null
        val hadTun = tunPfd != null || coreController != null || dnsLoop != null

        stopAllEngines(emitDisconnected = false)
        if (hadWireGuard) {
            delay(400)
        } else if (hadTun) {
            delay(180)
        }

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
        val isSecret = payload.optBoolean("secret", false)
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
                    startXrayEngine(configId, name, protocol, payload.optString("xrayJson"), settings, isSecret)
                }
                protocol == "WireGuard" -> {
                    val rawConf = payload.optString("rawContent")
                    val wgObj = payload.optJSONObject("wireguard")
                    val wgDnsRaw = wgObj?.optString("dns", "9.9.9.9").orEmpty()
                    val wgDnsList = wgDnsRaw.split(",")
                        .map { it.trim() }
                        .filter { it.isNotEmpty() }
                        .ifEmpty { listOf("9.9.9.9") }
                    startWireGuardWithFallback(configId, name, rawConf, wgDnsList, isSecret)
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
                    startDnsOrDohTunnel(configId, name, "DNS", null, endpoints, wgFallback = false, isSecret = isSecret)
                }
                protocol == "DoH" -> {
                    val dohUrl = payload.optString("dohUrl", payload.optString("rawContent"))
                    startDnsOrDohTunnel(configId, name, "DOH", dohUrl, emptyList(), wgFallback = false, isSecret = isSecret)
                }
                else -> {
                    throw IllegalArgumentException("Unsupported protocol: $protocol")
                }
            }
        } catch (t: Throwable) {
            stopAllEngines(emitDisconnected = false)
            VpnStateHolder.update(
                VpnSnapshot(
                    status = "disconnected",
                    configId = null,
                    error = t.message ?: "Connection failed",
                    errorTimestamp = System.currentTimeMillis()
                )
            )
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    private suspend fun establishTunWithRetry(builder: Builder, errorMsg: String): ParcelFileDescriptor {
        builder.establish()?.let { return it }
        delay(350)
        return builder.establish() ?: throw IllegalStateException(errorMsg)
    }

    private suspend fun startXrayEngine(
        configId: String,
        name: String,
        protocol: String,
        xrayJson: String,
        settings: JSONObject,
        isSecret: Boolean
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

        val pfd = establishTunWithRetry(builder, "Failed to establish VPN TUN")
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
        val notifDetail = if (isSecret) "Connected · Protected" else "Connected · $tunnelLabel Tunnel"
        startForegroundCompat("ExPickoVPN · $name", notifDetail)
        VpnStateHolder.update(
            VpnSnapshot(
                status = "connected",
                configId = configId,
                wgFallbackToDns = false,
                activeDnsUsed = null
            )
        )
        startXrayStatsLoop(configId)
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
        wgDnsList: List<String>,
        isSecret: Boolean
    ) {
        val primaryWgDns = wgDnsList.firstOrNull() ?: "9.9.9.9"
        val exposedDnsLabel = if (isSecret) "Protected" else primaryWgDns
        val hasPeers = WireGuardManager.hasValidPeer(rawConf)

        if (hasPeers) {
            val manager = WireGuardManager(this) {
                if (wireGuardManagedActive) {
                    serviceScope.launch {
                        engineMutex.withLock {
                            stopAllEngines(emitDisconnected = true)
                        }
                        stopForeground(STOP_FOREGROUND_REMOVE)
                        stopSelf()
                    }
                }
            }
            wgManager = manager
            wireGuardTransitionAt = System.currentTimeMillis()
            wireGuardManagedActive = true

            var wgStarted = false
            try {
                manager.start(rawConf)
                wgStarted = true
            } catch (_: Throwable) {
                wgStarted = false
            }

            if (wgStarted) {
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
                    startForegroundCompat(
                        "ExPickoVPN · $name",
                        if (isSecret) "Connected · Protected" else "WireGuard Connected"
                    )
                    VpnStateHolder.update(
                        VpnSnapshot(
                            status = "connected",
                            configId = configId,
                            wgFallbackToDns = false,
                            activeDnsUsed = exposedDnsLabel
                        )
                    )
                    statsJob?.cancel()
                    statsJob = serviceScope.launch {
                        var prevRx = 0L
                        var prevTx = 0L
                        while (isActive && wireGuardManagedActive) {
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
                                    activeDnsUsed = exposedDnsLabel,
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
            }

            // Tear down GoBackend cleanly before starting DNS fallback TUN
            wireGuardManagedActive = false
            manager.stop()
            wgManager = null
            delay(380)
        }

        val fallbackServers = wgDnsList.map { NetworkProbe.parseHostPort(it, "9.9.9.9", 53) }
        startDnsOrDohTunnel(
            configId = configId,
            name = name,
            mode = "DNS",
            dohUrl = null,
            dnsServers = fallbackServers,
            wgFallback = true,
            isSecret = isSecret
        )
    }

    private suspend fun startDnsOrDohTunnel(
        configId: String,
        name: String,
        mode: String,
        dohUrl: String?,
        dnsServers: List<Pair<String, Int>>,
        wgFallback: Boolean,
        isSecret: Boolean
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

        val pfd = establishTunWithRetry(builder, "Failed to establish DNS TUN")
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

        val activeDnsLabel = if (isSecret) {
            "Protected"
        } else if (mode == "DOH") {
            dohUrl ?: "DoH"
        } else {
            dnsServers.firstOrNull()?.let { "${it.first}:${it.second}" } ?: "9.9.9.9"
        }

        startForegroundCompat(
            "ExPickoVPN · $name",
            if (isSecret) "Connected · Protected" else "Connected · $activeDnsLabel"
        )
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

    private fun stopXrayAndDnsOnly() {
        synchronized(engineLock) {
            try { dnsLoop?.stop() } catch (_: Throwable) {}
            dnsLoop = null

            val hadHev = useHevTunActive
            if (hadHev) {
                HevTProxyBridge.stop()
                useHevTunActive = false
            }

            try { coreController?.stopLoop() } catch (_: Throwable) {}
            coreController = null

            try { tunPfd?.close() } catch (_: Throwable) {}
            tunPfd = null
        }
    }

    private fun stopAllEngines(emitDisconnected: Boolean = true) {
        synchronized(engineLock) {
            statsJob?.cancel()
            statsJob = null

            wireGuardManagedActive = false

            try {
                dnsLoop?.stop()
            } catch (_: Throwable) {
            }
            dnsLoop = null

            try {
                wgManager?.stop()
            } catch (_: Throwable) {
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
            } catch (_: Throwable) {
            }
            coreController = null

            try {
                tunPfd?.close()
            } catch (_: Throwable) {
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

        val smallIconRes = resources.getIdentifier("ic_stat_vpn", "drawable", packageName)
            .takeIf { it != 0 } ?: R.mipmap.ic_launcher

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(smallIconRes)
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
