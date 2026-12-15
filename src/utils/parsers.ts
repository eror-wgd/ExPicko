import type {DnsData, VpnConfig, WireGuardData, WireGuardPeer} from '../types/vpn.ts';
import {normalizeCountryCode} from './countries.ts';
import {deriveWireGuardPublicKey} from './cryptoWireguard.ts';

export type ParseResult =
  | {ok: true; configs: VpnConfig[]; needsDohName?: {dohUrl: string}; needsSubscriptionName?: {url: string}}
  | {ok: false; error: 'INVALID_FORMAT'};

function makeId(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function normalizeDnsEndpoint(raw: string, forceIpv6 = false): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Bracketed IPv6 e.g. [2620:fe::fe]:53 or [2620:fe::fe]53 or [2620:fe::fe]
  const bracketMatch = trimmed.match(/^\[([^\]]+)\](?::?(\d{1,5}))?$/);
  if (bracketMatch) {
    const ip = bracketMatch[1].trim();
    const port = bracketMatch[2] ? parseInt(bracketMatch[2], 10) : 53;
    const validPort = port >= 1 && port <= 65535 ? port : 53;
    return `[${ip}]:${validPort}`;
  }

  // Bare IPv6 without brackets (contains >= 2 colons)
  const colonCount = (trimmed.match(/:/g) || []).length;
  if (colonCount >= 2 || forceIpv6) {
    return `[${trimmed}]:53`;
  }

  // IPv4 or domain with optional :port
  const parts = trimmed.split(':');
  if (parts.length === 2 && /^\d{1,5}$/.test(parts[1].trim())) {
    const port = parseInt(parts[1].trim(), 10);
    const validPort = port >= 1 && port <= 65535 ? port : 53;
    return `${parts[0].trim()}:${validPort}`;
  }

  return `${trimmed}:53`;
}

export function extractHostPortFromDns(endpoint: string): {host: string; port: number} {
  const trimmed = endpoint.trim();
  const bracket = trimmed.match(/^\[([^\]]+)\]:(\d+)$/);
  if (bracket) {
    return {host: bracket[1], port: parseInt(bracket[2], 10) || 53};
  }
  const idx = trimmed.lastIndexOf(':');
  if (idx > 0) {
    const port = parseInt(trimmed.slice(idx + 1), 10);
    if (!Number.isNaN(port)) {
      return {host: trimmed.slice(0, idx), port};
    }
  }
  return {host: trimmed, port: 53};
}

export function serializeWireGuardConfig(countryCode: string, secret: boolean, wg: WireGuardData): string {
  const lines: string[] = [
    `#countery:${countryCode.toUpperCase()}`,
    `#Secret:${secret ? 'ON' : 'OFF'}`,
    '',
    '[Interface]',
    `PrivateKey = ${wg.privateKey}`,
    `Address = ${wg.address}`,
  ];
  if (wg.dns.trim()) lines.push(`DNS = ${wg.dns.trim()}`);
  if (wg.mtu && wg.mtu > 0) lines.push(`MTU = ${wg.mtu}`);

  for (const peer of wg.peers) {
    lines.push('');
    lines.push('[Peer]');
    lines.push(`PublicKey = ${peer.publicKey}`);
    if (peer.presharedKey?.trim()) lines.push(`PresharedKey = ${peer.presharedKey.trim()}`);
    if (peer.allowedIPs.trim()) lines.push(`AllowedIPs = ${peer.allowedIPs.trim()}`);
    if (peer.endpoint.trim()) lines.push(`Endpoint = ${peer.endpoint.trim()}`);
    if (peer.persistentKeepalive && peer.persistentKeepalive > 0) {
      lines.push(`PersistentKeepalive = ${peer.persistentKeepalive}`);
    }
  }
  return lines.join('\n');
}

export function serializeDnsConfig(countryCode: string, secret: boolean, dns: DnsData): string {
  const lines: string[] = [
    `#countery:${countryCode.toUpperCase()}`,
    `#secret:${secret ? 'ON' : 'OFF'}`,
    '',
    `Primary: ${normalizeDnsEndpoint(dns.primary)}`,
  ];
  if (dns.secondary?.trim()) {
    lines.push(`Secondary: ${normalizeDnsEndpoint(dns.secondary)}`);
  }
  if (dns.primaryIpv6?.trim()) {
    lines.push(`PrimaryIPV6: ${normalizeDnsEndpoint(dns.primaryIpv6, true)}`);
  }
  if (dns.secondaryIpv6?.trim()) {
    lines.push(`SecondaryIPV6: ${normalizeDnsEndpoint(dns.secondaryIpv6, true)}`);
  }
  return lines.join('\n');
}

function extractMandatoryHashHeaders(text: string): {countryCode: string; secret: boolean} | null {
  const lines = text.split(/\r?\n/);
  let countryRaw: string | null = null;
  let secretRaw: string | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('#')) continue;
    const countryMatch = trimmed.match(/^#\s*(?:countery|country)\s*[:=]\s*(.+)$/i);
    if (countryMatch && countryMatch[1].trim()) {
      countryRaw = countryMatch[1].trim();
    }
    const secretMatch = trimmed.match(/^#\s*secret\s*[:=]\s*(ON|OFF)\s*$/i);
    if (secretMatch) {
      secretRaw = secretMatch[1].toUpperCase();
    }
  }

  if (!countryRaw || !secretRaw) {
    return null;
  }

  return {
    countryCode: normalizeCountryCode(countryRaw),
    secret: secretRaw === 'ON',
  };
}

export function parseWireGuardText(text: string, customName?: string): ParseResult {
  const headers = extractMandatoryHashHeaders(text);
  if (!headers) {
    return {ok: false, error: 'INVALID_FORMAT'};
  }

  const lines = text.split(/\r?\n/);
  let section: 'none' | 'interface' | 'peer' = 'none';
  let privateKey = '';
  let address = '';
  let dns = '';
  let mtu: number | undefined;
  const peers: WireGuardPeer[] = [];
  let currentPeer: Partial<WireGuardPeer> | null = null;
  let nameFromComment = '';

  const flushPeer = () => {
    if (currentPeer && (currentPeer.publicKey || currentPeer.endpoint)) {
      peers.push({
        publicKey: currentPeer.publicKey || '',
        presharedKey: currentPeer.presharedKey,
        endpoint: currentPeer.endpoint || '',
        allowedIPs: currentPeer.allowedIPs || '0.0.0.0/0, ::/0',
        persistentKeepalive: currentPeer.persistentKeepalive,
      });
    }
    currentPeer = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const nameMatch = line.match(/^#\s*name\s*[:=]\s*(.+)$/i);
      if (nameMatch && nameMatch[1].trim()) {
        nameFromComment = nameMatch[1].trim();
      }
      continue;
    }
    if (/^\[Interface\]$/i.test(line)) {
      flushPeer();
      section = 'interface';
      continue;
    }
    if (/^\[Peer\]$/i.test(line)) {
      flushPeer();
      section = 'peer';
      currentPeer = {};
      continue;
    }

    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim().toLowerCase();
    const val = line.slice(eqIdx + 1).trim();

    if (section === 'interface') {
      if (key === 'privatekey') privateKey = val;
      else if (key === 'address') address = val;
      else if (key === 'dns') dns = val;
      else if (key === 'mtu') {
        const parsedMtu = parseInt(val, 10);
        if (!Number.isNaN(parsedMtu)) mtu = parsedMtu;
      }
    } else if (section === 'peer' && currentPeer) {
      if (key === 'publickey') currentPeer.publicKey = val;
      else if (key === 'presharedkey') currentPeer.presharedKey = val;
      else if (key === 'endpoint') currentPeer.endpoint = val;
      else if (key === 'allowedips') currentPeer.allowedIPs = val;
      else if (key === 'persistentkeepalive') {
        const ka = parseInt(val, 10);
        if (!Number.isNaN(ka)) currentPeer.persistentKeepalive = ka;
      }
    }
  }
  flushPeer();

  if (!privateKey || peers.length === 0 || !peers[0].publicKey) {
    return {ok: false, error: 'INVALID_FORMAT'};
  }

  const firstEndpoint = peers[0].endpoint || '';
  const epMatch = firstEndpoint.match(/^(\[[^\]]+\]|[^:]+):(\d+)$/);
  const host = epMatch ? epMatch[1].replace(/^\[|\]$/g, '') : firstEndpoint || '127.0.0.1';
  const port = epMatch ? parseInt(epMatch[2], 10) || 51820 : 51820;

  const wgData: WireGuardData = {
    privateKey,
    publicKey: deriveWireGuardPublicKey(privateKey) || undefined,
    address: address || '10.0.0.2/32',
    dns: dns || '9.9.9.9',
    mtu,
    peers,
  };

  const finalName = customName?.trim() || nameFromComment || `WireGuard ${headers.countryCode}`;

  return {
    ok: true,
    configs: [
      {
        id: makeId(),
        name: finalName,
        protocol: 'WireGuard',
        category: 'wireguard',
        countryCode: headers.countryCode,
        secret: headers.secret,
        host,
        port,
        rawContent: text,
        wireguard: wgData,
        createdAt: Date.now(),
      },
    ],
  };
}

export function parseDnsText(text: string, customName?: string): ParseResult {
  const headers = extractMandatoryHashHeaders(text);
  if (!headers) {
    return {ok: false, error: 'INVALID_FORMAT'};
  }

  const lines = text.split(/\r?\n/);
  let primary = '';
  let secondary = '';
  let primaryIpv6 = '';
  let secondaryIpv6 = '';
  let nameFromComment = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const nameMatch = line.match(/^#\s*name\s*[:=]\s*(.+)$/i);
      if (nameMatch && nameMatch[1].trim()) {
        nameFromComment = nameMatch[1].trim();
      }
      continue;
    }

    const match = line.match(/^(Primary|Secondary|PrimaryIPV6|SecondaryIPV6)\s*:\s*(.+)$/i);
    if (!match) continue;
    const field = match[1].toLowerCase();
    const val = match[2].trim();
    if (!val) continue;

    if (field === 'primary') primary = normalizeDnsEndpoint(val, false);
    else if (field === 'secondary') secondary = normalizeDnsEndpoint(val, false);
    else if (field === 'primaryipv6') primaryIpv6 = normalizeDnsEndpoint(val, true);
    else if (field === 'secondaryipv6') secondaryIpv6 = normalizeDnsEndpoint(val, true);
  }

  if (!primary) {
    return {ok: false, error: 'INVALID_FORMAT'};
  }

  const {host, port} = extractHostPortFromDns(primary);
  const dnsData: DnsData = {
    primary,
    secondary: secondary || undefined,
    primaryIpv6: primaryIpv6 || undefined,
    secondaryIpv6: secondaryIpv6 || undefined,
  };

  return {
    ok: true,
    configs: [
      {
        id: makeId(),
        name: customName?.trim() || nameFromComment || `DNS ${host}`,
        protocol: 'DNS',
        category: 'dns',
        countryCode: headers.countryCode,
        secret: headers.secret,
        host,
        port,
        rawContent: text,
        dns: dnsData,
        createdAt: Date.now(),
      },
    ],
  };
}

function safeDecodeBase64(input: string): string | null {
  try {
    const normalized = input.trim().replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const binary = atob(normalized + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function parseV2rayUri(line: string, subscriptionId?: string, subscriptionName?: string): VpnConfig | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  try {
    if (trimmed.startsWith('vless://')) {
      const url = new URL(trimmed);
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const port = parseInt(url.port || '443', 10) || 443;
      const remark = decodeURIComponent(url.hash.replace(/^#/, '')).trim() || `${host}:${port}`;
      return {
        id: makeId(),
        name: remark,
        protocol: 'VLESS',
        category: 'v2ray',
        countryCode: 'ZZ',
        countryVerifiedByIp: false,
        secret: false,
        subscriptionId,
        subscriptionName,
        host,
        port,
        rawContent: trimmed,
        createdAt: Date.now(),
      };
    }

    if (trimmed.startsWith('trojan://')) {
      const url = new URL(trimmed);
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const port = parseInt(url.port || '443', 10) || 443;
      const remark = decodeURIComponent(url.hash.replace(/^#/, '')).trim() || `${host}:${port}`;
      return {
        id: makeId(),
        name: remark,
        protocol: 'Trojan',
        category: 'v2ray',
        countryCode: 'ZZ',
        countryVerifiedByIp: false,
        secret: false,
        subscriptionId,
        subscriptionName,
        host,
        port,
        rawContent: trimmed,
        createdAt: Date.now(),
      };
    }

    if (trimmed.startsWith('vmess://')) {
      const encoded = trimmed.slice('vmess://'.length);
      const decoded = safeDecodeBase64(encoded);
      if (!decoded) return null;
      const obj = JSON.parse(decoded) as {add?: string; port?: string | number; ps?: string};
      const host = (obj.add || '').trim();
      const port = typeof obj.port === 'number' ? obj.port : parseInt(String(obj.port || '443'), 10) || 443;
      if (!host) return null;
      const remark = (obj.ps || '').trim() || `${host}:${port}`;
      return {
        id: makeId(),
        name: remark,
        protocol: 'VMess',
        category: 'v2ray',
        countryCode: 'ZZ',
        countryVerifiedByIp: false,
        secret: false,
        subscriptionId,
        subscriptionName,
        host,
        port,
        rawContent: trimmed,
        createdAt: Date.now(),
      };
    }
  } catch {
    return null;
  }

  return null;
}

function extractHostPortFromJsonOutbound(outbound: Record<string, unknown>): {host: string; port: number} | null {
  const settings = outbound.settings;
  if (!settings || typeof settings !== 'object') return null;
  const s = settings as Record<string, unknown>;

  if (Array.isArray(s.vnext) && s.vnext[0] && typeof s.vnext[0] === 'object') {
    const vnext = s.vnext[0] as Record<string, unknown>;
    if (typeof vnext.address === 'string' && vnext.address.trim()) {
      return {
        host: vnext.address.trim(),
        port: typeof vnext.port === 'number' ? vnext.port : parseInt(String(vnext.port || '443'), 10) || 443,
      };
    }
  }

  if (Array.isArray(s.servers) && s.servers[0] && typeof s.servers[0] === 'object') {
    const srv = s.servers[0] as Record<string, unknown>;
    if (typeof srv.address === 'string' && srv.address.trim()) {
      return {
        host: srv.address.trim(),
        port: typeof srv.port === 'number' ? srv.port : parseInt(String(srv.port || '443'), 10) || 443,
      };
    }
  }

  if (typeof s.address === 'string' && s.address.trim()) {
    return {
      host: s.address.trim(),
      port: typeof s.port === 'number' ? s.port : parseInt(String(s.port || '443'), 10) || 443,
    };
  }

  if (typeof s.server === 'string' && s.server.trim()) {
    return {
      host: s.server.trim(),
      port: typeof s.port === 'number' ? s.port : parseInt(String(s.port || '443'), 10) || 443,
    };
  }

  if (Array.isArray(s.peers) && s.peers[0] && typeof s.peers[0] === 'object') {
    const peer = s.peers[0] as Record<string, unknown>;
    if (typeof peer.endpoint === 'string' && peer.endpoint.trim()) {
      const ep = peer.endpoint.trim();
      const bracketMatch = ep.match(/^\[([^\]]+)\](?::(\d+))?$/);
      if (bracketMatch) {
        return {
          host: bracketMatch[1],
          port: bracketMatch[2] ? parseInt(bracketMatch[2], 10) || 51820 : 51820,
        };
      }
      const lastColon = ep.lastIndexOf(':');
      if (lastColon > 0 && ep.indexOf(':') === lastColon) {
        return {
          host: ep.slice(0, lastColon),
          port: parseInt(ep.slice(lastColon + 1), 10) || 51820,
        };
      }
      return {host: ep, port: 51820};
    }
  }

  return null;
}

export function extractJsonConfigMetadata(
  parsed: Record<string, unknown>
): {remark: string | null; host: string; port: number} {
  const outbounds = Array.isArray(parsed.outbounds)
    ? (parsed.outbounds as Array<Record<string, unknown>>)
    : [];

  const ignoredProtos = new Set(['freedom', 'blackhole', 'dns', 'loopback']);
  let host = '';
  let port = 443;

  // Prefer non-loopback real proxy outbounds (vless, vmess, trojan, shadowsocks, wireguard, etc.)
  for (const ob of outbounds) {
    const proto = String(ob.protocol || '').toLowerCase();
    if (ignoredProtos.has(proto)) continue;
    const ep = extractHostPortFromJsonOutbound(ob);
    if (ep && ep.host && ep.host !== '127.0.0.1' && ep.host !== '::1' && ep.host !== 'localhost') {
      host = ep.host;
      port = ep.port;
      break;
    }
  }

  // Fallback to any outbound endpoint if none was non-loopback
  if (!host) {
    for (const ob of outbounds) {
      const proto = String(ob.protocol || '').toLowerCase();
      if (ignoredProtos.has(proto)) continue;
      const ep = extractHostPortFromJsonOutbound(ob);
      if (ep && ep.host) {
        host = ep.host;
        port = ep.port;
        break;
      }
    }
  }

  const rawRemark =
    (typeof parsed.remarks === 'string' && parsed.remarks.trim()) ||
    (typeof parsed.remark === 'string' && parsed.remark.trim()) ||
    (typeof parsed.ps === 'string' && parsed.ps.trim()) ||
    (typeof parsed.name === 'string' && parsed.name.trim()) ||
    null;

  return {
    remark: rawRemark,
    host: host || '127.0.0.1',
    port,
  };
}

export function parseJsonConfigText(
  text: string,
  customName?: string,
  subscriptionId?: string,
  subscriptionName?: string,
  preferCustomName = false
): ParseResult {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      return {ok: false, error: 'INVALID_FORMAT'};
    }

    const outbounds = Array.isArray(parsed.outbounds) ? (parsed.outbounds as Array<Record<string, unknown>>) : [];
    if (outbounds.length === 0 && !parsed.inbounds && !parsed.routing) {
      return {ok: false, error: 'INVALID_FORMAT'};
    }

    const meta = extractJsonConfigMetadata(parsed);
    const remark = preferCustomName
      ? customName?.trim() || meta.remark || `JSON ${meta.host}`
      : meta.remark || customName?.trim() || `JSON ${meta.host}`;

    return {
      ok: true,
      configs: [
        {
          id: makeId(),
          name: remark,
          protocol: 'Json',
          category: 'json',
          countryCode: 'ZZ',
          countryVerifiedByIp: false,
          secret: false,
          subscriptionId,
          subscriptionName,
          host: meta.host,
          port: meta.port,
          rawContent: JSON.stringify(parsed, null, 2),
          createdAt: Date.now(),
        },
      ],
    };
  } catch {
    return {ok: false, error: 'INVALID_FORMAT'};
  }
}

export function looksLikeDohUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr.trim());
    if (u.protocol !== 'https:') return false;
    const full = u.toString().toLowerCase();
    return (
      u.pathname.toLowerCase().includes('dns-query') ||
      u.pathname.toLowerCase().includes('/resolve') ||
      full.includes('cloudflare-dns.com') ||
      full.includes('dns.google') ||
      full.includes('dns.quad9.net') ||
      full.includes('dns.adguard') ||
      full.includes('doh.') ||
      full.includes('nextdns.io') ||
      full.includes('controld.com')
    );
  } catch {
    return false;
  }
}

export function parseSubscriptionPayload(
  payload: string,
  subscriptionId: string,
  subscriptionName: string
): VpnConfig[] {
  const trimmed = payload.trim();
  if (!trimmed) return [];

  // Try JSON array or single JSON config first
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const list: VpnConfig[] = [];
        parsed.forEach((item, idx) => {
          const res = parseJsonConfigText(
            JSON.stringify(item),
            `${subscriptionName} #${idx + 1}`,
            subscriptionId,
            subscriptionName
          );
          if (res.ok) list.push(...res.configs);
        });
        if (list.length > 0) return list;
      } else {
        const res = parseJsonConfigText(trimmed, subscriptionName, subscriptionId, subscriptionName);
        if (res.ok) return res.configs;
      }
    } catch {}
  }

  let decodedText = trimmed;
  if (
    !trimmed.includes('vless://') &&
    !trimmed.includes('vmess://') &&
    !trimmed.includes('trojan://') &&
    !trimmed.includes('[Interface]')
  ) {
    const maybe = safeDecodeBase64(trimmed);
    if (maybe && (maybe.includes('vless://') || maybe.includes('vmess://') || maybe.includes('trojan://'))) {
      decodedText = maybe;
    }
  }

  const lines = decodedText.split(/\r?\n/);
  const results: VpnConfig[] = [];

  for (const line of lines) {
    const item = line.trim();
    if (!item) continue;
    if (item.startsWith('vless://') || item.startsWith('vmess://') || item.startsWith('trojan://')) {
      const cfg = parseV2rayUri(item, subscriptionId, subscriptionName);
      if (cfg) results.push(cfg);
    }
  }

  return results;
}

export function autoParseClipboardOrFile(rawInput: string, fileName?: string): ParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) return {ok: false, error: 'INVALID_FORMAT'};

  // Strip extension from filename if provided (keeps Persian/Unicode/numbers/symbols intact!)
  const cleanFileName = fileName ? fileName.replace(/\.[^/.]+$/, '') : undefined;

  // 1. WireGuard (.conf or contains [Interface] / [Peer])
  if (
    /\[Interface\]/i.test(trimmed) ||
    /\[Peer\]/i.test(trimmed) ||
    (fileName && fileName.toLowerCase().endsWith('.conf'))
  ) {
    return parseWireGuardText(trimmed, cleanFileName);
  }

  // 2. DNS Changer (.txt or Primary: / Secondary: fields)
  if (
    /^(?:Primary|Secondary|PrimaryIPV6|SecondaryIPV6)\s*:/im.test(trimmed) ||
    (fileName && fileName.toLowerCase().endsWith('.txt') && !trimmed.includes('vless://') && !trimmed.includes('vmess://') && !trimmed.includes('trojan://'))
  ) {
    return parseDnsText(trimmed, cleanFileName);
  }

  // 3. JSON & Gaming
  if (trimmed.startsWith('{') || (fileName && fileName.toLowerCase().endsWith('.json'))) {
    return parseJsonConfigText(trimmed, cleanFileName);
  }

  // 4. Single HTTP/HTTPS URL -> DoH or Subscription
  if (/^https?:\/\/\S+$/i.test(trimmed) && !trimmed.includes('\n')) {
    if (looksLikeDohUrl(trimmed)) {
      return {ok: true, configs: [], needsDohName: {dohUrl: trimmed}};
    }
    return {ok: true, configs: [], needsSubscriptionName: {url: trimmed}};
  }

  // 5. V2Ray URIs (single or multi-line or base64 bundle)
  let textToScan = trimmed;
  if (
    !trimmed.includes('vless://') &&
    !trimmed.includes('vmess://') &&
    !trimmed.includes('trojan://')
  ) {
    const decoded = safeDecodeBase64(trimmed);
    if (decoded && (decoded.includes('vless://') || decoded.includes('vmess://') || decoded.includes('trojan://'))) {
      textToScan = decoded;
    }
  }

  const lines = textToScan.split(/\r?\n/);
  const v2Configs: VpnConfig[] = [];
  for (const line of lines) {
    const cfg = parseV2rayUri(line.trim());
    if (cfg) v2Configs.push(cfg);
  }
  if (v2Configs.length > 0) {
    return {ok: true, configs: v2Configs};
  }

  return {ok: false, error: 'INVALID_FORMAT'};
}
