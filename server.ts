import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import net from 'net';
import dgram from 'dgram';
import dns from 'dns/promises';
import {fileURLToPath} from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

function isPrivateOrMetadataIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === 'localhost' || clean === '::1' || clean === '0.0.0.0' || clean === '::') {
    return true;
  }
  // Block link-local / cloud metadata 169.254.0.0/16 and loopback 127.0.0.0/8
  if (clean.startsWith('127.') || clean.startsWith('169.254.') || clean.startsWith('0.')) {
    return true;
  }
  if (clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
    return true;
  }
  return false;
}

function isStrictPrivateIpForHttp(ip: string): boolean {
  if (isPrivateOrMetadataIp(ip)) return true;
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts.every((n) => !Number.isNaN(n))) {
    if (parts[0] === 10) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }
  return false;
}

async function resolvePublicHttpHost(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Unsupported URL protocol');
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isStrictPrivateIpForHttp(hostname)) {
    throw new Error('Blocked host');
  }
  try {
    const resolved = await dns.lookup(hostname);
    if (isStrictPrivateIpForHttp(resolved.address)) {
      throw new Error('Blocked resolved host');
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Blocked')) {
      throw err;
    }
    // Let fetch handle DNS errors normally
  }
  return parsed;
}

function tcpPing(host: string, port: number, timeoutMs = 2500): Promise<number | null> {
  return new Promise((resolve) => {
    const cleanHost = host.replace(/^\[|\]$/g, '');
    if (!cleanHost || isPrivateOrMetadataIp(cleanHost) || port < 1 || port > 65535) {
      resolve(null);
      return;
    }
    const start = performance.now();
    const socket = new net.Socket();
    let settled = false;

    const done = (result: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      done(Math.max(1, Math.round(performance.now() - start)));
    });
    socket.once('timeout', () => done(null));
    socket.once('error', () => done(null));
    socket.connect(port, cleanHost);
  });
}

function udpDnsPing(host: string, port = 53, timeoutMs = 2200): Promise<number | null> {
  return new Promise((resolve) => {
    const cleanHost = host.replace(/^\[|\]$/g, '');
    if (!cleanHost || isPrivateOrMetadataIp(cleanHost) || port < 1 || port > 65535) {
      resolve(null);
      return;
    }
    const isV6 = net.isIPv6(cleanHost);
    const socket = dgram.createSocket(isV6 ? 'udp6' : 'udp4');
    let settled = false;

    // Minimal DNS query packet for "." (root) A record
    const packet = Buffer.from([
      0x12, 0x34, // ID
      0x01, 0x00, // Standard query with recursion desired
      0x00, 0x01, // QDCOUNT = 1
      0x00, 0x00, // ANCOUNT = 0
      0x00, 0x00, // NSCOUNT = 0
      0x00, 0x00, // ARCOUNT = 0
      0x00,       // Root domain
      0x00, 0x01, // QTYPE = A
      0x00, 0x01, // QCLASS = IN
    ]);

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { socket.close(); } catch {}
        resolve(null);
      }
    }, timeoutMs);

    const start = performance.now();
    socket.once('message', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        try { socket.close(); } catch {}
        resolve(Math.max(1, Math.round(performance.now() - start)));
      }
    });
    socket.once('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        try { socket.close(); } catch {}
        resolve(null);
      }
    });

    try {
      socket.send(packet, port, cleanHost);
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        try { socket.close(); } catch {}
        resolve(null);
      }
    }
  });
}

async function dohPing(dohUrl: string, timeoutMs = 3000): Promise<number | null> {
  try {
    const url = await resolvePublicHttpHost(dohUrl);
    if (url.protocol !== 'https:') return null;
    const dnsQuery = Buffer.from([
      0xab, 0xcd, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x07, 0x65, 0x78, 0x61, 0x6d, 0x70, 0x6c, 0x65, 0x03, 0x63, 0x6f, 0x6d,
      0x00, 0x00, 0x01, 0x00, 0x01,
    ]);
    const b64url = dnsQuery.toString('base64url');
    const target = new URL(url.toString());
    target.searchParams.set('dns', b64url);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const start = performance.now();
    const res = await fetch(target.toString(), {
      method: 'GET',
      headers: {Accept: 'application/dns-message'},
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok && res.status >= 500) {
      return null;
    }
    return Math.max(1, Math.round(performance.now() - start));
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({limit: '1mb'}));

  app.post('/api/fetch-subscription', async (req, res) => {
    try {
      const {url} = req.body as {url?: unknown};
      if (typeof url !== 'string' || !url.trim()) {
        res.status(400).json({error: 'Invalid URL'});
        return;
      }
      const target = await resolvePublicHttpHost(url.trim());
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const response = await fetch(target.toString(), {
        headers: {
          'User-Agent': 'v2rayNG/1.9.16',
          Accept: '*/*',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!response.ok) {
        res.status(502).json({error: `Upstream returned ${response.status}`});
        return;
      }
      const content = await response.text();
      const userinfo = response.headers.get('subscription-userinfo') || '';
      const profileTitle = response.headers.get('profile-title') || '';
      res.json({content, userinfo, profileTitle});
    } catch {
      res.status(500).json({error: 'Failed to fetch subscription'});
    }
  });

  app.post('/api/ping', async (req, res) => {
    try {
      const {host, port, mode, dohUrl, dnsFallbackHost, dnsFallbackPort, dnsEndpoints} = req.body as {
        host?: unknown;
        port?: unknown;
        mode?: unknown;
        dohUrl?: unknown;
        dnsFallbackHost?: unknown;
        dnsFallbackPort?: unknown;
        dnsEndpoints?: unknown;
      };

      if (mode === 'doh' && typeof dohUrl === 'string') {
        const latencyMs = await dohPing(dohUrl.trim());
        res.json({ok: latencyMs !== null, latencyMs, usedDnsFallback: false});
        return;
      }

      if (mode === 'dns') {
        const list = Array.isArray(dnsEndpoints)
          ? dnsEndpoints.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          : [];
        if (list.length === 0 && typeof host === 'string' && host.trim()) {
          const p = typeof port === 'number' && port >= 1 && port <= 65535 ? port : 53;
          list.push(`${host.trim()}:${p}`);
        }
        const results = await Promise.all(
          list.map(async (ep) => {
            const bracket = ep.trim().match(/^\[([^\]]+)\](?::(\d+))?$/);
            let h = ep.trim();
            let p = 53;
            if (bracket) {
              h = bracket[1];
              p = bracket[2] ? parseInt(bracket[2], 10) || 53 : 53;
            } else if (ep.includes(':') && ep.indexOf(':') === ep.lastIndexOf(':')) {
              const idx = ep.lastIndexOf(':');
              h = ep.slice(0, idx);
              p = parseInt(ep.slice(idx + 1), 10) || 53;
            }
            const udp = await udpDnsPing(h, p);
            if (udp !== null) return udp;
            return await tcpPing(h, p);
          })
        );
        const valid = results.filter((ms): ms is number => typeof ms === 'number');
        const latency = valid.length > 0 ? Math.min(...valid) : null;
        res.json({ok: latency !== null, latencyMs: latency, usedDnsFallback: false});
        return;
      }

      if (typeof host !== 'string' || !host.trim()) {
        res.status(400).json({ok: false, latencyMs: null});
        return;
      }

      const numPort = typeof port === 'number' && port >= 1 && port <= 65535 ? port : 443;

      if (mode === 'wireguard') {
        // Test WireGuard server endpoint; if unreachable, fall back to its DNS server as specified
        let latency = await tcpPing(host.trim(), numPort, 1800);
        if (latency !== null) {
          res.json({ok: true, latencyMs: latency, usedDnsFallback: false});
          return;
        }
        const fbHost = typeof dnsFallbackHost === 'string' && dnsFallbackHost.trim() ? dnsFallbackHost.trim() : '9.9.9.9';
        const fbPort = typeof dnsFallbackPort === 'number' && dnsFallbackPort >= 1 && dnsFallbackPort <= 65535 ? dnsFallbackPort : 53;
        let fbLatency = await udpDnsPing(fbHost, fbPort, 2000);
        if (fbLatency === null) {
          fbLatency = await tcpPing(fbHost, fbPort, 2000);
        }
        res.json({ok: fbLatency !== null, latencyMs: fbLatency, usedDnsFallback: fbLatency !== null});
        return;
      }

      const latency = await tcpPing(host.trim(), numPort);
      res.json({ok: latency !== null, latencyMs: latency, usedDnsFallback: false});
    } catch {
      res.status(500).json({ok: false, latencyMs: null});
    }
  });

  app.post('/api/geoip', async (req, res) => {
    try {
      const {hosts} = req.body as {hosts?: unknown};
      if (!Array.isArray(hosts)) {
        res.status(400).json({results: {}});
        return;
      }
      const unique = [
        ...new Set(hosts.filter((h): h is string => typeof h === 'string' && h.trim().length > 0)),
      ].slice(0, 120);
      const results: Record<string, string> = {};
      const hostToIp = new Map<string, string>();
      const uniqueIps = new Set<string>();

      await Promise.all(
        unique.map(async (host) => {
          const clean = host.replace(/^\[|\]$/g, '').trim();
          if (isStrictPrivateIpForHttp(clean)) return;
          try {
            let targetIp = clean;
            if (!net.isIP(clean)) {
              const lookedUp = await dns.lookup(clean);
              targetIp = lookedUp.address;
            }
            if (isStrictPrivateIpForHttp(targetIp)) return;
            hostToIp.set(host, targetIp);
            uniqueIps.add(targetIp);
          } catch {
            // Ignore unresolvable hosts
          }
        })
      );

      const ipList = [...uniqueIps];
      const ipToCountry = new Map<string, string>();
      for (let i = 0; i < ipList.length; i += 100) {
        const chunk = ipList.slice(i, i + 100);
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          const r = await fetch('http://ip-api.com/batch?fields=query,status,countryCode', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(chunk),
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (r.ok) {
            const arr = (await r.json()) as Array<{
              query?: string;
              status?: string;
              countryCode?: string;
            }>;
            for (const item of arr) {
              if (item.status === 'success' && item.query && item.countryCode) {
                ipToCountry.set(item.query, item.countryCode.toUpperCase());
              }
            }
          }
        } catch {
          // Ignore batch lookup failures
        }
      }

      for (const [host, ip] of hostToIp.entries()) {
        const cc = ipToCountry.get(ip);
        if (cc) results[host] = cc;
      }

      res.json({results});
    } catch {
      res.json({results: {}});
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : {server: httpServer},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ExPickoVPN server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
