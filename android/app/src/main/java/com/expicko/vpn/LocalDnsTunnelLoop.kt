package com.expicko.vpn

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.VpnService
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
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.UnknownHostException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import javax.net.SocketFactory

/**
 * High-speed packet-level IPv4 + IPv6 DNS & DoH forwarder over Android VpnService TUN.
 * Features:
 * 1) In-memory TTL DNS response cache (zero-coroutine synchronous reply on cache hit)
 * 2) Zero-thread inline Primary-first UDP forwarding with 220ms hedge failover
 * 3) Epoch-tagged DatagramSocket pool cleared cleanly on active network switches (eliminates per-packet protect() IPC)
 * 4) Instant TCP RST-ACK reply to all TCP SYNs on the DNS TUN (prevents 15s stalls on Android Private DNS port 853 & port 53)
 * 5) RFC 8484 DoH POST + GET fallback with HTTP/2 multiplexing over VpnService-protected HTTPS socket
 */
class LocalDnsTunnelLoop(
    private val vpnService: VpnService,
    private val tunPfd: ParcelFileDescriptor,
    private val mode: String, // "DOH" or "DNS"
    private val dohUrl: String?,
    private val dnsServers: List<Pair<String, Int>>
) {
    private data class ResolvedDnsServer(
        val host: String,
        val port: Int,
        val addr: InetAddress?
    )

    private data class CacheEntry(
        val wireResponse: ByteArray,
        val expiresAtMs: Long
    )

    private data class PooledUdpSocket(
        val socket: DatagramSocket,
        val epoch: Int
    )

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val dnsExecutor = ThreadPoolExecutor(
        4,
        48,
        15L,
        TimeUnit.SECONDS,
        SynchronousQueue(),
        ThreadFactory { r ->
            Thread(r, "expicko-dns").apply { isDaemon = true }
        },
        ThreadPoolExecutor.CallerRunsPolicy()
    )
    private val dnsCache = ConcurrentHashMap<String, CacheEntry>()
    private val inFlight = ConcurrentHashMap<String, CompletableFuture<ByteArray?>>()
    private val udpPool = ConcurrentLinkedQueue<PooledUdpSocket>()
    private val networkEpoch = AtomicInteger(1)
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var readJob: Job? = null
    val rxBytes = AtomicLong(0L)
    val txBytes = AtomicLong(0L)

    private val resolvedServers: List<ResolvedDnsServer> = dnsServers.map { (h, p) ->
        val addr = try {
            InetAddress.getByName(h)
        } catch (_: Throwable) {
            null
        }
        ResolvedDnsServer(h, p, addr)
    }

    private val protectedSocketFactory = object : SocketFactory() {
        override fun createSocket(): Socket = Socket().also { vpnService.protect(it) }

        override fun createSocket(host: String?, port: Int): Socket =
            Socket().apply {
                vpnService.protect(this)
                if (!host.isNullOrBlank()) {
                    connect(InetSocketAddress(host, port), 5000)
                }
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

    private val dohClient: OkHttpClient = OkHttpClient.Builder()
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

    private fun registerNetworkEpochWatcher() {
        try {
            val cm = vpnService.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    networkEpoch.incrementAndGet()
                    drainUdpPool()
                }

                override fun onLost(network: Network) {
                    networkEpoch.incrementAndGet()
                    drainUdpPool()
                }
            }
            cm.registerNetworkCallback(req, cb)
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

    private fun drainUdpPool() {
        while (true) {
            val item = udpPool.poll() ?: break
            try {
                item.socket.close()
            } catch (_: Throwable) {
            }
        }
    }

    private fun borrowUdpSocket(): PooledUdpSocket {
        val curEpoch = networkEpoch.get()
        while (true) {
            val pooled = udpPool.poll() ?: break
            if (pooled.epoch == curEpoch && !pooled.socket.isClosed) {
                return pooled
            }
            try {
                pooled.socket.close()
            } catch (_: Throwable) {
            }
        }
        val sock = DatagramSocket()
        vpnService.protect(sock)
        return PooledUdpSocket(sock, curEpoch)
    }

    private fun releaseOrCloseUdpSocket(entry: PooledUdpSocket?, cleanSuccess: Boolean) {
        if (entry == null) return
        if (cleanSuccess && entry.epoch == networkEpoch.get() && !entry.socket.isClosed && udpPool.size < 16) {
            if (udpPool.offer(entry)) return
        }
        try {
            entry.socket.close()
        } catch (_: Throwable) {
        }
    }

    fun probeConnection(): Boolean {
        val testQuery = byteArrayOf(
            0x2a, 0x4b, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
            0x07, 0x65, 0x78, 0x61, 0x6d, 0x70, 0x6c, 0x65, 0x03, 0x63, 0x6f, 0x6d,
            0x00, 0x00, 0x01, 0x00, 0x01
        )
        txBytes.addAndGet(testQuery.size.toLong())
        val resp = if (mode == "DOH" && !dohUrl.isNullOrBlank()) {
            forwardOverDoh(dohUrl, testQuery)
        } else {
            forwardOverUdpHedged(testQuery) ?: forwardOverTcpSequential(testQuery)
        }
        return if (resp != null && resp.size >= 12) {
            rxBytes.addAndGet(resp.size.toLong())
            true
        } else {
            false
        }
    }

    fun start() {
        registerNetworkEpochWatcher()
        val input = FileInputStream(tunPfd.fileDescriptor)
        val output = FileOutputStream(tunPfd.fileDescriptor)
        val outLock = Any()

        readJob = scope.launch {
            val buf = ByteArray(8192)
            while (isActive) {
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
                        // Reply immediately with TCP RST|ACK to ALL TCP SYNs (port 53, 853 Private DNS, 443 DDR)
                        // so Android netd & browsers never stall 15s waiting on TCP/DoT timeouts
                        if ((tcpFlags and 0x02) != 0 && (tcpFlags and 0x04) == 0) {
                            val rstPacket = buildIpv4TcpRstAck(buf, ihl)
                            synchronized(outLock) {
                                try {
                                    output.write(rstPacket)
                                } catch (_: Exception) {
                                }
                            }
                        }
                        continue
                    }

                    if (protocol != 17) continue

                    val dstPort = ((buf[ihl + 2].toInt() and 0xFF) shl 8) or (buf[ihl + 3].toInt() and 0xFF)
                    if (dstPort != 53) continue

                    val udpLen = ((buf[ihl + 4].toInt() and 0xFF) shl 8) or (buf[ihl + 5].toInt() and 0xFF)
                    if (udpLen < 8 || ihl + udpLen > len) continue
                    val dnsQuery = buf.copyOfRange(ihl + 8, ihl + udpLen)
                    txBytes.addAndGet(dnsQuery.size.toLong())

                    // Zero-coroutine synchronous fast path for DNS cache hits (<0.05ms, zero thread hop)
                    val cachedResp = tryGetCachedDnsReply(dnsQuery)
                    if (cachedResp != null) {
                        rxBytes.addAndGet(cachedResp.size.toLong())
                        val replyPacket = buildIpv4UdpReply(buf, ihl, cachedResp)
                        synchronized(outLock) {
                            try {
                                output.write(replyPacket)
                            } catch (_: Exception) {
                            }
                        }
                        continue
                    }

                    val packet = buf.copyOf(len)
                    launch {
                        val dnsResp = resolveDnsWire(dnsQuery)
                        if (dnsResp != null && dnsResp.isNotEmpty()) {
                            rxBytes.addAndGet(dnsResp.size.toLong())
                            val replyPacket = buildIpv4UdpReply(packet, ihl, dnsResp)
                            synchronized(outLock) {
                                try {
                                    output.write(replyPacket)
                                } catch (_: Exception) {
                                }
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
                                try {
                                    output.write(rstPacket)
                                } catch (_: Exception) {
                                }
                            }
                        }
                        continue
                    }

                    if (nextHeader != 17) continue

                    val dstPort = ((buf[42].toInt() and 0xFF) shl 8) or (buf[43].toInt() and 0xFF)
                    if (dstPort != 53) continue

                    val udpLen = ((buf[44].toInt() and 0xFF) shl 8) or (buf[45].toInt() and 0xFF)
                    if (udpLen < 8 || 40 + udpLen > len) continue
                    val dnsQuery = buf.copyOfRange(48, 40 + udpLen)
                    txBytes.addAndGet(dnsQuery.size.toLong())

                    val cachedResp = tryGetCachedDnsReply(dnsQuery)
                    if (cachedResp != null) {
                        rxBytes.addAndGet(cachedResp.size.toLong())
                        val replyPacket = buildIpv6UdpReply(buf, cachedResp)
                        synchronized(outLock) {
                            try {
                                output.write(replyPacket)
                            } catch (_: Exception) {
                            }
                        }
                        continue
                    }

                    val packet = buf.copyOf(len)
                    launch {
                        val dnsResp = resolveDnsWire(dnsQuery)
                        if (dnsResp != null && dnsResp.isNotEmpty()) {
                            rxBytes.addAndGet(dnsResp.size.toLong())
                            val replyPacket = buildIpv6UdpReply(packet, dnsResp)
                            synchronized(outLock) {
                                try {
                                    output.write(replyPacket)
                                } catch (_: Exception) {
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    fun stop() {
        unregisterNetworkEpochWatcher()
        readJob?.cancel()
        readJob = null
        scope.cancel()
        inFlight.clear()
        dnsCache.clear()
        drainUdpPool()
        try {
            dnsExecutor.shutdownNow()
        } catch (_: Exception) {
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
        return (minTtl ?: 90L).coerceIn(45L, 300L)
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

    private fun resolveDnsWire(dnsQuery: ByteArray): ByteArray? {
        val cacheKey = extractQuestionKey(dnsQuery)
        tryGetCachedDnsReply(dnsQuery, cacheKey)?.let { return it }

        val myFuture = if (cacheKey != null) CompletableFuture<ByteArray?>() else null
        val existing = if (cacheKey != null && myFuture != null) {
            inFlight.putIfAbsent(cacheKey, myFuture)
        } else {
            null
        }
        if (existing != null) {
            val shared = try {
                existing.get(1200, TimeUnit.MILLISECONDS)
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
            resp = if (mode == "DOH" && !dohUrl.isNullOrBlank()) {
                forwardOverDoh(dohUrl, dnsQuery)
            } else {
                val udpResp = forwardOverUdpHedged(dnsQuery)
                val isTruncated = udpResp != null && udpResp.size >= 12 && ((udpResp[2].toInt() and 0x02) != 0)
                if (udpResp != null && !isTruncated) {
                    udpResp
                } else {
                    forwardOverTcpSequential(dnsQuery) ?: udpResp
                }
            }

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
                inFlight.remove(cacheKey, myFuture)
                myFuture.complete(resp)
            }
        }
    }

    private fun receiveMatchingDnsReply(sock: DatagramSocket, query: ByteArray, timeoutMs: Int): ByteArray? {
        val respBuf = ByteArray(2048)
        val respPacket = DatagramPacket(respBuf, respBuf.size)
        val deadline = System.nanoTime() + timeoutMs * 1_000_000L
        while (true) {
            val remMs = ((deadline - System.nanoTime()) / 1_000_000L).toInt()
            if (remMs <= 0) return null
            sock.soTimeout = remMs
            respPacket.length = respBuf.size
            sock.receive(respPacket)
            if (respPacket.length >= 12 && respBuf[0] == query[0] && respBuf[1] == query[1]) {
                return respBuf.copyOf(respPacket.length)
            }
        }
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

    /**
     * Zero-thread-hop Primary-first UDP DNS forwarding:
     * 1) Sends directly to Primary on the caller thread with a 220ms budget (0 extra threads, 0 latches).
     * 2) Only if Primary times out at 220ms or returns SERVFAIL/REFUSED, races all servers in parallel.
     */
    private fun forwardOverUdpHedged(query: ByteArray): ByteArray? {
        if (resolvedServers.isEmpty()) return null
        if (resolvedServers.size == 1) {
            return sendSingleUdpQuery(resolvedServers[0], query, 1100)
        }

        // Fast inline Primary path
        val primaryQuick = sendSingleUdpQuery(resolvedServers[0], query, 220)
        if (primaryQuick != null && primaryQuick.size >= 12) {
            val rcode = primaryQuick[3].toInt() and 0x0F
            if (rcode == 0 || rcode == 3) {
                return primaryQuick
            }
        }

        // Hedge across all configured servers (Primary included in case it was just 230-400ms)
        val winner = AtomicReference<ByteArray?>(null)
        val fallbackErrorResp = AtomicReference<ByteArray?>(primaryQuick)
        val winnerLatch = CountDownLatch(1)
        val remainingCount = AtomicInteger(resolvedServers.size)
        val activeSockets = java.util.Collections.synchronizedList(mutableListOf<DatagramSocket>())

        for (srv in resolvedServers) {
            try {
                dnsExecutor.execute {
                    var entry: PooledUdpSocket? = null
                    var cleanSuccess = false
                    try {
                        val addr = srv.addr ?: InetAddress.getByName(srv.host)
                        entry = borrowUdpSocket()
                        activeSockets.add(entry.socket)
                        entry.socket.send(DatagramPacket(query, query.size, addr, srv.port))

                        val bytes = receiveMatchingDnsReply(entry.socket, query, 950)
                        if (bytes != null) {
                            cleanSuccess = true
                            val rcode = bytes[3].toInt() and 0x0F
                            if (rcode == 0 || rcode == 3) {
                                if (winner.compareAndSet(null, bytes)) {
                                    winnerLatch.countDown()
                                }
                            } else {
                                fallbackErrorResp.compareAndSet(null, bytes)
                            }
                        }
                    } catch (_: Exception) {
                    } finally {
                        if (entry != null) {
                            synchronized(activeSockets) { activeSockets.remove(entry.socket) }
                            releaseOrCloseUdpSocket(entry, cleanSuccess)
                        }
                        if (remainingCount.decrementAndGet() <= 0) {
                            winnerLatch.countDown()
                        }
                    }
                }
            } catch (_: Exception) {
                if (remainingCount.decrementAndGet() <= 0) {
                    winnerLatch.countDown()
                }
            }
        }

        try {
            winnerLatch.await(1050, TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {
        }

        val result = winner.get() ?: fallbackErrorResp.get()
        if (winner.get() != null) {
            synchronized(activeSockets) {
                for (s in activeSockets) {
                    try { s.close() } catch (_: Exception) {}
                }
                activeSockets.clear()
            }
        }
        return result
    }

    private fun sendSingleUdpQuery(srv: ResolvedDnsServer, query: ByteArray, timeoutMs: Int): ByteArray? {
        var entry: PooledUdpSocket? = null
        var cleanSuccess = false
        return try {
            val addr = srv.addr ?: InetAddress.getByName(srv.host)
            entry = borrowUdpSocket()
            entry.socket.send(DatagramPacket(query, query.size, addr, srv.port))
            val res = receiveMatchingDnsReply(entry.socket, query, timeoutMs)
            cleanSuccess = res != null
            res
        } catch (_: Exception) {
            null
        } finally {
            releaseOrCloseUdpSocket(entry, cleanSuccess)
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
                try {
                    socket?.close()
                } catch (_: Exception) {
                }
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

        // TCP header at offset 20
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
