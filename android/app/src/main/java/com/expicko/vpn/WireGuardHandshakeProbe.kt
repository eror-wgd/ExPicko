package com.expicko.vpn

import android.util.Base64
import org.json.JSONObject
import java.math.BigInteger
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Pure-Kotlin WireGuard Noise_IKpsk2 Type 1 Handshake Initiation probe.
 * Measures real WireGuard UDP peer RTT without invoking Go/Xray Libv2ray in the UI process,
 * completely eliminating Go runtime panics during WireGuard ping.
 */
object WireGuardHandshakeProbe {

    private val rng = SecureRandom()

    private val P: BigInteger = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19))
    private val A24: BigInteger = BigInteger.valueOf(121665)
    private val BASEPOINT = ByteArray(32).apply { this[0] = 9 }
    private val ZERO_NONCE = ByteArray(12)

    private val CONSTRUCTION = "Noise_IKpsk2_25519_ChaChaPoly_BLAKE2s".toByteArray(Charsets.US_ASCII)
    private val IDENTIFIER = "WireGuard v1 zx2c4 Jason@zx2c4.com".toByteArray(Charsets.US_ASCII)
    private val LABEL_MAC1 = "mac1----".toByteArray(Charsets.US_ASCII)

    private val BLAKE2S_IV = intArrayOf(
        0x6A09E667,
        0xBB67AE85.toInt(),
        0x3C6EF372,
        0xA54FF53A.toInt(),
        0x510E527F,
        0x9B05688C.toInt(),
        0x1F83D9AB,
        0x5BE0CD19
    )

    private val BLAKE2S_SIGMA = arrayOf(
        intArrayOf(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15),
        intArrayOf(14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3),
        intArrayOf(11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4),
        intArrayOf(7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8),
        intArrayOf(9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13),
        intArrayOf(2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9),
        intArrayOf(12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11),
        intArrayOf(13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10),
        intArrayOf(6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5),
        intArrayOf(10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0)
    )

    fun pingPeer(rawConf: String, timeoutMs: Int = 1400): Long? {
        return try {
            val parsed = WireGuardManager.parseConf(rawConf)
            val privBytes = decodeKey32(parsed.privateKey) ?: return null
            val staticPub = x25519(privBytes, BASEPOINT)

            for (peer in parsed.peers) {
                val peerPub = decodeKey32(peer.publicKey) ?: continue
                val (rawHost, port) = NetworkProbe.parseHostPort(peer.endpoint, "", 0)
                if (rawHost.isBlank() || port !in 1..65535) continue

                val targetAddr = try {
                    InetAddress.getByName(rawHost)
                } catch (_: Throwable) {
                    null
                } ?: continue

                val packet = buildInitiationPacket(
                    staticPriv = privBytes,
                    staticPub = staticPub,
                    peerPub = peerPub,
                    reserved = parsed.reserved
                ) ?: continue

                val rtt = sendAndAwaitHandshakeReply(targetAddr, port, packet, timeoutMs)
                if (rtt != null) return rtt
            }
            null
        } catch (_: Throwable) {
            null
        }
    }

    private fun findWireGuardOutboundSettings(rawJson: String): JSONObject? {
        return try {
            val trimmed = rawJson.trim()
            if (!trimmed.startsWith("{")) return null
            val root = JSONObject(trimmed)
            val outbounds = root.optJSONArray("outbounds")
            if (outbounds != null) {
                for (i in 0 until outbounds.length()) {
                    val ob = outbounds.optJSONObject(i) ?: continue
                    if (ob.optString("protocol").trim().equals("wireguard", ignoreCase = true)) {
                        return ob.optJSONObject("settings")
                    }
                }
            }
            if (root.optString("protocol").trim().equals("wireguard", ignoreCase = true)) {
                return root.optJSONObject("settings")
            }
            null
        } catch (_: Throwable) {
            null
        }
    }

    fun isWireGuardJson(rawJson: String): Boolean {
        return findWireGuardOutboundSettings(rawJson) != null
    }

    fun pingJsonWireGuard(rawJson: String, timeoutMs: Int = 1500): Long? {
        return try {
            val settings = findWireGuardOutboundSettings(rawJson) ?: return null
            val privStr = settings.optString("secretKey").ifBlank { settings.optString("privateKey") }
            val privBytes = decodeKey32(privStr) ?: return null
            val staticPub = x25519(privBytes, BASEPOINT)

            val reservedArr = settings.optJSONArray("reserved")
            val reserved = if (reservedArr != null && reservedArr.length() == 3) {
                listOf(
                    reservedArr.optInt(0, 0),
                    reservedArr.optInt(1, 0),
                    reservedArr.optInt(2, 0)
                )
            } else {
                null
            }

            val peers = settings.optJSONArray("peers") ?: return null
            for (i in 0 until peers.length()) {
                val peer = peers.optJSONObject(i) ?: continue
                val pubStr = peer.optString("publicKey").ifBlank { peer.optString("PublicKey") }
                val peerPub = decodeKey32(pubStr) ?: continue
                val endpoint = peer.optString("endpoint").ifBlank { peer.optString("Endpoint") }
                val (rawHost, port) = NetworkProbe.parseHostPort(endpoint, "", 0)
                if (rawHost.isBlank() || port !in 1..65535) continue

                val targetAddr = try {
                    InetAddress.getByName(rawHost)
                } catch (_: Throwable) {
                    null
                } ?: continue

                val packet = buildInitiationPacket(
                    staticPriv = privBytes,
                    staticPub = staticPub,
                    peerPub = peerPub,
                    reserved = reserved
                ) ?: continue

                val rtt = sendAndAwaitHandshakeReply(targetAddr, port, packet, timeoutMs)
                if (rtt != null) return rtt
            }
            null
        } catch (_: Throwable) {
            null
        }
    }

    private fun sendAndAwaitHandshakeReply(
        addr: InetAddress,
        port: Int,
        packet: ByteArray,
        timeoutMs: Int
    ): Long? {
        return try {
            DatagramSocket().use { sock ->
                sock.soTimeout = timeoutMs
                val start = System.nanoTime()
                sock.send(DatagramPacket(packet, packet.size, addr, port))
                val resp = ByteArray(256)
                val pkt = DatagramPacket(resp, resp.size)
                sock.receive(pkt)
                if (pkt.length < 64) return null
                val msgType = resp[0].toInt() and 0xFF
                if (msgType != 0x02 && msgType != 0x03) return null
                maxOf(1L, (System.nanoTime() - start) / 1_000_000L)
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun buildInitiationPacket(
        staticPriv: ByteArray,
        staticPub: ByteArray,
        peerPub: ByteArray,
        reserved: List<Int>?
    ): ByteArray? {
        return try {
            val msg = ByteArray(148)
            msg[0] = 0x01
            if (reserved != null && reserved.size == 3) {
                msg[1] = (reserved[0] and 0xFF).toByte()
                msg[2] = (reserved[1] and 0xFF).toByte()
                msg[3] = (reserved[2] and 0xFF).toByte()
            }
            val senderIdx = ByteArray(4)
            rng.nextBytes(senderIdx)
            System.arraycopy(senderIdx, 0, msg, 4, 4)

            var c = blake2s(CONSTRUCTION)
            var h = blake2s(c + IDENTIFIER)
            h = blake2s(h + peerPub)

            val ePriv = ByteArray(32)
            rng.nextBytes(ePriv)
            clampScalarInPlace(ePriv)
            val ePub = x25519(ePriv, BASEPOINT)
            System.arraycopy(ePub, 0, msg, 8, 32)

            c = kdf1(c, ePub)
            h = blake2s(h + ePub)

            val ss1 = x25519(ePriv, peerPub)
            val (c2, key1) = kdf2(c, ss1)
            c = c2

            val encStatic = aeadChaCha20Poly1305Encrypt(key1, ZERO_NONCE, staticPub, h) ?: return null
            if (encStatic.size != 48) return null
            System.arraycopy(encStatic, 0, msg, 40, 48)
            h = blake2s(h + encStatic)

            val ss2 = x25519(staticPriv, peerPub)
            val (_, key2) = kdf2(c, ss2)

            val tai64n = buildTai64n()
            val encTs = aeadChaCha20Poly1305Encrypt(key2, ZERO_NONCE, tai64n, h) ?: return null
            if (encTs.size != 28) return null
            System.arraycopy(encTs, 0, msg, 88, 28)

            val macKey = blake2s(LABEL_MAC1 + peerPub)
            val mac1 = blake2s(msg.copyOfRange(0, 116), key = macKey, outLen = 16)
            System.arraycopy(mac1, 0, msg, 116, 16)
            // msg[132..147] remains zero (mac2)
            msg
        } catch (_: Throwable) {
            null
        }
    }

    private fun buildTai64n(): ByteArray {
        val nowMs = System.currentTimeMillis()
        val secs = 4611686018427387914L + (nowMs / 1000L)
        val nanos = ((nowMs % 1000L) * 1_000_000L).toInt()
        val out = ByteArray(12)
        for (i in 0 until 8) {
            out[i] = ((secs ushr ((7 - i) * 8)) and 0xFFL).toByte()
        }
        for (i in 0 until 4) {
            out[8 + i] = ((nanos ushr ((3 - i) * 8)) and 0xFF).toByte()
        }
        return out
    }

    private fun aeadChaCha20Poly1305Encrypt(
        key: ByteArray,
        nonce: ByteArray,
        plaintext: ByteArray,
        aad: ByteArray
    ): ByteArray? {
        return try {
            val cipher = Cipher.getInstance("ChaCha20-Poly1305")
            cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "ChaCha20"), IvParameterSpec(nonce))
            cipher.updateAAD(aad)
            cipher.doFinal(plaintext)
        } catch (_: Throwable) {
            null
        }
    }

    private fun decodeKey32(raw: String): ByteArray? {
        val clean = raw.replace("\\s".toRegex(), "")
        if (clean.isEmpty()) return null
        val normalized = clean.replace('-', '+').replace('_', '/')
        val padded = when (normalized.length % 4) {
            2 -> "$normalized=="
            3 -> "$normalized="
            else -> normalized
        }
        return try {
            val decoded = Base64.decode(padded, Base64.DEFAULT)
            if (decoded.size == 32) decoded else null
        } catch (_: Throwable) {
            null
        }
    }

    private fun clampScalarInPlace(k: ByteArray) {
        k[0] = (k[0].toInt() and 248).toByte()
        k[31] = (k[31].toInt() and 127).toByte()
        k[31] = (k[31].toInt() or 64).toByte()
    }

    private fun modP(x: BigInteger): BigInteger {
        val r = x.mod(P)
        return if (r.signum() >= 0) r else r.add(P)
    }

    private fun decodeLittleEndian(bytes: ByteArray): BigInteger {
        val rev = ByteArray(33)
        for (i in 0 until 32) {
            rev[32 - i] = bytes[i]
        }
        return BigInteger(1, rev)
    }

    private fun encodeLittleEndian(n: BigInteger): ByteArray {
        val out = ByteArray(32)
        var v = modP(n)
        for (i in 0 until 32) {
            out[i] = v.and(BigInteger.valueOf(0xFF)).toInt().toByte()
            v = v.shiftRight(8)
        }
        return out
    }

    private fun x25519(scalarBytes: ByteArray, uBytes: ByteArray): ByteArray {
        val clamped = scalarBytes.copyOf()
        clampScalarInPlace(clamped)
        val k = decodeLittleEndian(clamped)

        val uCopy = uBytes.copyOf()
        uCopy[31] = (uCopy[31].toInt() and 127).toByte()
        val x1 = decodeLittleEndian(uCopy).mod(BigInteger.ONE.shiftLeft(255))

        var x2 = BigInteger.ONE
        var z2 = BigInteger.ZERO
        var x3 = x1
        var z3 = BigInteger.ONE
        var swap = 0

        for (t in 254 downTo 0) {
            val kt = if (k.testBit(t)) 1 else 0
            swap = swap xor kt
            if (swap == 1) {
                val tx = x2; x2 = x3; x3 = tx
                val tz = z2; z2 = z3; z3 = tz
            }
            swap = kt

            val a = modP(x2.add(z2))
            val aa = modP(a.multiply(a))
            val b = modP(x2.subtract(z2))
            val bb = modP(b.multiply(b))
            val e = modP(aa.subtract(bb))
            val c = modP(x3.add(z3))
            val d = modP(x3.subtract(z3))
            val da = modP(d.multiply(a))
            val cb = modP(c.multiply(b))
            val dacb = modP(da.add(cb))
            val dacbSub = modP(da.subtract(cb))

            x3 = modP(dacb.multiply(dacb))
            z3 = modP(x1.multiply(modP(dacbSub.multiply(dacbSub))))
            x2 = modP(aa.multiply(bb))
            z2 = modP(e.multiply(modP(aa.add(modP(A24.multiply(e))))))
        }

        if (swap == 1) {
            val tx = x2; x2 = x3; x3 = tx
            val tz = z2; z2 = z3; z3 = tz
        }

        val res = modP(x2.multiply(z2.modPow(P.subtract(BigInteger.TWO), P)))
        return encodeLittleEndian(res)
    }

    private fun kdf1(key: ByteArray, input: ByteArray): ByteArray {
        val prk = hmacBlake2s(key, input)
        return hmacBlake2s(prk, byteArrayOf(0x01))
    }

    private fun kdf2(key: ByteArray, input: ByteArray): Pair<ByteArray, ByteArray> {
        val prk = hmacBlake2s(key, input)
        val t1 = hmacBlake2s(prk, byteArrayOf(0x01))
        val t2 = hmacBlake2s(prk, t1 + byteArrayOf(0x02))
        return Pair(t1, t2)
    }

    private fun hmacBlake2s(key: ByteArray, data: ByteArray): ByteArray {
        val normKey = if (key.size > 64) blake2s(key) else key
        val ipad = ByteArray(64) { 0x36 }
        val opad = ByteArray(64) { 0x5C }
        for (i in normKey.indices) {
            ipad[i] = (ipad[i].toInt() xor (normKey[i].toInt() and 0xFF)).toByte()
            opad[i] = (opad[i].toInt() xor (normKey[i].toInt() and 0xFF)).toByte()
        }
        val inner = blake2s(ipad + data)
        return blake2s(opad + inner)
    }

    private fun blake2s(input: ByteArray, key: ByteArray = ByteArray(0), outLen: Int = 32): ByteArray {
        val h = BLAKE2S_IV.copyOf()
        h[0] = h[0] xor (0x01010000 or (key.size shl 8) or outLen)

        var totalBytes = 0L
        val block = ByteArray(64)

        fun compress(blk: ByteArray, isLast: Boolean) {
            val v = IntArray(16)
            for (i in 0 until 8) {
                v[i] = h[i]
                v[i + 8] = BLAKE2S_IV[i]
            }
            v[12] = v[12] xor totalBytes.toInt()
            v[13] = v[13] xor (totalBytes ushr 32).toInt()
            if (isLast) v[14] = v[14].inv()

            val m = IntArray(16)
            for (i in 0 until 16) {
                val off = i * 4
                m[i] = (blk[off].toInt() and 0xFF) or
                    ((blk[off + 1].toInt() and 0xFF) shl 8) or
                    ((blk[off + 2].toInt() and 0xFF) shl 16) or
                    ((blk[off + 3].toInt() and 0xFF) shl 24)
            }

            fun mix(a: Int, b: Int, c: Int, d: Int, x: Int, y: Int) {
                v[a] = v[a] + v[b] + x
                v[d] = Integer.rotateRight(v[d] xor v[a], 16)
                v[c] = v[c] + v[d]
                v[b] = Integer.rotateRight(v[b] xor v[c], 12)
                v[a] = v[a] + v[b] + y
                v[d] = Integer.rotateRight(v[d] xor v[a], 8)
                v[c] = v[c] + v[d]
                v[b] = Integer.rotateRight(v[b] xor v[c], 7)
            }

            for (r in 0 until 10) {
                val s = BLAKE2S_SIGMA[r]
                mix(0, 4, 8, 12, m[s[0]], m[s[1]])
                mix(1, 5, 9, 13, m[s[2]], m[s[3]])
                mix(2, 6, 10, 14, m[s[4]], m[s[5]])
                mix(3, 7, 11, 15, m[s[6]], m[s[7]])
                mix(0, 5, 10, 15, m[s[8]], m[s[9]])
                mix(1, 6, 11, 12, m[s[10]], m[s[11]])
                mix(2, 7, 8, 13, m[s[12]], m[s[13]])
                mix(3, 4, 9, 14, m[s[14]], m[s[15]])
            }

            for (i in 0 until 8) {
                h[i] = h[i] xor v[i] xor v[i + 8]
            }
        }

        if (key.isNotEmpty()) {
            block.fill(0)
            System.arraycopy(key, 0, block, 0, minOf(key.size, 64))
            totalBytes += 64L
            if (input.isEmpty()) {
                compress(block, isLast = true)
            } else {
                compress(block, isLast = false)
            }
        }

        if (input.isEmpty() && key.isEmpty()) {
            block.fill(0)
            compress(block, isLast = true)
        } else if (input.isNotEmpty()) {
            var offset = 0
            while (offset + 64 < input.size) {
                System.arraycopy(input, offset, block, 0, 64)
                totalBytes += 64L
                compress(block, isLast = false)
                offset += 64
            }
            val rem = input.size - offset
            block.fill(0)
            System.arraycopy(input, offset, block, 0, rem)
            totalBytes += rem.toLong()
            compress(block, isLast = true)
        }

        val out = ByteArray(outLen)
        for (i in 0 until outLen) {
            out[i] = ((h[i / 4] ushr ((i % 4) * 8)) and 0xFF).toByte()
        }
        return out
    }
}
