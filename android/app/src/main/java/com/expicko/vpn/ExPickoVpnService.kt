package com.expicko.vpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.wireguard.android.backend.GoBackend
import com.wireguard.android.backend.Tunnel
import com.wireguard.config.Config
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import libv2ray.CoreCallbackHandler
import libv2ray.CoreController
import libv2ray.Libv2ray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

class ExPickoVpnService : VpnService() {

    companion object {
        const val ACTION_START = "com.expicko.vpn.START"
        const val ACTION_STOP = "com.expicko.vpn.STOP"
        const val EXTRA_PAYLOAD = "payload"
        const val ACTION_VPN_STATE = "com.expicko.vpn.VPN_STATE"
        const val EXTRA_SNAPSHOT = "snapshot"
        const val ACTION_UI_SYNC = "com.expicko.vpn.UI_SYNC"
        const val EXTRA_UI_VISIBLE = "uiVisible"
        const val EXTRA_REQUEST_STATE = "requestState"
        private const val CHANNEL_ID = "expicko_vpn_channel"
        private const val NOTIFICATION_ID = 1001
    }

    private inner class ManagedWgTunnel : Tunnel {
        @Volatile
        var stoppedIntentionally: Boolean = false

        override fun getName(): String = "expicko0"

        override fun onStateChange(newState: Tunnel.State) {
            if (newState == Tunnel.State.DOWN && activeWgTunnel === this && !stoppedIntentionally && wgGoActive) {
                val tunnelRef = this
                serviceScope.launch {
                    engineMutex.withLock {
                        if (activeWgTunnel === tunnelRef && !tunnelRef.stoppedIntentionally && wgGoActive) {
                            wgGoActive = false
                            activeWgTunnel = null
                            stopAllEngines(emitDisconnected = true)
                            try {
                                stopForeground(STOP_FOREGROUND_REMOVE)
                            } catch (_: Throwable) {
                            }
                            stopSelf()
                        }
                    }
                }
            }
        }
    }

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val engineMutex = Mutex()
    private val engineLock = Any()
    private val operationSeq = AtomicLong(0L)
    private var activeJob: Job? = null
    private var statsJob: Job? = null

    private var tunPfd: ParcelFileDescriptor? = null
    private var coreController: CoreController? = null
    private var useHevTunActive = false
    private var activeHevToken: Long = 0L
    private var dnsLoop: LocalDnsTunnelLoop? = null
    private var goBackend: GoBackend? = null
    @Volatile
    private var activeWgTunnel: ManagedWgTunnel? = null
    @Volatile
    private var wgGoActive = false
    @Volatile
    private var startingGoWireGuard = false

    private var currentConfigId: String? = null
    private var uiSyncReceiver: BroadcastReceiver? = null

    override fun onCreate() {
        super.onCreate()
        VpnStateHolder.appContext = applicationContext
        createNotificationChannel()
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (intent?.action != ACTION_UI_SYNC) return
                val visible = intent.getBooleanExtra(EXTRA_UI_VISIBLE, false)
                VpnStateHolder.uiVisible = visible
                if (intent.getBooleanExtra(EXTRA_REQUEST_STATE, false)) {
                    try {
                        val reply = Intent(ACTION_VPN_STATE)
                            .setPackage(packageName)
                            .putExtra(EXTRA_SNAPSHOT, VpnStateHolder.snapshot.toJson())
                        sendBroadcast(reply)
                    } catch (_: Throwable) {
                    }
                }
            }
        }
        uiSyncReceiver = receiver
        try {
            ContextCompat.registerReceiver(
                this,
                receiver,
                IntentFilter(ACTION_UI_SYNC),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
        } catch (_: Throwable) {
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                val opId = operationSeq.incrementAndGet()
                activeJob?.cancel()
                activeJob = serviceScope.launch {
                    engineMutex.withLock {
                        stopAllEngines(emitDisconnected = true)
                    }
                    if (operationSeq.get() == opId) {
                        try {
                            stopForeground(STOP_FOREGROUND_REMOVE)
                        } catch (_: Throwable) {
                        }
                        stopSelf()
                    }
                }
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val payloadRaw = intent.getStringExtra(EXTRA_PAYLOAD) ?: return START_NOT_STICKY
                if (intent.hasExtra(EXTRA_UI_VISIBLE)) {
                    VpnStateHolder.uiVisible = intent.getBooleanExtra(EXTRA_UI_VISIBLE, false)
                }
                val opId = operationSeq.incrementAndGet()
                startForegroundCompat("ExPickoVPN", "Connecting...")
                activeJob?.cancel()
                activeJob = serviceScope.launch {
                    engineMutex.withLock {
                        if (operationSeq.get() == opId) {
                            handleStart(opId, payloadRaw)
                        }
                    }
                }
                return START_STICKY
            }
        }
        return START_NOT_STICKY
    }

    override fun onRevoke() {
        // Switching from ExPickoVpnService (Xray/DNS) to GoBackend$VpnService (official WireGuard)
        // triggers onRevoke on ExPickoVpnService when GoBackend establishes its own TUN; ignore that handoff.
        if (startingGoWireGuard || wgGoActive || activeWgTunnel != null) {
            super.onRevoke()
            return
        }
        val opId = operationSeq.incrementAndGet()
        activeJob?.cancel()
        activeJob = serviceScope.launch {
            engineMutex.withLock {
                if (!startingGoWireGuard && !wgGoActive && activeWgTunnel == null) {
                    stopAllEngines(emitDisconnected = true)
                }
            }
            if (operationSeq.get() == opId && !startingGoWireGuard && !wgGoActive) {
                try {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                } catch (_: Throwable) {
                }
                stopSelf()
            }
        }
        super.onRevoke()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        AppLaunchState.markColdLaunch()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        operationSeq.incrementAndGet()
        activeJob?.cancel()
        statsJob?.cancel()
        statsJob = null
        uiSyncReceiver?.let {
            try { unregisterReceiver(it) } catch (_: Throwable) {}
            uiSyncReceiver = null
        }

        val deadDnsLoop = dnsLoop
        dnsLoop = null
        val deadWgTunnel = activeWgTunnel
        val deadWgActive = wgGoActive
        val deadBackend = goBackend
        activeWgTunnel = null
        wgGoActive = false
        val deadHevTok = activeHevToken
        val hadHev = useHevTunActive
        activeHevToken = 0L
        useHevTunActive = false
        val deadCore = coreController
        coreController = null
        val deadTun = tunPfd
        tunPfd = null

        try { deadDnsLoop?.stop() } catch (_: Throwable) {}
        VpnStateHolder.update(VpnSnapshot(status = "disconnected", configId = null))

        val teardownExecutor = Executors.newSingleThreadExecutor { r ->
            Thread(r, "expicko-teardown").apply { isDaemon = true }
        }
        teardownExecutor.execute {
            if (deadWgActive || deadWgTunnel != null) {
                deadWgTunnel?.stoppedIntentionally = true
                try {
                    deadWgTunnel?.let { deadBackend?.setState(it, Tunnel.State.DOWN, null) }
                } catch (_: Throwable) {
                }
            }
            if (hadHev || deadHevTok != 0L) {
                if (deadHevTok != 0L) {
                    HevTProxyBridge.stop(deadHevTok)
                } else {
                    HevTProxyBridge.stop()
                }
                try { Thread.sleep(200) } catch (_: InterruptedException) {}
            }
            try { deadCore?.stopLoop() } catch (_: Throwable) {}
            try { deadTun?.close() } catch (_: Throwable) {}
        }
        teardownExecutor.shutdown()
        super.onDestroy()
    }

    private suspend fun handleStart(opId: Long, payloadRaw: String) {
        val hadTun = tunPfd != null || coreController != null || dnsLoop != null || wgGoActive
        stopAllEngines(emitDisconnected = false)
        if (hadTun) {
            delay(200)
        }
        if (operationSeq.get() != opId) return

        val payload = try {
            JSONObject(payloadRaw)
        } catch (_: Throwable) {
            VpnStateHolder.update(
                VpnSnapshot(
                    status = "disconnected",
                    error = "Invalid configuration payload",
                    errorTimestamp = System.currentTimeMillis()
                )
            )
            try { stopForeground(STOP_FOREGROUND_REMOVE) } catch (_: Throwable) {}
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
                    startXrayEngine(
                        configId = configId,
                        name = name,
                        protocol = protocol,
                        xrayJson = payload.optString("xrayJson"),
                        settings = settings,
                        isSecret = isSecret,
                        emitConnectedState = true
                    )
                }
                protocol == "WireGuard" -> {
                    val rawConf = payload.optString("rawContent")
                    val wgObj = payload.optJSONObject("wireguard")
                    val wgDnsFromJson = wgObj?.optString("dns", "").orEmpty()
                        .split(",")
                        .map { it.trim() }
                        .filter { it.isNotEmpty() }
                    val wgDnsList = WireGuardManager.extractDnsServers(rawConf, wgDnsFromJson)
                    startWireGuardWithFallback(opId, configId, name, rawConf, wgDnsList, settings, isSecret)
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
        } catch (ce: CancellationException) {
            throw ce
        } catch (t: Throwable) {
            if (operationSeq.get() != opId) return
            stopAllEngines(emitDisconnected = false)
            VpnStateHolder.update(
                VpnSnapshot(
                    status = "disconnected",
                    configId = null,
                    error = t.message ?: "Connection failed",
                    errorTimestamp = System.currentTimeMillis()
                )
            )
            try { stopForeground(STOP_FOREGROUND_REMOVE) } catch (_: Throwable) {}
            stopSelf()
        }
    }

    private suspend fun establishTunWithRetry(builder: Builder, errorMsg: String): ParcelFileDescriptor {
        builder.establish()?.let { return it }
        delay(300)
        return builder.establish() ?: throw IllegalStateException(errorMsg)
    }

    private suspend fun startXrayEngine(
        configId: String,
        name: String,
        protocol: String,
        xrayJson: String,
        settings: JSONObject,
        isSecret: Boolean,
        emitConnectedState: Boolean,
        activeDnsOverride: String? = null
    ) {
        if (xrayJson.isBlank()) throw IllegalStateException("Empty Xray configuration")

        val mtu = settings.optInt("vpnMtu", 1400).coerceIn(1280, 9000)
        val preferIpv6 = settings.optBoolean("preferIpv6", false)
        val vpnDns = sanitizeDnsIp(settings.optString("vpnDns", "9.9.9.9"), allowV6 = preferIpv6)
        val useHevTun = settings.optBoolean("useHevTun", true)
        val socksPort = settings.optInt("socksPort", 10808).coerceIn(1024, 65535)
        val hevLogLevel = settings.optString("hevTunLogLevel", "error")
        val tunIp = sanitizeTunIpv4(settings.optString("vpnInterfaceAddress", "10.10.14.x"))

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

        if (preferIpv6) {
            builder.addAddress("fd00:10:10::1", 64)
            builder.addRoute("::", 0)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            builder.setMetered(false)
        }
        builder.setUnderlyingNetworks(null)

        val pfd = establishTunWithRetry(builder, "Failed to establish VPN TUN")
        tunPfd = pfd

        if (useHevTun) {
            controller.startLoop(xrayJson, 0)
            val tproxyConf = File(filesDir, "tproxy.conf")
            buildTproxyConfig(tproxyConf, mtu, tunIp, socksPort, hevLogLevel, true, preferIpv6)
            activeHevToken = HevTProxyBridge.start(tproxyConf.absolutePath, pfd.fd)
            useHevTunActive = true
        } else {
            activeHevToken = 0L
            useHevTunActive = false
            controller.startLoop(xrayJson, pfd.fd)
        }

        if (emitConnectedState) {
            val tunnelLabel = protocol.ifBlank { "Xray" }
            val notifDetail = if (isSecret) "Connected · Protected" else "Connected · $tunnelLabel Tunnel"
            startForegroundCompat("ExPickoVPN · $name", notifDetail)
            VpnStateHolder.update(
                VpnSnapshot(
                    status = "connected",
                    configId = configId,
                    wgFallbackToDns = false,
                    activeDnsUsed = activeDnsOverride
                )
            )
            startXrayStatsLoop(configId, activeDnsOverride)
        }
    }

    private fun startXrayStatsLoop(configId: String, activeDnsOverride: String? = null) {
        statsJob?.cancel()
        statsJob = serviceScope.launch {
            var prevRx = 0L
            var prevTx = 0L
            var prevPollMs = System.currentTimeMillis()
            while (isActive) {
                if (!VpnStateHolder.uiVisible) {
                    VpnStateHolder.uiVisibleFlow.first { it }
                } else {
                    delay(2000)
                }
                if (!VpnStateHolder.uiVisible) continue
                val nowMs = System.currentTimeMillis()
                val dtSec = maxOf(1L, (nowMs - prevPollMs) / 1000L)
                prevPollMs = nowMs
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
                val rxSpeed = maxOf(0L, (totalRx - prevRx) / dtSec)
                val txSpeed = maxOf(0L, (totalTx - prevTx) / dtSec)
                prevRx = totalRx
                prevTx = totalTx

                VpnStateHolder.update(
                    VpnSnapshot(
                        status = "connected",
                        configId = configId,
                        wgFallbackToDns = false,
                        activeDnsUsed = activeDnsOverride,
                        rxBytes = totalRx,
                        txBytes = totalTx,
                        rxSpeedBps = rxSpeed,
                        txSpeedBps = txSpeed
                    )
                )
            }
        }
    }

    private fun buildTproxyConfig(
        tproxyConf: File,
        mtu: Int,
        tunIp: String,
        socksPort: Int,
        hevLogLevel: String,
        allowV4: Boolean,
        preferIpv6: Boolean
    ) {
        val addrLines = buildString {
            if (allowV4) append("              ipv4: $tunIp")
            if (preferIpv6) {
                if (isNotEmpty()) append('\n')
                append("              ipv6: 'fd00:10:10::1'")
            }
        }
        val effectiveLogLevel = if (hevLogLevel == "debug" || hevLogLevel == "info") hevLogLevel else "error"
        tproxyConf.writeText(
            """
            tunnel:
              name: tun0
              mtu: $mtu
              multi-queue: false
$addrLines
            socks5:
              port: $socksPort
              address: 127.0.0.1
              udp: 'udp'
            misc:
              task-stack-size: 49152
              tcp-buffer-size: 65536
              udp-recv-buffer-size: 524288
              udp-copy-buffer-nums: 10
              connect-timeout: 5000
              read-write-timeout: 120000
              limit-nofile: 65535
              log-level: '$effectiveLogLevel'
            """.trimIndent()
        )
    }

    private suspend fun attachHevTunToRunningXray(
        name: String,
        settings: JSONObject,
        tunMtuOverride: Int? = null,
        dnsServers: List<String> = emptyList(),
        allowV4Override: Boolean? = null,
        allowV6Override: Boolean? = null
    ) {
        val baseMtu = settings.optInt("vpnMtu", 1400).coerceIn(1280, 9000)
        val mtu = (tunMtuOverride?.let { minOf(baseMtu, it) } ?: baseMtu).coerceIn(1280, 9000)
        val allowV4 = allowV4Override ?: true
        val allowV6 = allowV6Override ?: settings.optBoolean("preferIpv6", false)
        val vpnDns = sanitizeDnsIp(settings.optString("vpnDns", "9.9.9.9"), allowV6 = allowV6)
        val socksPort = settings.optInt("socksPort", 10808).coerceIn(1024, 65535)
        val hevLogLevel = settings.optString("hevTunLogLevel", "error")
        val tunIp = sanitizeTunIpv4(settings.optString("vpnInterfaceAddress", "10.10.14.x"))

        val builder = Builder()
            .setSession(name)
            .setMtu(mtu)
            .addDisallowedApplication(packageName)

        if (allowV4) {
            builder.addAddress(tunIp, 24)
                .addRoute("0.0.0.0", 0)
        }
        if (allowV6) {
            builder.addAddress("fd00:10:10::1", 64)
                .addRoute("::", 0)
        }

        val addedDns = LinkedHashSet<String>()
        for (rawDns in dnsServers) {
            val host = NetworkProbe.parseHostPort(rawDns, "", 53).first
                .trim()
                .substringBefore("/")
                .removePrefix("[")
                .removeSuffix("]")
            if (host.isEmpty()) continue
            val isV4 = isValidIpv4Literal(host)
            val isV6 = !isV4 && isValidIpv6Literal(host)
            if ((isV6 && allowV6) || (isV4 && allowV4)) {
                if (addedDns.add(host)) {
                    try { builder.addDnsServer(host) } catch (_: Throwable) {}
                }
            }
        }
        if (addedDns.isEmpty()) {
            val fallback = if (allowV6 && !allowV4) "2620:fe::fe" else vpnDns
            builder.addDnsServer(fallback)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            builder.setMetered(false)
        }
        builder.setUnderlyingNetworks(null)

        val pfd = establishTunWithRetry(builder, "Failed to establish VPN TUN")
        tunPfd = pfd

        val tproxyConf = File(filesDir, "tproxy.conf")
        buildTproxyConfig(tproxyConf, mtu, tunIp, socksPort, hevLogLevel, allowV4, allowV6)
        activeHevToken = HevTProxyBridge.start(tproxyConf.absolutePath, pfd.fd)
        useHevTunActive = true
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

    private fun sanitizeTunIpv4(raw: String?): String {
        val candidate = raw.orEmpty().replace("x", "1").substringBefore("/").trim()
        if (!isValidIpv4Literal(candidate)) return "10.10.14.1"
        if (candidate.endsWith(".0") || candidate.endsWith(".255") || candidate == "0.0.0.0") {
            return "10.10.14.1"
        }
        return candidate
    }

    private fun sanitizeDnsIp(raw: String?, allowV6: Boolean, fallbackV4: String = "9.9.9.9"): String {
        val parsed = NetworkProbe.parseHostPort(raw.orEmpty(), "", 53).first
            .trim()
            .substringBefore("/")
            .removePrefix("[")
            .removeSuffix("]")
        if (parsed.isEmpty()) return fallbackV4
        if (isValidIpv4Literal(parsed)) return parsed
        if (allowV6 && isValidIpv6Literal(parsed)) return parsed
        return fallbackV4
    }

    private fun getOrCreateGoBackend(): GoBackend {
        goBackend?.let { return it }
        return synchronized(engineLock) {
            goBackend ?: GoBackend(applicationContext).also { goBackend = it }
        }
    }

    private suspend fun startWireGuardWithFallback(
        opId: Long,
        configId: String,
        name: String,
        rawConf: String,
        wgDnsList: List<String>,
        settings: JSONObject,
        isSecret: Boolean
    ) {
        val parsed = WireGuardManager.parseConf(rawConf)
        val hasV4Addr = parsed.addresses.any { !it.contains(':') }
        val hasV6Addr = parsed.addresses.any { it.contains(':') }
        val cleanDnsList = wgDnsList.map { it.trim() }.filter { it.isNotEmpty() }.ifEmpty {
            if (hasV6Addr && !hasV4Addr) listOf("2620:fe::fe") else listOf("9.9.9.9")
        }
        val primaryWgDns = cleanDnsList.first()
        val exposedDnsLabel: String? = if (isSecret) "Protected" else null
        val hasPeers = WireGuardManager.hasValidPeer(rawConf)
        val preferIpv6 = settings.optBoolean("preferIpv6", false)

        // Official native wireguard-go backend (zero SOCKS5, zero Hev/lwIP, zero Xray gVisor):
        // Gives official-WireGuard-app latency, throughput, and minimal CPU/heat.
        if (hasPeers && parsed.reserved == null) {
            var officialTunnelLive = false
            var startedTunnel: ManagedWgTunnel? = null
            val backend = getOrCreateGoBackend()
            try {
                val officialText = WireGuardManager.buildOfficialConfigText(
                    rawConf = rawConf,
                    preferIpv6 = preferIpv6,
                    fallbackDns = cleanDnsList
                )
                val wgConfig = Config.parse(ByteArrayInputStream(officialText.toByteArray(Charsets.UTF_8)))
                val tunnel = ManagedWgTunnel()
                activeWgTunnel = tunnel
                startingGoWireGuard = true
                try {
                    backend.setState(tunnel, Tunnel.State.UP, wgConfig)
                    wgGoActive = true
                    startedTunnel = tunnel
                } finally {
                    startingGoWireGuard = false
                }

                officialTunnelLive = probeActiveGoWireGuard(
                    opId = opId,
                    backend = backend,
                    tunnel = tunnel,
                    wgDnsList = cleanDnsList,
                    allowV4 = hasV4Addr,
                    allowV6 = hasV6Addr
                )
            } catch (ce: CancellationException) {
                throw ce
            } catch (_: Throwable) {
                officialTunnelLive = false
            }

            if (operationSeq.get() != opId) {
                stopGoWireGuardOnly()
                return
            }

            if (officialTunnelLive && startedTunnel != null) {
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
                startGoWgStatsLoop(configId, exposedDnsLabel, backend, startedTunnel)
                return
            }

            // Dead/filtered WireGuard peer -> bring down GoBackend cleanly before switching to DNS-only TUN
            stopGoWireGuardOnly()
            delay(150)
            if (operationSeq.get() != opId) return
        } else if (hasPeers) {
            // Cloudflare WARP configs with custom Reserved obfuscation bytes use Xray's WireGuard outbound
            val wgSettings = JSONObject(settings.toString()).apply {
                put("useHevTun", true)
                put("vpnDns", NetworkProbe.parseHostPort(primaryWgDns, if (hasV6Addr && !hasV4Addr) "2620:fe::fe" else "9.9.9.9", 53).first)
            }
            val socksPort = wgSettings.optInt("socksPort", 10808)
            var tunnelEstablished = false

            try {
                val wgXrayJson = WireGuardManager.buildXrayJson(rawConf, wgSettings)
                NetworkProbe.ensureXrayInit(this)
                val controller = Libv2ray.newCoreController(object : CoreCallbackHandler {
                    override fun startup(): Long = 0L
                    override fun shutdown(): Long = 0L
                    override fun onEmitStatus(l: Long, s: String?): Long = 0L
                })
                coreController = controller
                useHevTunActive = false
                controller.startLoop(wgXrayJson, 0)
                tunnelEstablished = probeSocks5WireGuard(opId, socksPort)
            } catch (ce: CancellationException) {
                throw ce
            } catch (_: Throwable) {
                tunnelEstablished = false
            }

            if (operationSeq.get() != opId) return

            if (tunnelEstablished) {
                val wgMtu = WireGuardManager.parseConf(rawConf).mtu.coerceIn(1280, 1420)
                attachHevTunToRunningXray(
                    name = name,
                    settings = wgSettings,
                    tunMtuOverride = wgMtu,
                    dnsServers = cleanDnsList,
                    allowV4Override = hasV4Addr,
                    allowV6Override = hasV6Addr
                )
                if (operationSeq.get() != opId) return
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
                startXrayStatsLoop(configId, exposedDnsLabel)
                return
            }

            stopXrayAndDnsOnly()
            delay(100)
            if (operationSeq.get() != opId) return
        }

        val fallbackServers = cleanDnsList.map {
            NetworkProbe.parseHostPort(it, if (hasV6Addr && !hasV4Addr) "2620:fe::fe" else "9.9.9.9", 53)
        }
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

    private suspend fun probeActiveGoWireGuard(
        opId: Long,
        backend: GoBackend,
        tunnel: Tunnel,
        wgDnsList: List<String>,
        allowV4: Boolean,
        allowV6: Boolean
    ): Boolean {
        val probeTargets = LinkedHashSet<String>()
        for (raw in wgDnsList) {
            val host = NetworkProbe.parseHostPort(raw, "", 53).first.trim()
            if (host.isEmpty()) continue
            val isV6 = host.contains(':')
            if ((allowV4 && !isV6) || (allowV6 && isV6)) {
                probeTargets.add(host)
            }
        }
        if (allowV4) {
            probeTargets.add("1.1.1.1")
            probeTargets.add("8.8.8.8")
        }
        if (allowV6) {
            probeTargets.add("2606:4700:4700::1111")
        }

        delay(300)
        for (attempt in 0 until 2) {
            if (operationSeq.get() != opId) return false
            var udpOk = false
            for (targetIp in probeTargets) {
                if (operationSeq.get() != opId) return false
                if (probeDirectUdpDns(targetIp, 950)) {
                    udpOk = true
                    break
                }
            }
            val stats = try {
                backend.getStatistics(tunnel)
            } catch (_: Throwable) {
                null
            }
            if (udpOk && (stats?.totalRx() ?: 0L) > 0L) {
                return true
            }
            if (operationSeq.get() != opId) return false
            val httpHost = if (allowV4) "1.1.1.1" else "2606:4700:4700::1111"
            val httpOk = probeDirectHttpHead(httpHost, 1000)
            val statsAfterHttp = try {
                backend.getStatistics(tunnel)
            } catch (_: Throwable) {
                null
            }
            if (httpOk && (statsAfterHttp?.totalRx() ?: 0L) > 0L) {
                return true
            }
            if (attempt == 0) delay(220)
        }
        return false
    }

    private fun probeDirectUdpDns(ip: String, timeoutMs: Int): Boolean {
        return try {
            val query = byteArrayOf(
                0x2b, 0x3c, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                0x07, 0x65, 0x78, 0x61, 0x6d, 0x70, 0x6c, 0x65, 0x03, 0x63, 0x6f, 0x6d,
                0x00, 0x00, 0x01, 0x00, 0x01
            )
            DatagramSocket().use { sock ->
                sock.soTimeout = timeoutMs
                sock.send(DatagramPacket(query, query.size, InetAddress.getByName(ip), 53))
                val resp = ByteArray(512)
                val pkt = DatagramPacket(resp, resp.size)
                sock.receive(pkt)
                pkt.length >= 12
            }
        } catch (_: Throwable) {
            false
        }
    }

    private fun probeDirectHttpHead(ip: String, timeoutMs: Int): Boolean {
        return try {
            Socket().use { s ->
                s.soTimeout = timeoutMs
                s.connect(InetSocketAddress(ip, 80), timeoutMs)
                val out = s.getOutputStream()
                val inp = s.getInputStream()
                val hostHeader = if (ip.contains(':')) "[$ip]" else ip
                out.write("HEAD / HTTP/1.1\r\nHost: $hostHeader\r\nConnection: close\r\n\r\n".toByteArray())
                out.flush()
                val buf = ByteArray(12)
                val n = inp.read(buf)
                n >= 4 &&
                    buf[0] == 'H'.code.toByte() &&
                    buf[1] == 'T'.code.toByte() &&
                    buf[2] == 'T'.code.toByte() &&
                    buf[3] == 'P'.code.toByte()
            }
        } catch (_: Throwable) {
            false
        }
    }

    private fun startGoWgStatsLoop(
        configId: String,
        activeDnsLabel: String?,
        backend: GoBackend,
        tunnel: Tunnel
    ) {
        statsJob?.cancel()
        statsJob = serviceScope.launch {
            var prevRx = 0L
            var prevTx = 0L
            var prevPollMs = System.currentTimeMillis()
            while (isActive) {
                if (!VpnStateHolder.uiVisible) {
                    VpnStateHolder.uiVisibleFlow.first { it }
                } else {
                    delay(2000)
                }
                if (!VpnStateHolder.uiVisible || !wgGoActive) continue
                val nowMs = System.currentTimeMillis()
                val dtSec = maxOf(1L, (nowMs - prevPollMs) / 1000L)
                prevPollMs = nowMs
                val st = try {
                    backend.getStatistics(tunnel)
                } catch (_: Throwable) {
                    null
                }
                val totalRx = st?.totalRx() ?: prevRx
                val totalTx = st?.totalTx() ?: prevTx
                val rxSpeed = maxOf(0L, (totalRx - prevRx) / dtSec)
                val txSpeed = maxOf(0L, (totalTx - prevTx) / dtSec)
                prevRx = totalRx
                prevTx = totalTx

                VpnStateHolder.update(
                    VpnSnapshot(
                        status = "connected",
                        configId = configId,
                        wgFallbackToDns = false,
                        activeDnsUsed = activeDnsLabel,
                        rxBytes = totalRx,
                        txBytes = totalTx,
                        rxSpeedBps = rxSpeed,
                        txSpeedBps = txSpeed
                    )
                )
            }
        }
    }

    /**
     * Tests real two-way connectivity through Xray's local SOCKS5 proxy without spawning extra Go runtimes.
     * Note: Xray's SOCKS5 inbound sends REP=0x00 before the WireGuard peer handshake finishes, so we MUST
     * send real application payloads (HTTP HEAD + DNS-over-TCP) and verify remote server replies.
     */
    private suspend fun probeSocks5WireGuard(opId: Long, socksPort: Int): Boolean {
        delay(200)
        for (attempt in 0 until 2) {
            if (operationSeq.get() != opId) return false
            if (probeSocks5HttpHead(socksPort)) return true
            if (operationSeq.get() != opId) return false
            if (probeSocks5DnsOverTcp(socksPort)) return true
            if (attempt == 0) delay(120)
        }
        return false
    }

    private fun openSocks5TcpTunnel(
        socksPort: Int,
        ipBytes: ByteArray,
        targetPort: Int,
        timeoutMs: Int
    ): Socket? {
        var sock: Socket? = null
        return try {
            sock = Socket()
            sock.soTimeout = timeoutMs
            sock.connect(InetSocketAddress("127.0.0.1", socksPort), 1000)
            val out = sock.getOutputStream()
            val inp = sock.getInputStream()

            // SOCKS5 no-auth greeting
            out.write(byteArrayOf(0x05, 0x01, 0x00))
            out.flush()
            val authResp = ByteArray(2)
            if (readExact(inp, authResp, 2) < 2 || authResp[1].toInt() != 0x00) {
                sock.close()
                return null
            }

            // SOCKS5 CONNECT IPv4 target
            val req = byteArrayOf(
                0x05, 0x01, 0x00, 0x01,
                ipBytes[0], ipBytes[1], ipBytes[2], ipBytes[3],
                ((targetPort ushr 8) and 0xFF).toByte(),
                (targetPort and 0xFF).toByte()
            )
            out.write(req)
            out.flush()

            val connHead = ByteArray(4)
            if (readExact(inp, connHead, 4) < 4 || connHead[1].toInt() != 0x00) {
                sock.close()
                return null
            }
            val addrLen = when (connHead[3].toInt() and 0xFF) {
                0x01 -> 6 // IPv4 (4) + port (2)
                0x04 -> 18 // IPv6 (16) + port (2)
                0x03 -> {
                    val domLen = inp.read()
                    if (domLen < 0) {
                        sock.close()
                        return null
                    }
                    domLen + 2
                }
                else -> 6
            }
            if (addrLen > 0) {
                val rest = ByteArray(addrLen)
                if (readExact(inp, rest, addrLen) < addrLen) {
                    sock.close()
                    return null
                }
            }
            sock
        } catch (_: Throwable) {
            try { sock?.close() } catch (_: Throwable) {}
            null
        }
    }

    private fun probeSocks5HttpHead(socksPort: Int): Boolean {
        val sock = openSocks5TcpTunnel(socksPort, byteArrayOf(1, 1, 1, 1), 80, 1150) ?: return false
        return try {
            sock.use { s ->
                val out = s.getOutputStream()
                val inp = s.getInputStream()
                out.write("HEAD / HTTP/1.1\r\nHost: 1.1.1.1\r\nConnection: close\r\n\r\n".toByteArray())
                out.flush()
                val buf = ByteArray(12)
                val n = inp.read(buf)
                n >= 4 &&
                    buf[0] == 'H'.code.toByte() &&
                    buf[1] == 'T'.code.toByte() &&
                    buf[2] == 'T'.code.toByte() &&
                    buf[3] == 'P'.code.toByte()
            }
        } catch (_: Throwable) {
            false
        }
    }

    private fun probeSocks5DnsOverTcp(socksPort: Int): Boolean {
        val sock = openSocks5TcpTunnel(socksPort, byteArrayOf(8, 8, 8, 8), 53, 1150) ?: return false
        return try {
            sock.use { s ->
                val out = s.getOutputStream()
                val inp = s.getInputStream()
                val tcpDnsQuery = byteArrayOf(
                    0x00, 0x1D, // length = 29 bytes
                    0x1A, 0x2B, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                    0x07, 0x65, 0x78, 0x61, 0x6d, 0x70, 0x6c, 0x65, 0x03, 0x63, 0x6f, 0x6d,
                    0x00, 0x00, 0x01, 0x00, 0x01
                )
                out.write(tcpDnsQuery)
                out.flush()
                val lenHdr = ByteArray(2)
                if (readExact(inp, lenHdr, 2) < 2) return false
                val msgLen = ((lenHdr[0].toInt() and 0xFF) shl 8) or (lenHdr[1].toInt() and 0xFF)
                if (msgLen < 12 || msgLen > 4096) return false
                val respHeader = ByteArray(12)
                readExact(inp, respHeader, 12) == 12
            }
        } catch (_: Throwable) {
            false
        }
    }

    private fun readExact(inp: java.io.InputStream, buf: ByteArray, count: Int): Int {
        var total = 0
        while (total < count) {
            val n = inp.read(buf, total, count - total)
            if (n <= 0) break
            total += n
        }
        return total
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
        // Verify reachability and rank endpoints BEFORE opening Android TUN so dead IPv6/secondary servers never stall queries
        val activeServers: List<Pair<String, Int>>
        if (mode == "DOH") {
            if (!NetworkProbe.probeDohReachable(dohUrl)) {
                throw IllegalStateException("DoH server unreachable")
            }
            activeServers = emptyList()
        } else {
            val ranked = NetworkProbe.probeHealthyDnsRanked(dnsServers)
            if (ranked.isEmpty()) {
                throw IllegalStateException("DNS server unreachable")
            }
            activeServers = ranked
        }

        val hasIpv4Dns = if (mode == "DOH") true else activeServers.any { !it.first.contains(':') }
        val hasIpv6Dns = if (mode == "DOH") false else activeServers.any { it.first.contains(':') }
        val builder = Builder()
            .setSession(name)
            .setMtu(1500)
            .addDisallowedApplication(packageName)

        if (hasIpv4Dns) {
            builder
                .addAddress("10.10.14.1", 32)
                .addRoute("10.10.14.2", 32)
                .addDnsServer("10.10.14.2")
        }

        if (hasIpv6Dns) {
            builder
                .addAddress("fd00:10:10::1", 128)
                .addRoute("fd00:10:10::2", 128)
                .addDnsServer("fd00:10:10::2")
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            builder.setMetered(false)
        }
        builder.setUnderlyingNetworks(null)

        val pfd = establishTunWithRetry(builder, "Failed to establish DNS TUN")
        tunPfd = pfd

        val loop = LocalDnsTunnelLoop(
            vpnService = this,
            tunPfd = pfd,
            mode = mode,
            dohUrl = dohUrl,
            dnsServers = activeServers
        )
        dnsLoop = loop

        // Start reading & answering TUN DNS packets IMMEDIATELY (0ms gap after establish)
        loop.start()

        val activeDnsLabel: String? = if (isSecret) "Protected" else null

        startForegroundCompat(
            "ExPickoVPN · $name",
            when {
                isSecret -> "Connected · Protected"
                wgFallback -> "Connected · DNS Fallback"
                mode == "DOH" -> "Connected · DoH Tunnel"
                else -> "Connected · DNS Tunnel"
            }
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
            var prevPollMs = System.currentTimeMillis()
            while (isActive) {
                if (!VpnStateHolder.uiVisible) {
                    VpnStateHolder.uiVisibleFlow.first { it }
                } else {
                    delay(2000)
                }
                if (!VpnStateHolder.uiVisible) continue
                val nowMs = System.currentTimeMillis()
                val dtSec = maxOf(1L, (nowMs - prevPollMs) / 1000L)
                prevPollMs = nowMs
                val rx = loop.rxBytes.get()
                val tx = loop.txBytes.get()
                val rxSpeed = maxOf(0L, (rx - prevRx) / dtSec)
                val txSpeed = maxOf(0L, (tx - prevTx) / dtSec)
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

    private fun stopGoWireGuardOnly() {
        val tunnel = activeWgTunnel
        if (!wgGoActive && tunnel == null) return
        tunnel?.stoppedIntentionally = true
        try {
            tunnel?.let { t ->
                goBackend?.setState(t, Tunnel.State.DOWN, null)
            }
        } catch (_: Throwable) {
        } finally {
            if (activeWgTunnel === tunnel) {
                wgGoActive = false
                activeWgTunnel = null
            }
        }
    }

    private fun stopXrayAndDnsOnly() {
        synchronized(engineLock) {
            statsJob?.cancel()
            statsJob = null

            stopGoWireGuardOnly()

            try { dnsLoop?.stop() } catch (_: Throwable) {}
            dnsLoop = null

            val hevTok = activeHevToken
            val hadHev = useHevTunActive
            if (hadHev || hevTok != 0L) {
                if (hevTok != 0L) {
                    HevTProxyBridge.stop(hevTok)
                } else {
                    HevTProxyBridge.stop()
                }
                activeHevToken = 0L
                useHevTunActive = false
                try {
                    Thread.sleep(200)
                } catch (_: InterruptedException) {
                }
            }

            try { coreController?.stopLoop() } catch (_: Throwable) {}
            coreController = null

            try { tunPfd?.close() } catch (_: Throwable) {}
            tunPfd = null
        }
    }

    private fun stopAllEngines(emitDisconnected: Boolean = true) {
        synchronized(engineLock) {
            stopXrayAndDnsOnly()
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
            .setSmallIcon(R.drawable.ic_stat_vpn)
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
        } catch (_: Throwable) {
            Pair(0L, 0L)
        }
    }

    private object HevTProxyBridge {
        private val lock = Any()
        private val generation = AtomicLong(0L)
        @Volatile
        private var activeToken: Long = 0L

        private val serviceClass: Class<*>? by lazy {
            try {
                Class.forName("hev.htproxy.TProxyService")
            } catch (_: Throwable) {
                null
            }
        }

        fun start(configPath: String, fd: Int): Long {
            synchronized(lock) {
                val cls = serviceClass ?: throw IllegalStateException("hev-socks5-tunnel.aar missing")
                if (activeToken != 0L) {
                    stopLocked()
                    try { Thread.sleep(200) } catch (_: InterruptedException) {}
                }
                val method = cls.getDeclaredMethod("TProxyStartService", String::class.java, Int::class.javaPrimitiveType)
                method.isAccessible = true
                method.invoke(null, configPath, fd)
                val token = generation.incrementAndGet()
                activeToken = token
                return token
            }
        }

        fun stop(expectedToken: Long? = null) {
            synchronized(lock) {
                if (activeToken == 0L) return
                if (expectedToken != null && activeToken != expectedToken) return
                stopLocked()
            }
        }

        private fun stopLocked() {
            try {
                val cls = serviceClass ?: return
                val method = cls.getDeclaredMethod("TProxyStopService")
                method.isAccessible = true
                method.invoke(null)
            } catch (_: Throwable) {
            } finally {
                activeToken = 0L
            }
        }

        fun stats(): LongArray? {
            if (activeToken == 0L) return null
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
