package com.expicko.vpn

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.Dns
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.StandardProtocolFamily
import java.net.UnknownHostException
import java.nio.ByteBuffer
import java.nio.channels.DatagramChannel
import java.nio.channels.SelectionKey
import java.nio.channels.Selector
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Ultra-low-latency, zero-idle-CPU IPv4 + IPv6 DNS & DoH forwarder over Android VpnService TUN.
 * Features:
 * 1) In-memory TTL DNS cache (<0.05ms synchronous reply right inside TUN reader)
 * 2) Single non-blocking NIO Selector + protected DatagramChannel loop in UDP DNS mode
 *    (zero per-query socket allocations, zero per-query Binder protect() IPCs, zero worker threads on healthy UDP)
 * 3) Dynamic fastest-server tracking + 55ms zero-thread hedge across secondary DNS servers
 * 4) Instant TCP RST|ACK reply to all TCP SYNs on the DNS TUN (eliminates 15s Android Private DNS port 853 stalls)
 * 5) Lazy HTTP/2 DoH client ONLY initialized when mode == "DOH"
 */
class LocalDnsTunnelLoop(
    private val vpnService: VpnService,
    private val tunPfd: ParcelFileDescriptor,
    private val mode: String, // "DOH" or "DNS"
    private val dohUrl: String?,
    private val dnsServers: List<Pair<String, Int>>
) {
    private data class ResolvedDnsServer(
        val index: Int,
        val host: String,
        val port: Int,
        val addr: InetAddress?,
        val sockAddr: InetSocketAddress?,
        val isIpv6: Boolean
    )

    private data class CacheEntry(
        val wireResponse: ByteArray,
        val expiresAtMs: Long
    )

    private data class WaiterPacket(
        val reqHeader: ByteArray,
        val reqIhl: Int,
        val isIpv6: Boolean,
        val origId0: Byte,
        val origId1: Byte
    )

    private class PendingDnsEntry(
        val upstreamTxId: Int,
        val cacheKey: String?,
        val upstreamQuery: ByteArray,
        val primaryServerIdx: Int,
        val createdNs: Long,
        val waiters: ConcurrentLinkedQueue<WaiterPacket> = ConcurrentLinkedQueue(),
        val deliveredResp: AtomicReference<ByteArray?> = AtomicReference(null),
        val hedged: AtomicBoolean = AtomicBoolean(false),
        val tcpDispatched: AtomicBoolean = AtomicBoolean(false),
        val serverIndexBySockAddr: ConcurrentHashMap<InetSocketAddress, Int> = ConcurrentHashMap(),
        @Volatile var fallbackErrorResp: ByteArray? = null
    )

    private val running = AtomicBoolean(false)
    private val dnsCache = ConcurrentHashMap<String, CacheEntry>()

    // NIO state (used in UDP "DNS" mode)
    private val pendingByTxId = ConcurrentHashMap<Int, PendingDnsEntry>()
    private val inFlightByKey = ConcurrentHashMap<String, PendingDnsEntry>()
    private val upstreamTxIdSeq = AtomicInteger(0x1000)
    private val adaptiveBestServerIdx = AtomicInteger(0)
    private val consecutivePrimarySlow = AtomicInteger(0)
    private val channelLock = Any()
    private val needsChannelRebind = AtomicBoolean(false)
    @Volatile
    private var nioSelector: Selector? = null
    @Volatile
    private var v4Channel: DatagramChannel? = null
    @Volatile
    private var v6Channel: DatagramChannel? = null
    private var tunReaderThread: Thread? = null
    private var nioSelectorThread: Thread? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    @Volatile
    private var lastBoundNetworkHandle: Long? = null

    // Lazy fallback / DoH executors (zero memory/thread allocation when UDP DNS works normally)
    private val fallbackExecutor by lazy {
        ThreadPoolExecutor(
            0,
            16,
            15L,
            TimeUnit.SECONDS,
            SynchronousQueue(),
            ThreadFactory { r ->
                Thread(r, "expicko-dns-fb").apply { isDaemon = true }
            },
            ThreadPoolExecutor.CallerRunsPolicy()
        )
    }

    // DoH-only state (completely unallocated in UDP DNS mode)
    private val dohScope by lazy { CoroutineScope(SupervisorJob() + Dispatchers.IO) }
    private val dohInFlight by lazy { ConcurrentHashMap<String, CompletableFuture<ByteArray?>>() }
    private var dohReadJob: Job? = null

    val rxBytes = AtomicLong(0L)
    val txBytes = AtomicLong(0L)

    private val resolvedServers: List<ResolvedDnsServer> = dnsServers.mapIndexed { idx, (h, p) ->
        val addr = try {
            InetAddress.getByName(h)
        } catch (_: Throwable) {
            null
        }
        val sockAddr = addr?.let { InetSocketAddress(it, p) }
        ResolvedDnsServer(
            index = idx,
            host = h,
            port = p,
            addr = addr,
            sockAddr = sockAddr,
            isIpv6 = addr is Inet6Address
        )
    }

    private val protectedSocketFactory = object : javax.net.SocketFactory() {
        override fun createSocket(): Socket = Socket().also { vpnService.protect(it) }

        override fun createSocket(host: String?, port: Int): Socket =
            Socket().apply {
                vpnService.protect(this)
                if (!host.isNullOrBlank()) connect(InetSocketAddress(host, port), 5000)
            }

        override fun createSocket(host: String?, port: Int, localHost: InetAddress?, localPort: Int): Socket =
            Socket().apply {
                vpnService.protect(this)
                if (localHost != null) bind(InetSocketAddress(localHost, localPort))
                if (!host.isNullOrBlank()) connect(InetSocketAddress(host, port), 5000)
            }

        override fun createSocket(host: InetAddress?, port: Int): Socket =
            Socket().apply {
                vpnService.protect(this)
                if (host != null) connect(InetSocketAddress(host, port), 5000)
            }

        override fun createSocket(address: InetAddress?, port: Int, localAddress: InetAddress?, localPort: Int): Socket =
            Socket().apply {
                vpnService.protect(this)
                if (localAddress != null) bind(InetSocketAddress(localAddress, localPort))
                if (address != null) connect(InetSocketAddress(address, port), 5000)
            }
    }

    private val bootstrapDns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            try {
                val resolved = Dns.SYSTEM.lookup(hostname)
                if (resolved.isNotEmpty()) return resolved
            } catch (_: Exception) {
            }
            val fallbackIps = resolveViaBootstrapUdp(hostname)
            if (fallbackIps.isNotEmpty()) return fallbackIps
            throw UnknownHostException("Unable to resolve $hostname")
        }
    }

    private val dohClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .socketFactory(protectedSocketFactory)
            .dns(bootstrapDns)
            .dispatcher(Dispatcher().apply {
                maxRequests = 24
                maxRequestsPerHost = 12
            })
            .connectionPool(ConnectionPool(4, 30, TimeUnit.SECONDS))
            .connectTimeout(4, TimeUnit.SECONDS)
            .readTimeout(4, TimeUnit.SECONDS)
            .writeTimeout(4, TimeUnit.SECONDS)
            .build()
    }

    private fun registerNetworkEpochWatcher() {
        try {
            val cm = vpnService.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
            lastBoundNetworkHandle = cm.activeNetwork?.networkHandle
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    val handle = network.networkHandle
                    val prev = lastBoundNetworkHandle
                    lastBoundNetworkHandle = handle
                    if (prev != null && prev != handle) {
                        needsChannelRebind.set(true)
                        nioSelector?.wakeup()
                    }
                }

                override fun onLost(network: Network) {
                    if (lastBoundNetworkHandle == network.networkHandle) {
                        lastBoundNetworkHandle = null
                        needsChannelRebind.set(true)
                        nioSelector?.wakeup()
                    }
                }
            }
            cm.registerDefaultNetworkCallback(cb)
            networkCallback = cb
        } catch (_: Throwable) {
        }
    }

    private fun unregisterNetworkEpochWatcher() {
        val cb = networkCallback ?: return
        networkCallback = null
        try {
            val cm = vpnService.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            cm?.unregisterNetworkCallback(cb)
        } catch (_: Throwable) {
        }
    }

    private fun openUdpChannel(ipv6: Boolean): DatagramChannel? {
        return try {
            val ch = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                DatagramChannel.open(
                    if (ipv6) StandardProtocolFamily.INET6 else StandardProtocolFamily.INET
                )
            } else {
                DatagramChannel.open()
            }
            ch.configureBlocking(false)
            ch.socket().bind(InetSocketAddress(0))
            vpnService.protect(ch.socket())
            ch
        } catch (_: Throwable) {
            null
        }
    }

    private fun setupOrRebindChannels(selector: Selector) {
        synchronized(channelLock) {
            try { v4Channel?.close() } catch (_: Throwable) {}
            try { v6Channel?.close() } catch (_: Throwable) {}
            v4Channel = null
            v6Channel = null

            val needV4 = resolvedServers.any { !it.isIpv6 } || resolvedServers.isEmpty()
            val needV6 = resolvedServers.any { it.isIpv6 }

            if (needV4) {
                openUdpChannel(ipv6 = false)?.let { ch ->
                    try {
                        ch.register(selector, SelectionKey.OP_READ)
                        v4Channel = ch
                    } catch (_: Throwable) {
                        try { ch.close() } catch (_: Throwable) {}
                    }
                }
            }
            if (needV6) {
                openUdpChannel(ipv6 = true)?.let { ch ->
                    try {
                        ch.register(selector, SelectionKey.OP_READ)
                        v6Channel = ch
                    } catch (_: Throwable) {
                        try { ch.close() } catch (_: Throwable) {}
                    }
                }
            }
        }
    }

    private fun closeChannels() {
        synchronized(channelLock) {
            try { v4Channel?.close() } catch (_: Throwable) {}
            try { v6Channel?.close() } catch (_: Throwable) {}
            v4Channel = null
            v6Channel = null
        }
    }

    fun start() {
        running.set(true)
        val input = FileInputStream(tunPfd.fileDescriptor)
        val output = FileOutputStream(tunPfd.fileDescriptor)
        val outLock = Any()

        if (mode == "DOH" && !dohUrl.isNullOrBlank()) {
            startDohLoop(input, output, outLock)
            return
        }

        registerNetworkEpochWatcher()
        val selector = Selector.open()
        nioSelector = selector
        setupOrRebindChannels(selector)

        nioSelectorThread = Thread({
            runNioSelectorLoop(selector, output, outLock)
        }, "expicko-dns-nio").apply {
            isDaemon = true
            start()
        }

        tunReaderThread = Thread({
            runUdpTunReaderLoop(input, output, outLock)
        }, "expicko-dns-tun").apply {
            isDaemon = true
            start()
        }
    }

    fun stop() {
        running.set(false)
        unregisterNetworkEpochWatcher()
        dohReadJob?.cancel()
        dohReadJob = null
        try { nioSelector?.wakeup() } catch (_: Throwable) {}
        try { nioSelector?.close() } catch (_: Throwable) {}
        nioSelector = null
        closeChannels()
        tunReaderThread?.interrupt()
        tunReaderThread = null
        nioSelectorThread?.interrupt()
        nioSelectorThread = null
        pendingByTxId.clear()
        inFlightByKey.clear()
        dnsCache.clear()
        if (mode == "DOH") {
            try { dohInFlight.clear() } catch (_: Throwable) {}
            try { dohScope.cancel() } catch (_: Throwable) {}
        }
        try { fallbackExecutor.shutdownNow() } catch (_: Throwable) {}
    }

    private fun runUdpTunReaderLoop(
        input: FileInputStream,
        output: FileOutputStream,
        outLock: Any
    ) {
        val buf = ByteArray(4096)
        while (running.get()) {
            val len = try {
                input.read(buf)
            } catch (_: Exception) {
                break
            }
            if (len < 28) continue
            val version = (buf[0].toInt() ushr 4) and 0xF

            if (version == 4) {
                val ihl = (buf[0].toInt() and 0xF) * 4
                if (ihl < 20 || len < ihl + 8) continue
                val protocol = buf[9].toInt() and 0xFF

                if (protocol == 6 && len >= ihl + 20) {
                    val tcpFlags = buf[ihl + 13].toInt() and 0xFF
                    if ((tcpFlags and 0x02) != 0 && (tcpFlags and 0x04) == 0) {
                        val rstPacket = buildIpv4TcpRstAck(buf, ihl)
                        synchronized(outLock) {
                            try { output.write(rstPacket) } catch (_: Exception) {}
                        }
                    }
                    continue
                }
                if (protocol != 17) continue

                val dstPort = ((buf[ihl + 2].toInt() and 0xFF) shl 8) or (buf[ihl + 3].toInt() and 0xFF)
                if (dstPort != 53) continue
                val udpLen = ((buf[ihl + 4].toInt() and 0xFF) shl 8) or (buf[ihl + 5].toInt() and 0xFF)
                if (udpLen < 12 || ihl + udpLen > len) continue

                val dnsQuery = buf.copyOfRange(ihl + 8, ihl + udpLen)
                txBytes.addAndGet(dnsQuery.size.toLong())

                val cacheKey = extractQuestionKey(dnsQuery)
                val cachedResp = tryGetCachedDnsReply(dnsQuery, cacheKey)
                if (cachedResp != null) {
                    rxBytes.addAndGet(cachedResp.size.toLong())
                    val replyPacket = buildIpv4UdpReply(buf, ihl, cachedResp)
                    synchronized(outLock) {
                        try { output.write(replyPacket) } catch (_: Exception) {}
                    }
                    continue
                }

                val waiter = WaiterPacket(
                    reqHeader = buf.copyOf(ihl + 8),
                    reqIhl = ihl,
                    isIpv6 = false,
                    origId0 = dnsQuery[0],
                    origId1 = dnsQuery[1]
                )
                dispatchNioUdpQuery(dnsQuery, cacheKey, waiter, output, outLock)
            } else if (version == 6 && len >= 48) {
                val nextHeader = buf[6].toInt() and 0xFF

                if (nextHeader == 6 && len >= 60) {
                    val tcpFlags = buf[53].toInt() and 0xFF
                    if ((tcpFlags and 0x02) != 0 && (tcpFlags and 0x04) == 0) {
                        val rstPacket = buildIpv6TcpRstAck(buf)
                        synchronized(outLock) {
                            try { output.write(rstPacket) } catch (_: Exception) {}
                        }
                    }
                    continue
                }
                if (nextHeader != 17) continue

                val dstPort = ((buf[42].toInt() and 0xFF) shl 8) or (buf[43].toInt() and 0xFF)
                if (dstPort != 53) continue
                val udpLen = ((buf[44].toInt() and 0xFF) shl 8) or (buf[45].toInt() and 0xFF)
                if (udpLen < 12 || 40 + udpLen > len) continue

                val dnsQuery = buf.copyOfRange(48, 40 + udpLen)
                txBytes.addAndGet(dnsQuery.size.toLong())

                val cacheKey = extractQuestionKey(dnsQuery)
                val cachedResp = tryGetCachedDnsReply(dnsQuery, cacheKey)
                if (cachedResp != null) {
                    rxBytes.addAndGet(cachedResp.size.toLong())
                    val replyPacket = buildIpv6UdpReply(buf, cachedResp)
                    synchronized(outLock) {
                        try { output.write(replyPacket) } catch (_: Exception) {}
                    }
                    continue
                }

                val waiter = WaiterPacket(
                    reqHeader = buf.copyOf(48),
                    reqIhl = 40,
                    isIpv6 = true,
                    origId0 = dnsQuery[0],
                    origId1 = dnsQuery[1]
                )
                dispatchNioUdpQuery(dnsQuery, cacheKey, waiter, output, outLock)
            }
        }
    }

    private fun allocateUpstreamTxId(): Int {
        var txId = upstreamTxIdSeq.incrementAndGet() and 0xFFFF
        var tries = 0
        while (pendingByTxId.containsKey(txId) && tries < 64) {
            txId = upstreamTxIdSeq.incrementAndGet() and 0xFFFF
            tries++
        }
        return txId
    }

    private fun dispatchNioUdpQuery(
        dnsQuery: ByteArray,
        cacheKey: String?,
        waiter: WaiterPacket,
        output: FileOutputStream,
        outLock: Any
    ) {
        if (resolvedServers.isEmpty()) return

        if (cacheKey != null) {
            val existing = inFlightByKey[cacheKey]
            if (existing != null) {
                existing.waiters.add(waiter)
                existing.deliveredResp.get()?.let { ready ->
                    if (existing.waiters.remove(waiter)) {
                        writeWaiterReply(waiter, ready, output, outLock)
                    }
                }
                return
            }
        }

        val txId = allocateUpstreamTxId()
        val upstreamQuery = dnsQuery.copyOf()
        upstreamQuery[0] = ((txId ushr 8) and 0xFF).toByte()
        upstreamQuery[1] = (txId and 0xFF).toByte()

        val primaryIdx = adaptiveBestServerIdx.get().coerceIn(0, resolvedServers.lastIndex)
        val entry = PendingDnsEntry(
            upstreamTxId = txId,
            cacheKey = cacheKey,
            upstreamQuery = upstreamQuery,
            primaryServerIdx = primaryIdx,
            createdNs = System.nanoTime()
        )
        entry.waiters.add(waiter)

        if (cacheKey != null) {
            val prev = inFlightByKey.putIfAbsent(cacheKey, entry)
            if (prev != null) {
                prev.waiters.add(waiter)
                prev.deliveredResp.get()?.let { ready ->
                    if (prev.waiters.remove(waiter)) {
                        writeWaiterReply(waiter, ready, output, outLock)
                    }
                }
                return
            }
        }
        pendingByTxId[txId] = entry

        val sentPrimary = sendToServer(entry, resolvedServers[primaryIdx])
        // Only hedge immediately when Primary send failed or Primary failed repeatedly (>180ms / timeouts)
        if (!sentPrimary || (resolvedServers.size > 1 && consecutivePrimarySlow.get() >= 4)) {
            hedgeEntryToOtherServers(entry)
        }

        if (!sentPrimary && resolvedServers.size == 1) {
            triggerTcpFallback(entry, output, outLock)
        } else {
            nioSelector?.wakeup()
        }
    }

    private fun sendToServer(entry: PendingDnsEntry, srv: ResolvedDnsServer): Boolean {
        val targetAddr = srv.sockAddr ?: try {
            val addr = srv.addr ?: InetAddress.getByName(srv.host)
            InetSocketAddress(addr, srv.port)
        } catch (_: Throwable) {
            return false
        }

        entry.serverIndexBySockAddr[targetAddr] = srv.index
        synchronized(channelLock) {
            val ch = if (srv.isIpv6) (v6Channel ?: v4Channel) else (v4Channel ?: v6Channel)
            if (ch == null || !ch.isOpen) return false
            return try {
                val bb = ByteBuffer.wrap(entry.upstreamQuery)
                ch.send(bb, targetAddr) > 0
            } catch (_: Throwable) {
                false
            }
        }
    }

    private fun hedgeEntryToOtherServers(entry: PendingDnsEntry) {
        if (!entry.hedged.compareAndSet(false, true)) return
        for (srv in resolvedServers) {
            if (srv.index == entry.primaryServerIdx) continue
            sendToServer(entry, srv)
        }
    }

    private fun writeWaiterReply(
        waiter: WaiterPacket,
        rawResp: ByteArray,
        output: FileOutputStream,
        outLock: Any
    ) {
        val respCopy = rawResp.copyOf()
        respCopy[0] = waiter.origId0
        respCopy[1] = waiter.origId1
        rxBytes.addAndGet(respCopy.size.toLong())
        val replyPacket = if (waiter.isIpv6) {
            buildIpv6UdpReply(waiter.reqHeader, respCopy)
        } else {
            buildIpv4UdpReply(waiter.reqHeader, waiter.reqIhl, respCopy)
        }
        synchronized(outLock) {
            try { output.write(replyPacket) } catch (_: Exception) {}
        }
    }

    private fun deliverDnsResponse(
        entry: PendingDnsEntry,
        rawResp: ByteArray,
        output: FileOutputStream,
        outLock: Any
    ) {
        entry.deliveredResp.set(rawResp)
        pendingByTxId.remove(entry.upstreamTxId, entry)
        entry.cacheKey?.let { inFlightByKey.remove(it, entry) }

        if (rawResp.size < 12) return

        if (entry.cacheKey != null) {
            val rcode = rawResp[3].toInt() and 0x0F
            val aCount = ((rawResp[6].toInt() and 0xFF) shl 8) or (rawResp[7].toInt() and 0xFF)
            if (rcode == 0 && aCount > 0) {
                val now = System.currentTimeMillis()
                trimCacheIfNeeded(now)
                val ttlMs = extractMinTtlSeconds(rawResp) * 1000L
                dnsCache[entry.cacheKey] = CacheEntry(rawResp.copyOf(), now + ttlMs)
            }
        }

        while (true) {
            val waiter = entry.waiters.poll() ?: break
            writeWaiterReply(waiter, rawResp, output, outLock)
        }
    }

    private fun triggerTcpFallback(
        entry: PendingDnsEntry,
        output: FileOutputStream,
        outLock: Any
    ) {
        if (!entry.tcpDispatched.compareAndSet(false, true)) return
        try {
            fallbackExecutor.execute {
                val tcpResp = forwardOverTcpSequential(entry.upstreamQuery) ?: entry.fallbackErrorResp
                if (tcpResp != null && tcpResp.size >= 12) {
                    deliverDnsResponse(entry, tcpResp, output, outLock)
                } else {
                    pendingByTxId.remove(entry.upstreamTxId, entry)
                    entry.cacheKey?.let { inFlightByKey.remove(it, entry) }
                }
            }
        } catch (_: Throwable) {
            pendingByTxId.remove(entry.upstreamTxId, entry)
            entry.cacheKey?.let { inFlightByKey.remove(it, entry) }
        }
    }

    private fun runNioSelectorLoop(
        selector: Selector,
        output: FileOutputStream,
        outLock: Any
    ) {
        val rxBuf = ByteBuffer.allocate(4096)
        while (running.get() && selector.isOpen) {
            if (needsChannelRebind.compareAndSet(true, false)) {
                setupOrRebindChannels(selector)
            }

            try {
                // Sleep with ZERO wakeups when idle (pendingByTxId is empty); wake every 35ms only while DNS is in flight
                if (pendingByTxId.isEmpty()) {
                    selector.select()
                } else {
                    selector.select(35L)
                }
            } catch (_: Throwable) {
                break
            }

            if (!running.get() || !selector.isOpen) break
            if (needsChannelRebind.compareAndSet(true, false)) {
                setupOrRebindChannels(selector)
            }

            val keys = try {
                selector.selectedKeys()
            } catch (_: Throwable) {
                break
            }
            val it = keys.iterator()
            while (it.hasNext()) {
                val key = it.next()
                it.remove()
                if (!key.isValid || !key.isReadable) continue
                val ch = key.channel() as? DatagramChannel ?: continue

                while (running.get()) {
                    rxBuf.clear()
                    val senderAddr = try {
                        ch.receive(rxBuf) as? InetSocketAddress
                    } catch (_: Throwable) {
                        null
                    } ?: break

                    rxBuf.flip()
                    val bytesLen = rxBuf.remaining()
                    if (bytesLen < 12) continue

                    val txId = ((rxBuf.get(0).toInt() and 0xFF) shl 8) or (rxBuf.get(1).toInt() and 0xFF)
                    val entry = pendingByTxId[txId] ?: continue

                    val resp = ByteArray(bytesLen)
                    rxBuf.get(resp)

                    val isTruncated = (resp[2].toInt() and 0x02) != 0
                    val rcode = resp[3].toInt() and 0x0F

                    if (isTruncated) {
                        entry.fallbackErrorResp = resp
                        triggerTcpFallback(entry, output, outLock)
                        continue
                    }

                    if (rcode != 0 && rcode != 3 && resolvedServers.size > 1 && !entry.hedged.get()) {
                        // Upstream returned SERVFAIL/REFUSED — race remaining DNS servers before giving up
                        entry.fallbackErrorResp = resp
                        hedgeEntryToOtherServers(entry)
                        continue
                    }

                    // Keep Primary DNS pinned unless Primary failed 4+ times in a row (>180ms each)
                    val winnerIdx = entry.serverIndexBySockAddr[senderAddr]
                    if (winnerIdx != null) {
                        if (winnerIdx == entry.primaryServerIdx) {
                            consecutivePrimarySlow.set(0)
                        } else if (entry.hedged.get() && (rcode == 0 || rcode == 3)) {
                            val slows = consecutivePrimarySlow.incrementAndGet()
                            if (slows >= 4) {
                                adaptiveBestServerIdx.set(winnerIdx)
                                consecutivePrimarySlow.set(0)
                            }
                        }
                    }

                    deliverDnsResponse(entry, resp, output, outLock)
                }
            }

            // Check in-flight timers: 180ms -> hedge to secondary servers; 900ms -> TCP fallback
            if (pendingByTxId.isNotEmpty()) {
                val nowNs = System.nanoTime()
                for (entry in pendingByTxId.values) {
                    val ageMs = (nowNs - entry.createdNs) / 1_000_000L
                    if (ageMs >= 180L && resolvedServers.size > 1 && !entry.hedged.get()) {
                        consecutivePrimarySlow.incrementAndGet()
                        hedgeEntryToOtherServers(entry)
                    }
                    if (ageMs >= 900L && !entry.tcpDispatched.get()) {
                        triggerTcpFallback(entry, output, outLock)
                    } else if (ageMs >= 2600L) {
                        pendingByTxId.remove(entry.upstreamTxId, entry)
                        entry.cacheKey?.let { inFlightByKey.remove(it, entry) }
                    }
                }
            }
        }
    }

    private fun startDohLoop(
        input: FileInputStream,
        output: FileOutputStream,
        outLock: Any
    ) {
        val url = dohUrl ?: return
        dohReadJob = dohScope.launch {
            val buf = ByteArray(4096)
            while (isActive && running.get()) {
                val len = try {
                    input.read(buf)
                } catch (_: Exception) {
                    break
                }
                if (len < 28) continue
                val version = (buf[0].toInt() ushr 4) and 0xF

                if (version == 4) {
                    val ihl = (buf[0].toInt() and 0xF) * 4
                    if (ihl < 20 || len < ihl + 8) continue
                    val protocol = buf[9].toInt() and 0xFF

                    if (protocol == 6 && len >= ihl + 20) {
                        val tcpFlags = buf[ihl + 13].toInt() and 0xFF
                        if ((tcpFlags and 0x02) != 0 && (tcpFlags and 0x04) == 0) {
                            val rstPacket = buildIpv4TcpRstAck(buf, ihl)
                            synchronized(outLock) {
                                try { output.write(rstPacket) } catch (_: Exception) {}
                            }
                        }
                        continue
                    }
                    if (protocol != 17) continue
                    val dstPort = ((buf[ihl + 2].toInt() and 0xFF) shl 8) or (buf[ihl + 3].toInt() and 0xFF)
                    if (dstPort != 53) continue
                    val udpLen = ((buf[ihl + 4].toInt() and 0xFF) shl 8) or (buf[ihl + 5].toInt() and 0xFF)
                    if (udpLen < 12 || ihl + udpLen > len) continue
                    val dnsQuery = buf.copyOfRange(ihl + 8, ihl + udpLen)
                    txBytes.addAndGet(dnsQuery.size.toLong())

                    val cachedResp = tryGetCachedDnsReply(dnsQuery)
                    if (cachedResp != null) {
                        rxBytes.addAndGet(cachedResp.size.toLong())
                        val replyPacket = buildIpv4UdpReply(buf, ihl, cachedResp)
                        synchronized(outLock) {
                            try { output.write(replyPacket) } catch (_: Exception) {}
                        }
                        continue
                    }

                    val reqHeader = buf.copyOf(ihl + 8)
                    launch {
                        val dnsResp = resolveDohWire(url, dnsQuery)
                        if (dnsResp != null && dnsResp.isNotEmpty()) {
                            rxBytes.addAndGet(dnsResp.size.toLong())
                            val replyPacket = buildIpv4UdpReply(reqHeader, ihl, dnsResp)
                            synchronized(outLock) {
                                try { output.write(replyPacket) } catch (_: Exception) {}
                            }
                        }
                    }
                } else if (version == 6 && len >= 48) {
                    val nextHeader = buf[6].toInt() and 0xFF
                    if (nextHeader == 6 && len >= 60) {
                        val tcpFlags = buf[53].toInt() and 0xFF
                        if ((tcpFlags and 0x02) != 0 && (tcpFlags and 0x04) == 0) {
                            val rstPacket = buildIpv6TcpRstAck(buf)
                            synchronized(outLock) {
                                try { output.write(rstPacket) } catch (_: Exception) {}
                            }
                        }
                        continue
                    }
                    if (nextHeader != 17) continue
                    val dstPort = ((buf[42].toInt() and 0xFF) shl 8) or (buf[43].toInt() and 0xFF)
                    if (dstPort != 53) continue
                    val udpLen = ((buf[44].toInt() and 0xFF) shl 8) or (buf[45].toInt() and 0xFF)
                    if (udpLen < 12 || 40 + udpLen > len) continue
                    val dnsQuery = buf.copyOfRange(48, 40 + udpLen)
                    txBytes.addAndGet(dnsQuery.size.toLong())

                    val cachedResp = tryGetCachedDnsReply(dnsQuery)
                    if (cachedResp != null) {
                        rxBytes.addAndGet(cachedResp.size.toLong())
                        val replyPacket = buildIpv6UdpReply(buf, cachedResp)
                        synchronized(outLock) {
                            try { output.write(replyPacket) } catch (_: Exception) {}
                        }
                        continue
                    }

                    val reqHeader = buf.copyOf(48)
                    launch {
                        val dnsResp = resolveDohWire(url, dnsQuery)
                        if (dnsResp != null && dnsResp.isNotEmpty()) {
                            rxBytes.addAndGet(dnsResp.size.toLong())
                            val replyPacket = buildIpv6UdpReply(reqHeader, dnsResp)
                            synchronized(outLock) {
                                try { output.write(replyPacket) } catch (_: Exception) {}
                            }
                        }
                    }
                }
            }
        }
    }

    private fun resolveDohWire(url: String, dnsQuery: ByteArray): ByteArray? {
        val cacheKey = extractQuestionKey(dnsQuery)
        tryGetCachedDnsReply(dnsQuery, cacheKey)?.let { return it }

        val myFuture = if (cacheKey != null) CompletableFuture<ByteArray?>() else null
        val existing = if (cacheKey != null && myFuture != null) {
            dohInFlight.putIfAbsent(cacheKey, myFuture)
        } else {
            null
        }
        if (existing != null) {
            val shared = try {
                existing.get(1500, TimeUnit.MILLISECONDS)
            } catch (_: Exception) {
                null
            }
            if (shared != null && shared.size >= 12) {
                val cloned = shared.copyOf()
                cloned[0] = dnsQuery[0]
                cloned[1] = dnsQuery[1]
                return cloned
            }
        }

        var resp: ByteArray? = null
        try {
            resp = forwardOverDoh(url, dnsQuery)
            if (resp != null && resp.size >= 12 && cacheKey != null) {
                val rcode = resp[3].toInt() and 0x0F
                if (rcode == 0 || rcode == 3) {
                    val now = System.currentTimeMillis()
                    trimCacheIfNeeded(now)
                    val ttlMs = if (rcode == 3) 20_000L else extractMinTtlSeconds(resp) * 1000L
                    dnsCache[cacheKey] = CacheEntry(resp.copyOf(), now + ttlMs)
                }
            }
            return resp
        } finally {
            if (cacheKey != null && myFuture != null && existing == null) {
                dohInFlight.remove(cacheKey, myFuture)
                myFuture.complete(resp)
            }
        }
    }

    private fun extractQuestionKey(query: ByteArray): String? {
        if (query.size < 17) return null
        val qdCount = ((query[4].toInt() and 0xFF) shl 8) or (query[5].toInt() and 0xFF)
        if (qdCount != 1) return null
        var pos = 12
        val sb = StringBuilder(48)
        while (pos < query.size) {
            val l = query[pos].toInt() and 0xFF
            if (l == 0) {
                pos++
                break
            }
            if ((l and 0xC0) != 0 || pos + 1 + l >= query.size) return null
            if (sb.isNotEmpty()) sb.append('.')
            for (i in 1..l) {
                val c = (query[pos + i].toInt() and 0xFF).toChar().lowercaseChar()
                sb.append(c)
            }
            pos += 1 + l
        }
        if (pos + 4 > query.size) return null
        val qType = ((query[pos].toInt() and 0xFF) shl 8) or (query[pos + 1].toInt() and 0xFF)
        val qClass = ((query[pos + 2].toInt() and 0xFF) shl 8) or (query[pos + 3].toInt() and 0xFF)
        sb.append(':').append(qType).append(':').append(qClass)
        return sb.toString()
    }

    private fun extractMinTtlSeconds(resp: ByteArray): Long {
        if (resp.size < 12) return 90L
        val qCount = ((resp[4].toInt() and 0xFF) shl 8) or (resp[5].toInt() and 0xFF)
        val aCount = ((resp[6].toInt() and 0xFF) shl 8) or (resp[7].toInt() and 0xFF)
        if (aCount <= 0) return 60L
        var pos = 12
        val len = resp.size

        fun skipName(): Boolean {
            var jumps = 0
            while (pos < len && jumps < 32) {
                val l = resp[pos].toInt() and 0xFF
                if (l == 0) {
                    pos += 1
                    return true
                }
                if ((l and 0xC0) == 0xC0) {
                    pos += 2
                    return pos <= len
                }
                pos += 1 + l
                jumps++
            }
            return false
        }

        for (i in 0 until qCount) {
            if (!skipName() || pos + 4 > len) return 90L
            pos += 4
        }

        var minTtl: Long? = null
        for (i in 0 until aCount) {
            if (!skipName() || pos + 10 > len) break
            val ttl = ((resp[pos + 4].toLong() and 0xFF) shl 24) or
                ((resp[pos + 5].toLong() and 0xFF) shl 16) or
                ((resp[pos + 6].toLong() and 0xFF) shl 8) or
                (resp[pos + 7].toLong() and 0xFF)
            val rdLen = ((resp[pos + 8].toInt() and 0xFF) shl 8) or (resp[pos + 9].toInt() and 0xFF)
            pos += 10
            if (pos + rdLen > len) break
            if (minTtl == null || ttl < minTtl) {
                minTtl = ttl
            }
            pos += rdLen
        }
        return (minTtl ?: 30L).coerceIn(5L, 90L)
    }

    private fun trimCacheIfNeeded(now: Long) {
        if (dnsCache.size < 1024) return
        val it = dnsCache.entries.iterator()
        while (it.hasNext()) {
            if (it.next().value.expiresAtMs <= now) {
                it.remove()
            }
        }
        if (dnsCache.size >= 1024) {
            val oldest = dnsCache.entries.sortedBy { it.value.expiresAtMs }.take(256)
            for (entry in oldest) {
                dnsCache.remove(entry.key)
            }
        }
    }

    private fun tryGetCachedDnsReply(dnsQuery: ByteArray, cacheKey: String? = extractQuestionKey(dnsQuery)): ByteArray? {
        if (cacheKey == null) return null
        val cached = dnsCache[cacheKey] ?: return null
        val now = System.currentTimeMillis()
        if (now < cached.expiresAtMs && cached.wireResponse.size >= 12) {
            val cloned = cached.wireResponse.copyOf()
            cloned[0] = dnsQuery[0]
            cloned[1] = dnsQuery[1]
            return cloned
        }
        dnsCache.remove(cacheKey, cached)
        return null
    }

    private fun forwardOverDoh(url: String, query: ByteArray): ByteArray? {
        try {
            val req = Request.Builder()
                .url(url)
                .post(query.toRequestBody("application/dns-message".toMediaType()))
                .header("Accept", "application/dns-message")
                .build()
            dohClient.newCall(req).execute().use { resp ->
                if (resp.isSuccessful) {
                    val bytes = resp.body?.bytes()
                    if (bytes != null && bytes.size >= 12) return bytes
                }
            }
        } catch (_: Exception) {
        }

        return try {
            val b64 = Base64.encodeToString(query, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
            val sep = if (url.contains('?')) "&" else "?"
            val getReq = Request.Builder()
                .url("${url}${sep}dns=$b64")
                .get()
                .header("Accept", "application/dns-message")
                .build()
            dohClient.newCall(getReq).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val bytes = resp.body?.bytes()
                if (bytes != null && bytes.size >= 12) bytes else null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun forwardOverTcpSequential(query: ByteArray): ByteArray? {
        for (srv in resolvedServers.take(2)) {
            var sock: Socket? = null
            try {
                val addr = srv.addr ?: InetAddress.getByName(srv.host)
                sock = Socket()
                vpnService.protect(sock)
                sock.soTimeout = 650
                sock.connect(InetSocketAddress(addr, srv.port), 550)
                val out = sock.getOutputStream()
                val inp = sock.getInputStream()
                val lenPrefix = byteArrayOf(
                    ((query.size ushr 8) and 0xFF).toByte(),
                    (query.size and 0xFF).toByte()
                )
                out.write(lenPrefix)
                out.write(query)
                out.flush()

                val hdr = ByteArray(2)
                var hRead = 0
                while (hRead < 2) {
                    val r = inp.read(hdr, hRead, 2 - hRead)
                    if (r <= 0) break
                    hRead += r
                }
                if (hRead < 2) continue
                val respLen = ((hdr[0].toInt() and 0xFF) shl 8) or (hdr[1].toInt() and 0xFF)
                if (respLen < 12 || respLen > 8192) continue
                val body = ByteArray(respLen)
                var bRead = 0
                while (bRead < respLen) {
                    val r = inp.read(body, bRead, respLen - bRead)
                    if (r <= 0) break
                    bRead += r
                }
                if (bRead >= 12) return body.copyOf(bRead)
            } catch (_: Exception) {
            } finally {
                try { sock?.close() } catch (_: Exception) {}
            }
        }
        return null
    }

    private fun resolveViaBootstrapUdp(hostname: String): List<InetAddress> {
        val labels = hostname.trim('.').split('.').filter { it.isNotEmpty() }
        if (labels.isEmpty()) return emptyList()

        val qBytes = mutableListOf<Byte>(
            0x33, 0x44, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
        )
        for (label in labels) {
            val bytes = label.toByteArray(Charsets.UTF_8)
            if (bytes.size > 63) return emptyList()
            qBytes.add(bytes.size.toByte())
            for (b in bytes) qBytes.add(b)
        }
        qBytes.add(0x00)
        qBytes.add(0x00); qBytes.add(0x01)
        qBytes.add(0x00); qBytes.add(0x01)
        val query = qBytes.toByteArray()

        for (bootstrapIp in listOf("1.1.1.1", "9.9.9.9", "8.8.8.8")) {
            var socket: DatagramSocket? = null
            try {
                socket = DatagramSocket()
                vpnService.protect(socket)
                socket.soTimeout = 1500
                val addr = InetAddress.getByName(bootstrapIp)
                socket.send(DatagramPacket(query, query.size, addr, 53))
                val respBuf = ByteArray(1024)
                val respPacket = DatagramPacket(respBuf, respBuf.size)
                socket.receive(respPacket)
                val ips = parseARecordsFromDns(respBuf, respPacket.length)
                if (ips.isNotEmpty()) return ips
            } catch (_: Exception) {
            } finally {
                try { socket?.close() } catch (_: Exception) {}
            }
        }
        return emptyList()
    }

    private fun parseARecordsFromDns(buf: ByteArray, len: Int): List<InetAddress> {
        if (len < 12) return emptyList()
        val qCount = ((buf[4].toInt() and 0xFF) shl 8) or (buf[5].toInt() and 0xFF)
        val aCount = ((buf[6].toInt() and 0xFF) shl 8) or (buf[7].toInt() and 0xFF)
        var pos = 12

        fun skipName(): Boolean {
            var jumps = 0
            while (pos < len && jumps < 32) {
                val l = buf[pos].toInt() and 0xFF
                if (l == 0) {
                    pos += 1
                    return true
                }
                if ((l and 0xC0) == 0xC0) {
                    pos += 2
                    return pos <= len
                }
                pos += 1 + l
                jumps++
            }
            return false
        }

        for (i in 0 until qCount) {
            if (!skipName() || pos + 4 > len) return emptyList()
            pos += 4
        }

        val out = mutableListOf<InetAddress>()
        for (i in 0 until aCount) {
            if (!skipName() || pos + 10 > len) break
            val type = ((buf[pos].toInt() and 0xFF) shl 8) or (buf[pos + 1].toInt() and 0xFF)
            val rdLen = ((buf[pos + 8].toInt() and 0xFF) shl 8) or (buf[pos + 9].toInt() and 0xFF)
            pos += 10
            if (pos + rdLen > len) break
            if (type == 1 && rdLen == 4) {
                try {
                    out.add(Inet4Address.getByAddress(buf.copyOfRange(pos, pos + 4)))
                } catch (_: Exception) {
                }
            }
            pos += rdLen
        }
        return out
    }

    private fun buildIpv4TcpRstAck(reqPacket: ByteArray, reqIhl: Int): ByteArray {
        val out = ByteArray(40)
        out[0] = 0x45.toByte()
        out[1] = 0x00
        out[2] = 0x00
        out[3] = 40.toByte()
        out[4] = 0x00
        out[5] = 0x00
        out[6] = 0x40.toByte()
        out[7] = 0x00
        out[8] = 64.toByte()
        out[9] = 6.toByte()

        System.arraycopy(reqPacket, 16, out, 12, 4)
        System.arraycopy(reqPacket, 12, out, 16, 4)

        var ipSum = 0
        for (i in 0 until 20 step 2) {
            ipSum += ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
        }
        while ((ipSum ushr 16) != 0) ipSum = (ipSum and 0xFFFF) + (ipSum ushr 16)
        val ipCsum = ipSum.inv() and 0xFFFF
        out[10] = ((ipCsum ushr 8) and 0xFF).toByte()
        out[11] = (ipCsum and 0xFF).toByte()

        out[20] = reqPacket[reqIhl + 2]
        out[21] = reqPacket[reqIhl + 3]
        out[22] = reqPacket[reqIhl]
        out[23] = reqPacket[reqIhl + 1]

        val seqIn = ((reqPacket[reqIhl + 4].toLong() and 0xFF) shl 24) or
            ((reqPacket[reqIhl + 5].toLong() and 0xFF) shl 16) or
            ((reqPacket[reqIhl + 6].toLong() and 0xFF) shl 8) or
            (reqPacket[reqIhl + 7].toLong() and 0xFF)
        val ackOut = (seqIn + 1L) and 0xFFFFFFFFL
        out[28] = ((ackOut ushr 24) and 0xFF).toByte()
        out[29] = ((ackOut ushr 16) and 0xFF).toByte()
        out[30] = ((ackOut ushr 8) and 0xFF).toByte()
        out[31] = (ackOut and 0xFF).toByte()
        out[32] = 0x50.toByte()
        out[33] = 0x14.toByte() // RST | ACK

        var tcpSum = 0
        for (i in 12 until 20 step 2) {
            tcpSum += ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
        }
        tcpSum += 6
        tcpSum += 20
        for (i in 20 until 40 step 2) {
            tcpSum += ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
        }
        while ((tcpSum ushr 16) != 0) tcpSum = (tcpSum and 0xFFFF) + (tcpSum ushr 16)
        val tcpCsum = tcpSum.inv() and 0xFFFF
        out[36] = ((tcpCsum ushr 8) and 0xFF).toByte()
        out[37] = (tcpCsum and 0xFF).toByte()
        return out
    }

    private fun buildIpv6TcpRstAck(reqPacket: ByteArray): ByteArray {
        val out = ByteArray(60)
        out[0] = 0x60.toByte()
        out[4] = 0x00
        out[5] = 20.toByte()
        out[6] = 6.toByte()
        out[7] = 64.toByte()

        System.arraycopy(reqPacket, 24, out, 8, 16)
        System.arraycopy(reqPacket, 8, out, 24, 16)

        out[40] = reqPacket[42]
        out[41] = reqPacket[43]
        out[42] = reqPacket[40]
        out[43] = reqPacket[41]

        val seqIn = ((reqPacket[44].toLong() and 0xFF) shl 24) or
            ((reqPacket[45].toLong() and 0xFF) shl 16) or
            ((reqPacket[46].toLong() and 0xFF) shl 8) or
            (reqPacket[47].toLong() and 0xFF)
        val ackOut = (seqIn + 1L) and 0xFFFFFFFFL
        out[48] = ((ackOut ushr 24) and 0xFF).toByte()
        out[49] = ((ackOut ushr 16) and 0xFF).toByte()
        out[50] = ((ackOut ushr 8) and 0xFF).toByte()
        out[51] = (ackOut and 0xFF).toByte()
        out[52] = 0x50.toByte()
        out[53] = 0x14.toByte() // RST | ACK

        var tcpSum = 0
        for (i in 8 until 40 step 2) {
            tcpSum += ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
        }
        tcpSum += 20
        tcpSum += 6
        for (i in 40 until 60 step 2) {
            tcpSum += ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
        }
        while ((tcpSum ushr 16) != 0) tcpSum = (tcpSum and 0xFFFF) + (tcpSum ushr 16)
        val tcpCsum = tcpSum.inv() and 0xFFFF
        out[56] = ((tcpCsum ushr 8) and 0xFF).toByte()
        out[57] = (tcpCsum and 0xFF).toByte()
        return out
    }

    private fun buildIpv4UdpReply(reqPacket: ByteArray, reqIhl: Int, payload: ByteArray): ByteArray {
        val ipHeaderLen = 20
        val udpLen = 8 + payload.size
        val totalLen = ipHeaderLen + udpLen
        val out = ByteArray(totalLen)

        out[0] = 0x45.toByte()
        out[1] = 0x00
        out[2] = ((totalLen ushr 8) and 0xFF).toByte()
        out[3] = (totalLen and 0xFF).toByte()
        out[4] = 0x00
        out[5] = 0x00
        out[6] = 0x40.toByte()
        out[7] = 0x00
        out[8] = 64.toByte()
        out[9] = 17.toByte()

        System.arraycopy(reqPacket, 16, out, 12, 4)
        System.arraycopy(reqPacket, 12, out, 16, 4)

        var ipSum = 0
        for (i in 0 until 20 step 2) {
            ipSum += ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
        }
        while ((ipSum ushr 16) != 0) {
            ipSum = (ipSum and 0xFFFF) + (ipSum ushr 16)
        }
        val ipCsum = ipSum.inv() and 0xFFFF
        out[10] = ((ipCsum ushr 8) and 0xFF).toByte()
        out[11] = (ipCsum and 0xFF).toByte()

        out[20] = reqPacket[reqIhl + 2]
        out[21] = reqPacket[reqIhl + 3]
        out[22] = reqPacket[reqIhl]
        out[23] = reqPacket[reqIhl + 1]
        out[24] = ((udpLen ushr 8) and 0xFF).toByte()
        out[25] = (udpLen and 0xFF).toByte()
        out[26] = 0x00
        out[27] = 0x00

        System.arraycopy(payload, 0, out, 28, payload.size)

        var udpSum = 0
        for (i in 12 until 20 step 2) {
            udpSum += ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
        }
        udpSum += 17
        udpSum += udpLen
        for (i in 20 until totalLen step 2) {
            val hi = out[i].toInt() and 0xFF
            val lo = if (i + 1 < totalLen) out[i + 1].toInt() and 0xFF else 0
            udpSum += (hi shl 8) or lo
        }
        while ((udpSum ushr 16) != 0) {
            udpSum = (udpSum and 0xFFFF) + (udpSum ushr 16)
        }
        var udpCsum = udpSum.inv() and 0xFFFF
        if (udpCsum == 0) udpCsum = 0xFFFF
        out[26] = ((udpCsum ushr 8) and 0xFF).toByte()
        out[27] = (udpCsum and 0xFF).toByte()

        return out
    }

    private fun buildIpv6UdpReply(reqPacket: ByteArray, payload: ByteArray): ByteArray {
        val ipHeaderLen = 40
        val udpLen = 8 + payload.size
        val totalLen = ipHeaderLen + udpLen
        val out = ByteArray(totalLen)

        out[0] = 0x60.toByte()
        out[1] = 0x00
        out[2] = 0x00
        out[3] = 0x00
        out[4] = ((udpLen ushr 8) and 0xFF).toByte()
        out[5] = (udpLen and 0xFF).toByte()
        out[6] = 17.toByte()
        out[7] = 64.toByte()

        System.arraycopy(reqPacket, 24, out, 8, 16)
        System.arraycopy(reqPacket, 8, out, 24, 16)

        out[40] = reqPacket[42]
        out[41] = reqPacket[43]
        out[42] = reqPacket[40]
        out[43] = reqPacket[41]
        out[44] = ((udpLen ushr 8) and 0xFF).toByte()
        out[45] = (udpLen and 0xFF).toByte()
        out[46] = 0x00
        out[47] = 0x00

        System.arraycopy(payload, 0, out, 48, payload.size)

        var udpSum = 0
        for (i in 8 until 40 step 2) {
            udpSum += ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
        }
        udpSum += (udpLen ushr 16) and 0xFFFF
        udpSum += udpLen and 0xFFFF
        udpSum += 17
        for (i in 40 until totalLen step 2) {
            val hi = out[i].toInt() and 0xFF
            val lo = if (i + 1 < totalLen) out[i + 1].toInt() and 0xFF else 0
            udpSum += (hi shl 8) or lo
        }
        while ((udpSum ushr 16) != 0) {
            udpSum = (udpSum and 0xFFFF) + (udpSum ushr 16)
        }
        var udpCsum = udpSum.inv() and 0xFFFF
        if (udpCsum == 0) udpCsum = 0xFFFF
        out[46] = ((udpCsum ushr 8) and 0xFF).toByte()
        out[47] = (udpCsum and 0xFF).toByte()

        return out
    }
}
