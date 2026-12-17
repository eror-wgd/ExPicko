import type {DnsData, SubscriptionItem, VpnConfig, WireGuardData, WireGuardPeer} from '../types/vpn.ts';
import {detectCountryFromNameOnly, normalizeCountryCode} from './countries.ts';
import {deriveWireGuardPublicKey} from './cryptoWireguard.ts';

export type ParseResult =
  | {
      ok: true;
      configs: VpnConfig[];
      needsDohName?: {dohUrl: string};
      needsSubscriptionName?: {url: string};
      skippedNoCountry?: number;
      skippedInfoOnly?: number;
    }
  | {ok: false; error: 'INVALID_FORMAT' | 'MISSING_COUNTRY'};

export interface SubscriptionMetaUpdate {
  uploadBytes?: number;
  downloadBytes?: number;
  totalBytes?: number;
  expireTimestamp?: number;
}

export interface SubscriptionParseResult {
  configs: VpnConfig[];
  meta: SubscriptionMetaUpdate;
  skippedNoCountry: number;
  infoOnlyCount: number;
}

function makeId(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function normalizeDnsEndpoint(raw: string, forceIpv6 = false): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const bracketMatch = trimmed.match(/^\[([^\]]+)\](?::?(\d{1,5}))?$/);
  if (bracketMatch) {
    const ip = bracketMatch[1].trim();
    const port = bracketMatch[2] ? parseInt(bracketMatch[2], 10) : 53;
    const validPort = port >= 1 && port <= 65535 ? port : 53;
    return `[${ip}]:${validPort}`;
  }

  const colonCount = (trimmed.match(/:/g) || []).length;
  if (colonCount >= 2 || forceIpv6) {
    return `[${trimmed}]:53`;
  }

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

export function isIpv6EndpointOrCidr(raw: string): boolean {
  const clean = raw.trim();
  if (!clean) return false;
  if (clean.startsWith('[')) return true;
  const colonCount = (clean.match(/:/g) || []).length;
  return colonCount >= 2;
}

export function detectWgAddressFamilies(addressList: string): {hasV4: boolean; hasV6: boolean} {
  const tokens = addressList
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  let hasV4 = false;
  let hasV6 = false;
  for (const tok of tokens) {
    if (isIpv6EndpointOrCidr(tok)) hasV6 = true;
    else hasV4 = true;
  }
  if (!hasV4 && !hasV6) {
    hasV4 = true;
  }
  return {hasV4, hasV6};
}

export function filterWireGuardAllowedIps(rawAllowed: string, addressList: string): string {
  const {hasV4, hasV6} = detectWgAddressFamilies(addressList);
  const defaultAllowed = [
    ...(hasV4 ? ['0.0.0.0/0'] : []),
    ...(hasV6 ? ['::/0'] : []),
  ].join(', ');
  const tokens = rawAllowed
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) return defaultAllowed;
  const filtered = tokens.filter((tok) => {
    const isV6 = isIpv6EndpointOrCidr(tok);
    return (hasV6 && isV6) || (hasV4 && !isV6);
  });
  return filtered.length > 0 ? filtered.join(', ') : defaultAllowed;
}

export function filterWireGuardDns(rawDns: string, addressList: string): string {
  const {hasV4, hasV6} = detectWgAddressFamilies(addressList);
  const tokens = rawDns
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) return '';
  return tokens
    .filter((tok) => {
      const isV6 = isIpv6EndpointOrCidr(tok);
      return (hasV6 && isV6) || (hasV4 && !isV6);
    })
    .join(', ');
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
  const filteredDns = filterWireGuardDns(wg.dns, wg.address);
  if (filteredDns) lines.push(`DNS = ${filteredDns}`);
  if (wg.mtu && wg.mtu > 0) lines.push(`MTU = ${wg.mtu}`);

  for (const peer of wg.peers) {
    if (!peer.publicKey.trim()) continue;
    lines.push('');
    lines.push('[Peer]');
    lines.push(`PublicKey = ${peer.publicKey}`);
    if (peer.presharedKey?.trim()) lines.push(`PresharedKey = ${peer.presharedKey.trim()}`);
    const filteredAllowed = filterWireGuardAllowedIps(peer.allowedIPs, wg.address);
    if (filteredAllowed) lines.push(`AllowedIPs = ${filteredAllowed}`);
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
  ];
  if (dns.primary?.trim()) {
    lines.push(`Primary: ${normalizeDnsEndpoint(dns.primary, false)}`);
  }
  if (dns.secondary?.trim()) {
    lines.push(`Secondary: ${normalizeDnsEndpoint(dns.secondary, false)}`);
  }
  if (dns.primaryIpv6?.trim()) {
    lines.push(`PrimaryIPV6: ${normalizeDnsEndpoint(dns.primaryIpv6, true)}`);
  }
  if (dns.secondaryIpv6?.trim()) {
    lines.push(`SecondaryIPV6: ${normalizeDnsEndpoint(dns.secondaryIpv6, true)}`);
  }
  return lines.join('\n');
}

function stripInvisibleFormatting(s: string): string {
  return s.replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '').replace(/\u00A0/g, ' ');
}

function extractMandatoryHashHeaders(text: string): {countryCode: string; secret: boolean} | null {
  const lines = stripInvisibleFormatting(text).split(/\r?\n/);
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
  const rawPeers: Array<{
    publicKey: string;
    presharedKey?: string;
    endpoint: string;
    allowedIPs: string;
    persistentKeepalive?: number;
  }> = [];
  let currentPeer: Partial<WireGuardPeer> | null = null;
  let nameFromComment = '';

  const flushPeer = () => {
    if (currentPeer && currentPeer.publicKey?.trim()) {
      rawPeers.push({
        publicKey: currentPeer.publicKey.trim(),
        presharedKey: currentPeer.presharedKey,
        endpoint: currentPeer.endpoint || '',
        allowedIPs: currentPeer.allowedIPs || '',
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

  // Support 0 peers, 1 peer, or multiple peers as long as PrivateKey is present
  if (!privateKey) {
    return {ok: false, error: 'INVALID_FORMAT'};
  }

  const resolvedAddress = address.trim() || '10.0.0.2/32';
  const {hasV4, hasV6} = detectWgAddressFamilies(resolvedAddress);
  const peers: WireGuardPeer[] = rawPeers.map((p) => ({
    ...p,
    allowedIPs: filterWireGuardAllowedIps(p.allowedIPs, resolvedAddress),
  }));
  const filteredDns = filterWireGuardDns(dns, resolvedAddress);

  const fallbackDns = hasV6 && !hasV4 ? '[2620:fe::fe]:53' : '9.9.9.9';
  const firstDns = (filteredDns || fallbackDns).split(',')[0].trim();
  const {host: dnsHost, port: dnsPort} = extractHostPortFromDns(
    normalizeDnsEndpoint(firstDns, isIpv6EndpointOrCidr(firstDns))
  );

  const firstEndpoint = peers[0]?.endpoint || '';
  const epMatch = firstEndpoint.match(/^(\[[^\]]+\]|[^:]+):(\d+)$/);
  const host = firstEndpoint
    ? epMatch
      ? epMatch[1].replace(/^\[|\]$/g, '')
      : firstEndpoint
    : dnsHost;
  const port = firstEndpoint ? (epMatch ? parseInt(epMatch[2], 10) || 51820 : 51820) : dnsPort;

  const wgData: WireGuardData = {
    privateKey,
    publicKey: deriveWireGuardPublicKey(privateKey) || undefined,
    address: resolvedAddress,
    dns: filteredDns,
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

  if (!primary && !primaryIpv6) {
    return {ok: false, error: 'INVALID_FORMAT'};
  }

  const {host, port} = extractHostPortFromDns(primary || primaryIpv6);
  const dnsData: DnsData = {
    primary: primary || undefined,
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

export function isSubscriptionInfoConfig(name: string, host: string): boolean {
  const cleanHost = host.replace(/^\[|\]$/g, '').trim().toLowerCase();
  if (
    cleanHost === '127.0.0.1' ||
    cleanHost === '0.0.0.0' ||
    cleanHost === '::1' ||
    cleanHost === '::' ||
    cleanHost === 'localhost'
  ) {
    return true;
  }

  const lower = name.toLowerCase();
  const hasInfoWord =
    /(?:حجم|ترافیک|باقیمانده|باقی\s*مانده|مصرف|انقضا|اعتبار|تاریخ|وضعیت|remaining|expire|expired|traffic|data\s*left|days?\s*left|upload|download|quota|📊|⏳|⌛|📅|⚠️)/i.test(
      lower
    );
  const hasStatsUnit =
    /(?:\b\d+(?:\.\d+)?\s*(?:gb|mb|tb|kb|گیگ|مگ|ترا|روز|ساعت|days?|hours?)\b|%|\d+\/\d+)/i.test(
      lower
    );

  return hasInfoWord && (hasStatsUnit || /⚠️|📊|⏳|⌛|📅/.test(name));
}

function sizeToBytes(valStr: string, unitStr: string): number {
  const val = parseFloat(valStr.replace(/,/g, '.'));
  if (!Number.isFinite(val) || val < 0) return 0;
  const u = unitStr.toLowerCase();
  if (u.startsWith('t') || u.includes('ترا')) return Math.round(val * 1024 * 1024 * 1024 * 1024);
  if (u.startsWith('g') || u.includes('گیگ')) return Math.round(val * 1024 * 1024 * 1024);
  if (u.startsWith('m') || u.includes('مگ')) return Math.round(val * 1024 * 1024);
  if (u.startsWith('k') || u.includes('کیل')) return Math.round(val * 1024);
  return Math.round(val);
}

export function parseSubscriptionUserInfoHeader(header: string | undefined | null): SubscriptionMetaUpdate {
  if (!header || !header.trim()) return {};
  const out: SubscriptionMetaUpdate = {};
  const pairs = header.split(';');
  for (const pair of pairs) {
    const [kRaw, vRaw] = pair.split('=');
    if (!kRaw || vRaw === undefined) continue;
    const key = kRaw.trim().toLowerCase();
    const num = Number(vRaw.trim());
    if (!Number.isFinite(num) || num < 0) continue;
    if (key === 'upload') out.uploadBytes = num;
    else if (key === 'download') out.downloadBytes = num;
    else if (key === 'total') out.totalBytes = num;
    else if (key === 'expire') {
      out.expireTimestamp = num > 10_000_000_000 ? Math.floor(num / 1000) : Math.floor(num);
    }
  }
  return out;
}

function extractQuotaFromInfoRemarks(remarks: string[]): SubscriptionMetaUpdate {
  const meta: SubscriptionMetaUpdate = {};
  for (const raw of remarks) {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) continue;

    // Pattern like "12.5 GB / 50 GB" or "12.5/50 GB"
    const slashTraffic = text.match(
      /(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB|گیگابایت|گیگ|مگابایت|مگ|ترابایت)?\s*(?:\/|از|of)\s*(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB|گیگابایت|گیگ|مگابایت|مگ|ترابایت)/i
    );
    if (slashTraffic) {
      const unitA = slashTraffic[2] || slashTraffic[4];
      const usedOrRem = sizeToBytes(slashTraffic[1], unitA);
      const total = sizeToBytes(slashTraffic[3], slashTraffic[4]);
      if (total > 0) meta.totalBytes = total;
      if (/باقی|مانده|rem|left/i.test(text)) {
        if (total > 0 && usedOrRem <= total) {
          meta.downloadBytes = total - usedOrRem;
          meta.uploadBytes = 0;
        }
      } else {
        meta.downloadBytes = usedOrRem;
        meta.uploadBytes = 0;
      }
    } else {
      // Standalone labeled remaining/used/total
      const remMatch = text.match(
        /(?:باقی[\s‌]*مانده|مانده|remaining|left)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB|گیگابایت|گیگ|مگابایت|مگ|ترابایت)/i
      );
      const usedMatch = text.match(
        /(?:مصرف[\s‌]*شده|مصرف|used|usage)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB|گیگابایت|گیگ|مگابایت|مگ|ترابایت)/i
      );
      const totalMatch = text.match(
        /(?:کل|حجم\s*کل|total)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB|گیگابایت|گیگ|مگابایت|مگ|ترابایت)/i
      );
      if (usedMatch) {
        meta.downloadBytes = sizeToBytes(usedMatch[1], usedMatch[2]);
        meta.uploadBytes = 0;
      }
      if (totalMatch) {
        meta.totalBytes = sizeToBytes(totalMatch[1], totalMatch[2]);
      }
      if (remMatch) {
        const remBytes = sizeToBytes(remMatch[1], remMatch[2]);
        if (meta.totalBytes && meta.totalBytes >= remBytes) {
          meta.downloadBytes = meta.totalBytes - remBytes;
          meta.uploadBytes = 0;
        } else if (!meta.totalBytes && meta.downloadBytes !== undefined) {
          meta.totalBytes = meta.downloadBytes + remBytes;
        } else if (!meta.totalBytes) {
          meta.totalBytes = remBytes;
          meta.downloadBytes = 0;
          meta.uploadBytes = 0;
        }
      }
    }

    // Remaining time patterns: "25 روز" / "25 days" / "14 ساعت"
    const daysMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:روز|days?|d\b)/i);
    if (daysMatch && meta.expireTimestamp === undefined) {
      const days = parseFloat(daysMatch[1]);
      if (Number.isFinite(days)) {
        meta.expireTimestamp = Math.floor(Date.now() / 1000 + days * 86400);
      }
    } else {
      const hoursMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:ساعت|hours?|h\b)/i);
      if (hoursMatch && meta.expireTimestamp === undefined) {
        const hours = parseFloat(hoursMatch[1]);
        if (Number.isFinite(hours)) {
          meta.expireTimestamp = Math.floor(Date.now() / 1000 + hours * 3600);
        }
      }
    }

    // Unlimited markers
    if (/نامحدود|unlimited|∞/i.test(text)) {
      if (meta.totalBytes === undefined && /حجم|ترافیک|traffic|data/i.test(text)) {
        meta.totalBytes = 0;
      }
      if (meta.expireTimestamp === undefined && /زمان|روز|تاریخ|انقضا|expire|time/i.test(text)) {
        meta.expireTimestamp = 0;
      }
    }
  }
  return meta;
}

export function parseV2rayUri(
  line: string,
  subscriptionId?: string,
  subscriptionName?: string
): VpnConfig | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  try {
    if (trimmed.startsWith('vless://') || trimmed.startsWith('trojan://')) {
      const protocol = trimmed.startsWith('vless://') ? 'VLESS' : 'Trojan';
      const url = new URL(trimmed);
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const port = parseInt(url.port || '443', 10) || 443;
      const remark = decodeURIComponent(url.hash.replace(/^#/, '')).trim() || `${host}:${port}`;
      const countryCode = detectCountryFromNameOnly(remark);
      return {
        id: makeId(),
        name: remark,
        protocol,
        category: 'v2ray',
        countryCode,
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
      const countryCode = detectCountryFromNameOnly(remark);
      return {
        id: makeId(),
        name: remark,
        protocol: 'VMess',
        category: 'v2ray',
        countryCode,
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

    const countryCode = detectCountryFromNameOnly(remark);
    if (countryCode === 'ZZ' && !isSubscriptionInfoConfig(remark, meta.host)) {
      return {ok: false, error: 'MISSING_COUNTRY'};
    }

    return {
      ok: true,
      configs: [
        {
          id: makeId(),
          name: remark,
          protocol: 'Json',
          category: 'json',
          countryCode,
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
  subscriptionName: string,
  userinfoHeader?: string
): SubscriptionParseResult {
  const trimmed = payload.trim();
  const headerMeta = parseSubscriptionUserInfoHeader(userinfoHeader);
  if (!trimmed) {
    return {configs: [], meta: headerMeta, skippedNoCountry: 0, infoOnlyCount: 0};
  }

  const infoRemarks: string[] = [];
  const results: VpnConfig[] = [];
  let skippedNoCountry = 0;

  // Try JSON array or single JSON config first
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || typeof item !== 'object') continue;
          const rawObj = item as Record<string, unknown>;
          const jMeta = extractJsonConfigMetadata(rawObj);
          const candidateName = jMeta.remark || '';
          if (isSubscriptionInfoConfig(candidateName, jMeta.host)) {
            infoRemarks.push(candidateName);
            continue;
          }
          const res = parseJsonConfigText(
            JSON.stringify(item),
            undefined,
            subscriptionId,
            subscriptionName
          );
          if (res.ok && res.configs.length > 0) {
            results.push(...res.configs);
          } else {
            skippedNoCountry++;
          }
        }
        const remarkMeta = extractQuotaFromInfoRemarks(infoRemarks);
        return {
          configs: results,
          meta: {...remarkMeta, ...headerMeta},
          skippedNoCountry,
          infoOnlyCount: infoRemarks.length,
        };
      } else if (typeof parsed === 'object') {
        const jMeta = extractJsonConfigMetadata(parsed as Record<string, unknown>);
        const candidateName = jMeta.remark || '';
        if (isSubscriptionInfoConfig(candidateName, jMeta.host)) {
          infoRemarks.push(candidateName);
          return {
            configs: [],
            meta: {...extractQuotaFromInfoRemarks(infoRemarks), ...headerMeta},
            skippedNoCountry: 0,
            infoOnlyCount: 1,
          };
        }
        const res = parseJsonConfigText(trimmed, undefined, subscriptionId, subscriptionName);
        if (res.ok) {
          return {
            configs: res.configs,
            meta: headerMeta,
            skippedNoCountry: 0,
            infoOnlyCount: 0,
          };
        }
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

  for (const line of lines) {
    const item = line.trim();
    if (!item) continue;
    if (item.startsWith('vless://') || item.startsWith('vmess://') || item.startsWith('trojan://')) {
      const cfg = parseV2rayUri(item, subscriptionId, subscriptionName);
      if (!cfg) continue;

      if (isSubscriptionInfoConfig(cfg.name, cfg.host)) {
        infoRemarks.push(cfg.name);
        continue;
      }

      if (cfg.countryCode === 'ZZ') {
        skippedNoCountry++;
        continue;
      }

      results.push(cfg);
    }
  }

  const remarkMeta = extractQuotaFromInfoRemarks(infoRemarks);
  return {
    configs: results,
    meta: {...remarkMeta, ...headerMeta},
    skippedNoCountry,
    infoOnlyCount: infoRemarks.length,
  };
}

function extractTopLevelJsonSpans(
  text: string
): Array<{start: number; end: number; slice: string}> {
  const spans: Array<{start: number; end: number; slice: string}> = [];
  let depth = 0;
  let startIdx = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      if (depth === 0) startIdx = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && startIdx >= 0) {
          spans.push({start: startIdx, end: i + 1, slice: text.slice(startIdx, i + 1)});
          startIdx = -1;
        }
      }
    }
  }
  return spans;
}

export function autoParseClipboardOrFile(rawInput: string, fileName?: string): ParseResult {
  const trimmed = stripInvisibleFormatting(rawInput).trim();
  if (!trimmed) return {ok: false, error: 'INVALID_FORMAT'};

  const cleanFileName = fileName ? fileName.replace(/\.[^/.]+$/, '') : undefined;

  // 1. Single HTTP/HTTPS URL -> DoH or Subscription
  if (/^https?:\/\/\S+$/i.test(trimmed) && !trimmed.includes('\n')) {
    if (looksLikeDohUrl(trimmed)) {
      return {ok: true, configs: [], needsDohName: {dohUrl: trimmed}};
    }
    return {ok: true, configs: [], needsSubscriptionName: {url: trimmed}};
  }

  // 2. Single JSON Array of Xray configs
  if (trimmed.startsWith('[') && !/^\[(?:Interface|Peer)\]/i.test(trimmed)) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) {
        const arrConfigs: VpnConfig[] = [];
        let missingCountry = 0;
        for (const item of arr) {
          if (!item || typeof item !== 'object') continue;
          const res = parseJsonConfigText(JSON.stringify(item), cleanFileName);
          if (res.ok && res.configs.length > 0) {
            arrConfigs.push(...res.configs);
          } else if (!res.ok && res.error === 'MISSING_COUNTRY') {
            missingCountry++;
          }
        }
        if (arrConfigs.length > 0) {
          return {ok: true, configs: arrConfigs, skippedNoCountry: missingCountry};
        }
        if (missingCountry > 0) {
          return {ok: false, error: 'MISSING_COUNTRY'};
        }
      }
    } catch {
      // Not a pure JSON array; fall through
    }
  }

  // 3. Direct fast-paths for single config inputs (preserves 100% legacy single-config compatibility)
  const hasV2rayUris = /(?:vless|vmess|trojan):\/\//i.test(trimmed);
  const wgInterfaceMatches = trimmed.match(/^\s*\[Interface\]\s*$/gim) || [];
  const dnsPrimaryMatches = trimmed.match(/^\s*Primary\s*:/gim) || [];
  const dnsPrimaryV6Matches = trimmed.match(/^\s*PrimaryIPV6\s*:/gim) || [];

  if (
    wgInterfaceMatches.length === 1 &&
    dnsPrimaryMatches.length === 0 &&
    dnsPrimaryV6Matches.length === 0 &&
    !hasV2rayUris
  ) {
    const wgRes = parseWireGuardText(trimmed, cleanFileName);
    if (wgRes.ok) return wgRes;
  }

  if (
    (dnsPrimaryMatches.length === 1 || (dnsPrimaryMatches.length === 0 && dnsPrimaryV6Matches.length === 1)) &&
    wgInterfaceMatches.length === 0 &&
    !hasV2rayUris
  ) {
    const dnsRes = parseDnsText(trimmed, cleanFileName);
    if (dnsRes.ok) return dnsRes;
  }

  const configs: VpnConfig[] = [];
  let skippedNoCountry = 0;
  let sawInvalidOrSkipped = false;

  // 4. Extract any standalone or concatenated Xray JSON {...} objects
  const jsonSpans = extractTopLevelJsonSpans(trimmed);
  const consumedSpans: Array<{start: number; end: number}> = [];

  for (const span of jsonSpans) {
    const useName = jsonSpans.length === 1 && span.slice.length >= trimmed.length - 4 ? cleanFileName : undefined;
    const res = parseJsonConfigText(span.slice, useName);
    if (res.ok && res.configs.length > 0) {
      configs.push(...res.configs);
      consumedSpans.push({start: span.start, end: span.end});
    } else if (!res.ok && res.error === 'MISSING_COUNTRY') {
      skippedNoCountry++;
      consumedSpans.push({start: span.start, end: span.end});
    }
  }

  let remainingText = trimmed;
  if (consumedSpans.length > 0) {
    const parts: string[] = [];
    let cursor = 0;
    for (const cs of consumedSpans) {
      if (cs.start > cursor) parts.push(trimmed.slice(cursor, cs.start));
      parts.push('\n');
      cursor = cs.end;
    }
    if (cursor < trimmed.length) parts.push(trimmed.slice(cursor));
    remainingText = parts.join('');
  }

  // 5. Multi-block scanner for WireGuard, DNS, and V2Ray URIs in sequence
  type ActiveBlock = {kind: 'wg' | 'dns'; lines: string[]} | null;
  let activeBlock: ActiveBlock = null;
  let pendingHeaders: string[] = [];
  let blockCount = 0;

  const isSingleFileBody = Boolean(cleanFileName) && configs.length === 0;

  const flushActiveBlock = () => {
    if (!activeBlock) return;
    const blockText = activeBlock.lines.join('\n').trim();
    const useName = isSingleFileBody && blockCount === 0 ? cleanFileName : undefined;
    blockCount++;
    if (activeBlock.kind === 'wg') {
      const res = parseWireGuardText(blockText, useName);
      if (res.ok && res.configs.length > 0) {
        configs.push(...res.configs);
      } else {
        sawInvalidOrSkipped = true;
      }
    } else {
      const res = parseDnsText(blockText, useName);
      if (res.ok && res.configs.length > 0) {
        configs.push(...res.configs);
      } else {
        sawInvalidOrSkipped = true;
      }
    }
    activeBlock = null;
  };

  const lines = remainingText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (activeBlock) activeBlock.lines.push(rawLine);
      continue;
    }

    // V2Ray URI
    if (line.startsWith('vless://') || line.startsWith('vmess://') || line.startsWith('trojan://')) {
      flushActiveBlock();
      pendingHeaders = [];
      const cfg = parseV2rayUri(line);
      if (cfg) {
        if (isSubscriptionInfoConfig(cfg.name, cfg.host)) {
          continue;
        }
        if (cfg.countryCode === 'ZZ') {
          skippedNoCountry++;
          continue;
        }
        configs.push(cfg);
      } else {
        sawInvalidOrSkipped = true;
      }
      continue;
    }

    // Semicolon INI comment
    if (line.startsWith(';')) {
      if (activeBlock) activeBlock.lines.push(rawLine);
      else pendingHeaders.push(rawLine);
      continue;
    }

    // Comment / metadata header line (#countery:, #Secret:, #name:, etc.)
    if (line.startsWith('#')) {
      const isCountryHdr = /^#\s*(?:countery|country)\s*[:=]/i.test(line);
      const isSecretHdr = /^#\s*secret\s*[:=]/i.test(line);
      const isNameHdr = /^#\s*name\s*[:=]/i.test(line);
      const activeHasCountry =
        activeBlock !== null &&
        activeBlock.lines.some((l) => /^#\s*(?:countery|country)\s*[:=]/i.test(l.trim()));
      const activeHasSecret =
        activeBlock !== null &&
        activeBlock.lines.some((l) => /^#\s*secret\s*[:=]/i.test(l.trim()));
      const activeHasName =
        activeBlock !== null &&
        activeBlock.lines.some((l) => /^#\s*name\s*[:=]/i.test(l.trim()));
      const activeHasBody =
        activeBlock !== null &&
        activeBlock.lines.some((l) => /^(\[Interface\]|(?:Primary|PrimaryIPV6)\s*:)/i.test(l.trim()));

      // Only flush an open block if the header would conflict with an already-seen header on that block
      const startsNewConfigHeader =
        activeBlock !== null &&
        ((isCountryHdr && activeHasCountry) ||
          (isSecretHdr && activeHasSecret) ||
          (isNameHdr && (activeHasName || (activeHasBody && activeHasCountry && activeHasSecret))));

      if (startsNewConfigHeader) {
        flushActiveBlock();
        pendingHeaders = [rawLine];
      } else if (activeBlock) {
        activeBlock.lines.push(rawLine);
      } else {
        pendingHeaders.push(rawLine);
      }
      continue;
    }

    // WireGuard [Interface]
    if (/^\[Interface\]$/i.test(line)) {
      if (activeBlock) {
        flushActiveBlock();
      }
      activeBlock = {kind: 'wg', lines: [...pendingHeaders, rawLine]};
      pendingHeaders = [];
      continue;
    }

    // WireGuard [Peer]
    if (/^\[Peer\]$/i.test(line)) {
      if (activeBlock && activeBlock.kind === 'wg') {
        activeBlock.lines.push(rawLine);
      } else {
        flushActiveBlock();
        activeBlock = {kind: 'wg', lines: [...pendingHeaders, rawLine]};
        pendingHeaders = [];
      }
      continue;
    }

    // DNS Primary: starts a new DNS block
    if (/^Primary\s*:/i.test(line)) {
      if (activeBlock) {
        flushActiveBlock();
      }
      activeBlock = {kind: 'dns', lines: [...pendingHeaders, rawLine]};
      pendingHeaders = [];
      continue;
    }

    // DNS Secondary / IPv6 fields
    if (/^(?:Secondary|PrimaryIPV6|SecondaryIPV6)\s*:/i.test(line)) {
      if (activeBlock && activeBlock.kind === 'dns') {
        activeBlock.lines.push(rawLine);
      } else {
        flushActiveBlock();
        activeBlock = {kind: 'dns', lines: [...pendingHeaders, rawLine]};
        pendingHeaders = [];
      }
      continue;
    }

    // Key = Value inside an active WireGuard block
    if (activeBlock && activeBlock.kind === 'wg' && /^[A-Za-z0-9_.-]+\s*=/.test(line)) {
      activeBlock.lines.push(rawLine);
      continue;
    }

    // Unrecognized descriptive line: keep inside active WG block if it doesn't end it, or ignore without wiping pendingHeaders
    if (activeBlock) {
      flushActiveBlock();
    }
  }
  flushActiveBlock();

  // If a single WG or DNS file came with filename and zero custom #name:, preserve filename for single imported config
  if (cleanFileName && configs.length === 1 && (configs[0].category === 'wireguard' || configs[0].category === 'dns')) {
    const hasExplicitName = /#\s*name\s*[:=]/i.test(trimmed);
    if (!hasExplicitName) {
      configs[0].name = cleanFileName;
    }
  }

  // 6. Fallback: base64-encoded V2Ray bundle
  if (configs.length === 0 && !sawInvalidOrSkipped && skippedNoCountry === 0) {
    const decoded = safeDecodeBase64(trimmed);
    if (
      decoded &&
      (decoded.includes('vless://') || decoded.includes('vmess://') || decoded.includes('trojan://'))
    ) {
      for (const line of decoded.split(/\r?\n/)) {
        const cfg = parseV2rayUri(line.trim());
        if (!cfg) continue;
        if (isSubscriptionInfoConfig(cfg.name, cfg.host)) continue;
        if (cfg.countryCode === 'ZZ') {
          skippedNoCountry++;
          continue;
        }
        configs.push(cfg);
      }
    }
  }

  if (configs.length > 0) {
    return {ok: true, configs, skippedNoCountry};
  }
  if (skippedNoCountry > 0) {
    return {ok: false, error: 'MISSING_COUNTRY'};
  }
  return {ok: false, error: 'INVALID_FORMAT'};
}

export function applyCountryFromName(cfg: VpnConfig): VpnConfig {
  if (cfg.category !== 'v2ray' && cfg.category !== 'json') return cfg;
  const detected = detectCountryFromNameOnly(cfg.name);
  return {
    ...cfg,
    countryCode: detected,
    countryVerifiedByIp: false,
    countryVerifiedByExitIp: false,
  };
}
