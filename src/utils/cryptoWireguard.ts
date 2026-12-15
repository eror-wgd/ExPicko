// RFC 7748 X25519 / Curve25519 WireGuard Keypair Generator
const P = (1n << 255n) - 19n;
const A24 = 121665n;

function modP(x: bigint): bigint {
  const r = x % P;
  return r >= 0n ? r : r + P;
}

function powP(base: bigint, exp: bigint): bigint {
  let result = 1n;
  let b = modP(base);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = modP(result * b);
    b = modP(b * b);
    e >>= 1n;
  }
  return result;
}

function invP(x: bigint): bigint {
  return powP(x, P - 2n);
}

function decodeLittleEndian(bytes: Uint8Array): bigint {
  let r = 0n;
  for (let i = 31; i >= 0; i--) {
    r = (r << 8n) | BigInt(bytes[i]);
  }
  return r;
}

function encodeLittleEndian(n: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let v = modP(n);
  for (let i = 0; i < 32; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function clampScalar(bytes: Uint8Array): Uint8Array {
  const k = new Uint8Array(bytes);
  k[0] &= 248;
  k[31] &= 127;
  k[31] |= 64;
  return k;
}

function x25519(scalarBytes: Uint8Array, uBytes: Uint8Array): Uint8Array {
  const clamped = clampScalar(scalarBytes);
  const k = decodeLittleEndian(clamped);

  const uCopy = new Uint8Array(uBytes);
  uCopy[31] &= 127;
  const x1 = decodeLittleEndian(uCopy) % (1n << 255n);

  let x2 = 1n;
  let z2 = 0n;
  let x3 = x1;
  let z3 = 1n;
  let swap = 0n;

  for (let t = 254; t >= 0; t--) {
    const kt = (k >> BigInt(t)) & 1n;
    swap ^= kt;
    if (swap === 1n) {
      [x2, x3] = [x3, x2];
      [z2, z3] = [z3, z2];
    }
    swap = kt;

    const A = modP(x2 + z2);
    const AA = modP(A * A);
    const B = modP(x2 - z2);
    const BB = modP(B * B);
    const E = modP(AA - BB);
    const C = modP(x3 + z3);
    const D = modP(x3 - z3);
    const DA = modP(D * A);
    const CB = modP(C * B);
    const dacb = modP(DA + CB);
    const dacbSub = modP(DA - CB);

    x3 = modP(dacb * dacb);
    z3 = modP(x1 * modP(dacbSub * dacbSub));
    x2 = modP(AA * BB);
    z2 = modP(E * modP(AA + modP(A24 * E)));
  }

  if (swap === 1n) {
    [x2, x3] = [x3, x2];
    [z2, z3] = [z3, z2];
  }

  const res = modP(x2 * invP(z2));
  return encodeLittleEndian(res);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const binary = atob(b64.trim());
    if (binary.length !== 32) return null;
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function deriveWireGuardPublicKey(privateKeyB64: string): string | null {
  const privBytes = base64ToBytes(privateKeyB64);
  if (!privBytes) return null;
  const basepoint = new Uint8Array(32);
  basepoint[0] = 9;
  const pubBytes = x25519(privBytes, basepoint);
  return bytesToBase64(pubBytes);
}

export function generateWireGuardKeypair(): {privateKey: string; publicKey: string} {
  const randomBytes = new Uint8Array(32);
  crypto.getRandomValues(randomBytes);
  const clamped = clampScalar(randomBytes);
  const privateKey = bytesToBase64(clamped);
  const basepoint = new Uint8Array(32);
  basepoint[0] = 9;
  const publicKey = bytesToBase64(x25519(clamped, basepoint));
  return {privateKey, publicKey};
}
