package com.expicko.vpn

import android.net.VpnService
import android.os.ParcelFileDescriptor
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.Socket
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import javax.net.SocketFactory

/**
 * Packet-level IPv4/UDP DNS forwarder over Android VpnService TUN.
 * Supports:
 * 1) DoH (RFC 8484 application/dns-message over VpnService-protected HTTPS socket)
 * 2) Plain UDP DNS Changer (primary + secondary endpoints with custom port, protected UDP socket)
 */
class LocalDnsTunnelLoop(
    private val vpnService: VpnService,
    private val tunPfd: ParcelFileDescriptor,
    private val mode: String, // "DOH" or "DNS"
    private val dohUrl: String?,
    private val dnsServers: List<Pair<String, Int>>
) {
    private val scope = CoroutineScope(Dispatchers.IO)
    private var readJob: Job? = null
    val rxBytes = AtomicLong(0L)
    val txBytes = AtomicLong(0L)

    private val protectedSocketFactory = object : SocketFactory() {
        override fun createSocket(): Socket = Socket().also { vpnService.protect(it) }
        override fun createSocket(host: String?, port: Int): Socket =
            Socket(host, port).also { vpnService.protect(it) }
        override fun createSocket(host: String?, port: Int, localHost: InetAddress?, localPort: Int): Socket =
            Socket(host, port, localHost, localPort).also { vpnService.protect(it) }
        override fun createSocket(host: InetAddress?, port: Int): Socket =
            Socket(host, port).also { vpnService.protect(it) }
        override fun createSocket(address: InetAddress?, port: Int, localAddress: InetAddress?, localPort: Int): Socket =
            Socket(address, port, localAddress, localPort).also { vpnService.protect(it) }
    }

    private val dohClient: OkHttpClient = OkHttpClient.Builder()
        .socketFactory(protectedSocketFactory)
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(4, TimeUnit.SECONDS)
        .build()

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
                if (len <= 0) continue
                val packet = buf.copyOf(len)

                // Check IPv4 header
                if (len < 28) continue
                val version = (packet[0].toInt() ushr 4) and 0xF
                if (version != 4) continue
                val ihl = (packet[0].toInt() and 0xF) * 4
                if (len < ihl + 8) continue
                val protocol = packet[9].toInt() and 0xFF
                if (protocol != 17) continue // UDP only

                val dstPort = ((packet[ihl + 2].toInt() and 0xFF) shl 8) or (packet[ihl + 3].toInt() and 0xFF)
                if (dstPort != 53) continue

                val udpLen = ((packet[ihl + 4].toInt() and 0xFF) shl 8) or (packet[ihl + 5].toInt() and 0xFF)
                if (udpLen < 8 || ihl + udpLen > len) continue
                val dnsQuery = packet.copyOfRange(ihl + 8, ihl + udpLen)
                txBytes.addAndGet(dnsQuery.size.toLong())

                launch {
                    val dnsResp = if (mode == "DOH" && !dohUrl.isNullOrBlank()) {
                        forwardOverDoh(dohUrl, dnsQuery)
                    } else {
                        forwardOverUdp(dnsQuery)
                    }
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
            }
        }
    }

    fun stop() {
        readJob?.cancel()
        readJob = null
    }

    private fun forwardOverDoh(url: String, query: ByteArray): ByteArray? {
        return try {
            val req = Request.Builder()
                .url(url)
                .post(query.toRequestBody("application/dns-message".toMediaType()))
                .header("Accept", "application/dns-message")
                .build()
            dohClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                resp.body?.bytes()
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun forwardOverUdp(query: ByteArray): ByteArray? {
        for ((host, port) in dnsServers) {
            var socket: DatagramSocket? = null
            try {
                socket = DatagramSocket()
                vpnService.protect(socket)
                socket.soTimeout = 2500
                val addr = InetAddress.getByName(host)
                val reqPacket = DatagramPacket(query, query.size, addr, port)
                socket.send(reqPacket)

                val respBuf = ByteArray(4096)
                val respPacket = DatagramPacket(respBuf, respBuf.size)
                socket.receive(respPacket)
                return respBuf.copyOf(respPacket.length)
            } catch (_: Exception) {
                // Try next fallback server
            } finally {
                try {
                    socket?.close()
                } catch (_: Exception) {
                }
            }
        }
        return null
    }

    private fun buildIpv4UdpReply(reqPacket: ByteArray, reqIhl: Int, payload: ByteArray): ByteArray {
        val ipHeaderLen = 20
        val udpLen = 8 + payload.size
        val totalLen = ipHeaderLen + udpLen
        val out = ByteArray(totalLen)

        // IPv4 Header
        out[0] = 0x45.toByte() // Version 4, IHL 5 (20 bytes)
        out[1] = 0x00
        out[2] = ((totalLen ushr 8) and 0xFF).toByte()
        out[3] = (totalLen and 0xFF).toByte()
        out[4] = 0x00
        out[5] = 0x00
        out[6] = 0x40.toByte() // Don't fragment
        out[7] = 0x00
        out[8] = 64.toByte()   // TTL
        out[9] = 17.toByte()   // UDP

        // Swap Source IP (12..15) and Dest IP (16..19)
        System.arraycopy(reqPacket, 16, out, 12, 4)
        System.arraycopy(reqPacket, 12, out, 16, 4)

        // IPv4 Header Checksum
        var ipSum = 0
        for (i in 0 until 20 step 2) {
            val word = ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
            ipSum += word
        }
        while ((ipSum ushr 16) != 0) {
            ipSum = (ipSum and 0xFFFF) + (ipSum ushr 16)
        }
        val ipCsum = ipSum.inv() and 0xFFFF
        out[10] = ((ipCsum ushr 8) and 0xFF).toByte()
        out[11] = (ipCsum and 0xFF).toByte()

        // UDP Header (swap src & dst ports)
        out[20] = reqPacket[reqIhl + 2]
        out[21] = reqPacket[reqIhl + 3]
        out[22] = reqPacket[reqIhl]
        out[23] = reqPacket[reqIhl + 1]
        out[24] = ((udpLen ushr 8) and 0xFF).toByte()
        out[25] = (udpLen and 0xFF).toByte()
        // UDP checksum optional (0x0000) over IPv4, or compute full checksum
        out[26] = 0x00
        out[27] = 0x00

        System.arraycopy(payload, 0, out, 28, payload.size)

        // Compute UDP Checksum with IPv4 pseudo-header
        var udpSum = 0
        for (i in 12 until 20 step 2) {
            udpSum += ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
        }
        udpSum += 17 // Protocol UDP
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
}
