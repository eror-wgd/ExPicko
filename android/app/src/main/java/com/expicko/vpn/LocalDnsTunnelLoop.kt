package com.expicko.vpn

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
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import javax.net.SocketFactory

/**
 * Packet-level IPv4 + IPv6 UDP DNS forwarder over Android VpnService TUN.
 * Supports:
 * 1) DoH (RFC 8484 POST + GET fallback over VpnService-protected HTTPS socket with bootstrap DNS)
 * 2) Plain UDP DNS Changer querying ALL configured IPv4 + IPv6 endpoints concurrently in parallel
 */
class LocalDnsTunnelLoop(
    private val vpnService: VpnService,
    private val tunPfd: ParcelFileDescriptor,
    private val mode: String, // "DOH" or "DNS"
    private val dohUrl: String?,
    private val dnsServers: List<Pair<String, Int>>
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val dnsExecutor = Executors.newCachedThreadPool()
    private var readJob: Job? = null
    val rxBytes = AtomicLong(0L)
    val txBytes = AtomicLong(0L)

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
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
        .writeTimeout(6, TimeUnit.SECONDS)
        .build()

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
            forwardOverUdpParallel(testQuery) ?: forwardOverTcpSequential(testQuery)
        }
        return if (resp != null && resp.size >= 12) {
            rxBytes.addAndGet(resp.size.toLong())
            true
        } else {
            false
        }
    }

    fun start() {
        val input = FileInputStream(tunPfd.fileDescriptor)
        val output = FileOutputStream(tunPfd.fileDescriptor)
        val outLock = Any()

        readJob = scope.launch {
            val buf = ByteArray(32767)
            while (isActive) {
                val len = try {
                    input.read(buf)
                } catch (_: Exception) {
                    break
                }
                if (len < 28) continue
                val packet = buf.copyOf(len)
                val version = (packet[0].toInt() ushr 4) and 0xF

                if (version == 4) {
                    val ihl = (packet[0].toInt() and 0xF) * 4
                    if (ihl < 20 || len < ihl + 8) continue
                    val protocol = packet[9].toInt() and 0xFF
                    if (protocol != 17) continue

                    val dstPort = ((packet[ihl + 2].toInt() and 0xFF) shl 8) or (packet[ihl + 3].toInt() and 0xFF)
                    if (dstPort != 53) continue

                    val udpLen = ((packet[ihl + 4].toInt() and 0xFF) shl 8) or (packet[ihl + 5].toInt() and 0xFF)
                    if (udpLen < 8 || ihl + udpLen > len) continue
                    val dnsQuery = packet.copyOfRange(ihl + 8, ihl + udpLen)
                    txBytes.addAndGet(dnsQuery.size.toLong())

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
                    val nextHeader = packet[6].toInt() and 0xFF
                    if (nextHeader != 17) continue

                    val dstPort = ((packet[42].toInt() and 0xFF) shl 8) or (packet[43].toInt() and 0xFF)
                    if (dstPort != 53) continue

                    val udpLen = ((packet[44].toInt() and 0xFF) shl 8) or (packet[45].toInt() and 0xFF)
                    if (udpLen < 8 || 40 + udpLen > len) continue
                    val dnsQuery = packet.copyOfRange(48, 40 + udpLen)
                    txBytes.addAndGet(dnsQuery.size.toLong())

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
        readJob?.cancel()
        readJob = null
        scope.cancel()
        try {
            dnsExecutor.shutdownNow()
        } catch (_: Exception) {
        }
    }

    private fun resolveDnsWire(dnsQuery: ByteArray): ByteArray? {
        return if (mode == "DOH" && !dohUrl.isNullOrBlank()) {
            forwardOverDoh(dohUrl, dnsQuery)
        } else {
            forwardOverUdpParallel(dnsQuery) ?: forwardOverTcpSequential(dnsQuery)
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
     * Sends DNS queries simultaneously to ALL configured IPv4 + IPv6 endpoints in parallel
     * and returns the fastest valid response.
     */
    private fun forwardOverUdpParallel(query: ByteArray): ByteArray? {
        if (dnsServers.isEmpty()) return null
        if (dnsServers.size == 1) {
            return sendSingleUdpQuery(dnsServers[0].first, dnsServers[0].second, query)
        }

        val winner = AtomicReference<ByteArray?>(null)
        val winnerLatch = CountDownLatch(1)
        val completionLatch = CountDownLatch(dnsServers.size)
        val sockets = Collections.synchronizedList(mutableListOf<DatagramSocket>())

        for ((host, port) in dnsServers) {
            try {
                dnsExecutor.execute {
                    var sock: DatagramSocket? = null
                    try {
                        sock = DatagramSocket()
                        sockets.add(sock)
                        vpnService.protect(sock)
                        sock.soTimeout = 2800
                        val addr = InetAddress.getByName(host)
                        sock.send(DatagramPacket(query, query.size, addr, port))

                        val respBuf = ByteArray(4096)
                        val respPacket = DatagramPacket(respBuf, respBuf.size)
                        sock.receive(respPacket)
                        if (respPacket.length >= 12) {
                            val bytes = respBuf.copyOf(respPacket.length)
                            if (winner.compareAndSet(null, bytes)) {
                                winnerLatch.countDown()
                            }
                        }
                    } catch (_: Exception) {
                    } finally {
                        try {
                            sock?.close()
                        } catch (_: Exception) {
                        }
                        completionLatch.countDown()
                        if (completionLatch.count == 0L) {
                            winnerLatch.countDown()
                        }
                    }
                }
            } catch (_: Exception) {
                completionLatch.countDown()
            }
        }

        try {
            winnerLatch.await(3000, TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {
        }

        val result = winner.get()
        if (result != null) {
            synchronized(sockets) {
                for (s in sockets) {
                    try {
                        s.close()
                    } catch (_: Exception) {
                    }
                }
                sockets.clear()
            }
        }
        return result
    }

    private fun sendSingleUdpQuery(host: String, port: Int, query: ByteArray): ByteArray? {
        var socket: DatagramSocket? = null
        return try {
            socket = DatagramSocket()
            vpnService.protect(socket)
            socket.soTimeout = 3000
            val addr = InetAddress.getByName(host)
            socket.send(DatagramPacket(query, query.size, addr, port))
            val respBuf = ByteArray(4096)
            val respPacket = DatagramPacket(respBuf, respBuf.size)
            socket.receive(respPacket)
            if (respPacket.length >= 12) respBuf.copyOf(respPacket.length) else null
        } catch (_: Exception) {
            null
        } finally {
            try {
                socket?.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun forwardOverTcpSequential(query: ByteArray): ByteArray? {
        for ((host, port) in dnsServers) {
            var sock: Socket? = null
            try {
                sock = Socket()
                vpnService.protect(sock)
                sock.soTimeout = 2500
                val addr = InetAddress.getByName(host)
                sock.connect(InetSocketAddress(addr, port), 2000)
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
                socket.soTimeout = 2000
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
