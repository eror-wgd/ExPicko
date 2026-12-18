import type {V2raySettings, VpnConfig} from '../types/vpn.ts';

function safeDecodeB64(input: string): string {
  const normalized = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function buildStreamSettings(
  params: URLSearchParams,
  serverHost: string,
  allowInsecureDefault: boolean
): Record<string, unknown> {
  const type = (params.get('type') || 'tcp').toLowerCase();
  const security = (params.get('security') || 'none').toLowerCase();
  const sni = params.get('sni') || params.get('peer') || serverHost;
  const fp = params.get('fp') || 'chrome';
  const alpnRaw = params.get('alpn');
  const allowInsecure = params.get('allowInsecure') === '1' || allowInsecureDefault;

  const stream: Record<string, unknown> = {network: type};

  if (security === 'tls') {
    stream.security = 'tls';
    stream.tlsSettings = {
      serverName: sni,
      allowInsecure,
      fingerprint: fp,
      ...(alpnRaw ? {alpn: alpnRaw.split(',').map((s) => s.trim()).filter(Boolean)} : {}),
    };
  } else if (security === 'reality') {
    stream.security = 'reality';
    stream.realitySettings = {
      serverName: sni,
      fingerprint: fp,
      publicKey: params.get('pbk') || '',
      shortId: params.get('sid') || '',
      spiderX: params.get('spx') || '/',
    };
  }

  if (type === 'ws') {
    const wsHost = params.get('host') || sni;
    stream.wsSettings = {
      path: params.get('path') || '/',
      ...(wsHost ? {headers: {Host: wsHost}} : {}),
    };
  } else if (type === 'grpc') {
    stream.grpcSettings = {
      serviceName: params.get('serviceName') || '',
      multiMode: params.get('mode') === 'multi',
    };
  } else if (type === 'xhttp' || type === 'splithttp') {
    stream.xhttpSettings = {
      path: params.get('path') || '/',
      host: params.get('host') || sni,
      mode: params.get('mode') || 'auto',
    };
  } else if (type === 'httpupgrade') {
    stream.httpupgradeSettings = {
      path: params.get('path') || '/',
      host: params.get('host') || sni,
    };
  } else if (type === 'kcp') {
    stream.kcpSettings = {
      header: {type: params.get('headerType') || 'none'},
      ...(params.get('seed') ? {seed: params.get('seed')} : {}),
    };
  } else if (type === 'tcp' && params.get('headerType') === 'http') {
    stream.tcpSettings = {
      header: {
        type: 'http',
        request: {
          path: (params.get('path') || '/').split(','),
          headers: {Host: (params.get('host') || serverHost).split(',')},
        },
      },
    };
  }

  return stream;
}

function isValidRealityPublicKey(rawPbk: string): boolean {
  const clean = rawPbk.trim();
  if (!clean) return false;
  try {
    const normalized = clean.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const bin = atob(normalized + pad);
    return bin.length === 32;
  } catch {
    return false;
  }
}

function buildOutboundFromUri(
  cfg: VpnConfig,
  settings: V2raySettings,
  isProbe = false
): Record<string, unknown> {
  const raw = cfg.rawContent.trim();
  const useMux = !isProbe && settings.muxEnabled;

  if (raw.startsWith('vless://')) {
    const u = new URL(raw);
    const params = u.searchParams;
    const host = u.hostname.replace(/^\[|\]$/g, '').trim();
    const port = parseInt(u.port || '443', 10) || 443;
    const id = decodeURIComponent(u.username || '').trim();
    if (!host || !id || port < 1 || port > 65535) {
      throw new Error('Invalid VLESS endpoint or UUID');
    }
    const sec = (params.get('security') || 'none').toLowerCase();
    if (sec === 'reality' && isProbe && !isValidRealityPublicKey(params.get('pbk') || '')) {
      throw new Error('Invalid Reality public key');
    }
    const flow = params.get('flow') || '';
    return {
      tag: 'proxy',
      protocol: 'vless',
      settings: {
        vnext: [
          {
            address: host,
            port,
            users: [
              {
                id,
                encryption: params.get('encryption') || 'none',
                ...(flow ? {flow} : {}),
              },
            ],
          },
        ],
      },
      streamSettings: buildStreamSettings(params, host, settings.allowInsecure),
      mux: {enabled: useMux && !flow, concurrency: useMux && !flow ? 8 : -1},
    };
  }

  if (raw.startsWith('trojan://')) {
    const u = new URL(raw);
    const params = u.searchParams;
    if (!params.has('security')) params.set('security', 'tls');
    const host = u.hostname.replace(/^\[|\]$/g, '').trim();
    const port = parseInt(u.port || '443', 10) || 443;
    const password = decodeURIComponent(u.username || '').trim();
    if (!host || !password || port < 1 || port > 65535) {
      throw new Error('Invalid Trojan endpoint or password');
    }
    return {
      tag: 'proxy',
      protocol: 'trojan',
      settings: {
        servers: [
          {
            address: host,
            port,
            password,
          },
        ],
      },
      streamSettings: buildStreamSettings(params, host, settings.allowInsecure),
      mux: {enabled: useMux, concurrency: useMux ? 8 : -1},
    };
  }

  // VMess
  const jsonText = safeDecodeB64(raw.slice('vmess://'.length));
  const v = JSON.parse(jsonText) as Record<string, string | number>;
  const host = String(v.add || '').trim();
  const port = typeof v.port === 'number' ? v.port : parseInt(String(v.port || '443'), 10) || 443;
  const id = String(v.id || '').trim();
  if (!host || !id || port < 1 || port > 65535) {
    throw new Error('Invalid VMess endpoint or UUID');
  }
  const params = new URLSearchParams();
  params.set('type', String(v.net || 'tcp'));
  if (v.tls) params.set('security', String(v.tls));
  if (v.sni) params.set('sni', String(v.sni));
  if (v.host) params.set('host', String(v.host));
  if (v.path) params.set('path', String(v.path));
  if (v.type) params.set('headerType', String(v.type));
  if (v.fp) params.set('fp', String(v.fp));
  if (v.alpn) params.set('alpn', String(v.alpn));

  return {
    tag: 'proxy',
    protocol: 'vmess',
    settings: {
      vnext: [
        {
          address: host,
          port,
          users: [
            {
              id,
              alterId: typeof v.aid === 'number' ? v.aid : parseInt(String(v.aid || '0'), 10) || 0,
              security: String(v.scy || 'auto'),
            },
          ],
        },
      ],
    },
    streamSettings: buildStreamSettings(params, host, settings.allowInsecure),
    mux: {enabled: useMux, concurrency: useMux ? 8 : -1},
  };
}

const PRIVATE_IP_CIDRS = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '127.0.0.0/8',
  '169.254.0.0/16',
  'fc00::/7',
  'fe80::/10',
];

function sanitizeGeodataEntries(entries: unknown, kind: 'ip' | 'domain'): string[] {
  if (!Array.isArray(entries)) return [];
  const out: string[] = [];
  for (const raw of entries) {
    if (typeof raw !== 'string') continue;
    const item = raw.trim();
    if (!item) continue;

    if (item.startsWith('ext:')) {
      const rest = item.slice(4);
      const colonIdx = rest.lastIndexOf(':');
      if (colonIdx <= 0) continue;
      const file = rest.slice(0, colonIdx).toLowerCase();
      const tag = rest.slice(colonIdx + 1).trim();
      if (!tag) continue;

      if (kind === 'ip' && (file.includes('geoip') || tag.toLowerCase() === 'private')) {
        if (tag.toLowerCase() === 'private') {
          out.push(...PRIVATE_IP_CIDRS);
          continue;
        }
        if (file === 'geoip.dat' || file.includes('cn') || file.includes('ir')) {
          out.push(`geoip:${tag}`);
          continue;
        }
      }
      if (kind === 'domain' && (file.includes('geosite') || file === 'iran.dat')) {
        if (
          file === 'geosite.dat' ||
          ['ir', 'cn', 'private', 'category-ads-all', 'google'].includes(tag.toLowerCase())
        ) {
          out.push(`geosite:${tag}`);
          continue;
        }
      }
      // Drop unbundled custom ext:*.dat:* entries so Xray does not fail with file not found
      continue;
    }

    if (kind === 'ip' && item.toLowerCase() === 'geoip:private') {
      out.push(...PRIVATE_IP_CIDRS);
      continue;
    }

    out.push(item);
  }
  return [...new Set(out)];
}

function sanitizeCustomXrayJson(
  custom: Record<string, unknown>,
  inbounds: Array<Record<string, unknown>>,
  settings: V2raySettings
): Record<string, unknown> {
  const targetSocksPort = settings.socksPort || 10808;
  const removedTags = new Set<string>();

  const customInbounds = Array.isArray(custom.inbounds)
    ? (custom.inbounds as Array<Record<string, unknown>>).filter((ib) => {
        const proto = String(ib.protocol || '').toLowerCase();
        const conflict = proto === 'socks' || proto === 'tun' || ib.port === targetSocksPort;
        if (conflict && typeof ib.tag === 'string' && ib.tag.trim()) {
          removedTags.add(ib.tag.trim());
        }
        return !conflict;
      })
    : [];

  // Sanitize routing rules against missing ext:*.dat files and remap removed inboundTags
  let routingObj: Record<string, unknown> | undefined =
    custom.routing && typeof custom.routing === 'object'
      ? {...(custom.routing as Record<string, unknown>)}
      : undefined;

  if (routingObj && Array.isArray(routingObj.rules)) {
    const cleanRules: Array<Record<string, unknown>> = [];
    for (const rawRule of routingObj.rules) {
      if (!rawRule || typeof rawRule !== 'object') continue;
      const rule = {...(rawRule as Record<string, unknown>)};

      if ('ip' in rule) {
        const cleanIp = sanitizeGeodataEntries(rule.ip, 'ip');
        if (cleanIp.length > 0) rule.ip = cleanIp;
        else delete rule.ip;
      }
      if ('domain' in rule) {
        const cleanDomain = sanitizeGeodataEntries(rule.domain, 'domain');
        if (cleanDomain.length > 0) rule.domain = cleanDomain;
        else delete rule.domain;
      }
      if ('source' in rule) {
        const cleanSource = sanitizeGeodataEntries(rule.source, 'ip');
        if (cleanSource.length > 0) rule.source = cleanSource;
        else delete rule.source;
      }
      if (Array.isArray(rule.inboundTag)) {
        rule.inboundTag = rule.inboundTag.map((tag) =>
          typeof tag === 'string' && removedTags.has(tag.trim()) ? 'socks' : tag
        );
      }

      const hasMatcher =
        'ip' in rule ||
        'domain' in rule ||
        'port' in rule ||
        'sourcePort' in rule ||
        'network' in rule ||
        'source' in rule ||
        'user' in rule ||
        'inboundTag' in rule ||
        'protocol' in rule ||
        'attrs' in rule;

      if (hasMatcher) {
        cleanRules.push(rule);
      }
    }
    routingObj.rules = cleanRules;
  }

  // Sanitize DNS servers' domains/expectIPs against missing ext:*.dat files
  let dnsObj: Record<string, unknown> =
    custom.dns && typeof custom.dns === 'object'
      ? {...(custom.dns as Record<string, unknown>)}
      : {
          servers: [settings.vpnDns || '9.9.9.9'],
          queryStrategy: settings.preferIpv6 ? 'UseIP' : 'UseIPv4',
        };

  if (Array.isArray(dnsObj.servers)) {
    dnsObj.servers = dnsObj.servers.map((srv) => {
      if (!srv || typeof srv !== 'object') return srv;
      const s = {...(srv as Record<string, unknown>)};
      if ('domains' in s) {
        const cleanDomains = sanitizeGeodataEntries(s.domains, 'domain');
        if (cleanDomains.length > 0) s.domains = cleanDomains;
        else delete s.domains;
      }
      if ('expectIPs' in s) {
        const cleanIps = sanitizeGeodataEntries(s.expectIPs, 'ip');
        if (cleanIps.length > 0) s.expectIPs = cleanIps;
        else delete s.expectIPs;
      }
      return s;
    });
  }

  const {stats: customStats, ...restCustom} = custom;
  const basePolicy =
    custom.policy && typeof custom.policy === 'object'
      ? {...(custom.policy as Record<string, unknown>)}
      : {
          levels: {'8': {handshake: 4, connIdle: 300, uplinkOnly: 1, downlinkOnly: 1}},
          ...(!settings.useHevTun
            ? {system: {statsOutboundUplink: true, statsOutboundDownlink: true}}
            : {}),
        };

  if (settings.useHevTun && basePolicy.system && typeof basePolicy.system === 'object') {
    const sys = {...(basePolicy.system as Record<string, unknown>)};
    delete sys.statsOutboundUplink;
    delete sys.statsOutboundDownlink;
    if (Object.keys(sys).length > 0) basePolicy.system = sys;
    else delete basePolicy.system;
  }

  return {
    ...restCustom,
    ...(!settings.useHevTun ? {stats: customStats || {}} : {}),
    policy: basePolicy,
    inbounds: [...inbounds, ...customInbounds],
    dns: dnsObj,
    ...(routingObj ? {routing: routingObj} : {}),
  };
}

export function buildXrayConfigJson(cfg: VpnConfig, settings: V2raySettings): string {
  const needsSniffing =
    Boolean(settings.sniffingEnabled) &&
    (cfg.protocol === 'Json' ||
      settings.routingMode === 'Bypass Iran' ||
      settings.routingMode === 'Bypass China' ||
      Boolean(settings.enableFakeDns));

  const inbounds: Array<Record<string, unknown>> = [
    {
      tag: 'socks',
      port: settings.socksPort || 10808,
      listen: '127.0.0.1',
      protocol: 'socks',
      settings: {auth: 'noauth', udp: true, userLevel: 8},
      sniffing: {
        enabled: needsSniffing,
        destOverride: ['http', 'tls', ...(settings.enableFakeDns ? ['fakedns'] : [])],
        routeOnly: true,
      },
    },
  ];

  if (settings.addHttpProxyToVpn) {
    inbounds.push({
      tag: 'http',
      port: settings.httpPort || 10809,
      listen: '127.0.0.1',
      protocol: 'http',
      settings: {userLevel: 8},
    });
  }

  // If JSON & Gaming config, preserve user's custom outbounds/routing while sanitizing ext:*.dat rules and injecting local socks inbound
  if (cfg.protocol === 'Json') {
    try {
      const custom = JSON.parse(cfg.rawContent) as Record<string, unknown>;
      return JSON.stringify(sanitizeCustomXrayJson(custom, inbounds, settings));
    } catch {
      return cfg.rawContent;
    }
  }

  const proxyOutbound = buildOutboundFromUri(cfg, settings);
  const rules: Array<Record<string, unknown>> = [];

  if (settings.bypassLanMode !== 'Do not bypass' || settings.routingMode !== 'Global') {
    rules.push({
      type: 'field',
      ip: [
        '10.0.0.0/8',
        '172.16.0.0/12',
        '192.168.0.0/16',
        '127.0.0.0/8',
        '169.254.0.0/16',
        'fc00::/7',
        'fe80::/10',
      ],
      outboundTag: 'direct',
    });
  }
  if (settings.routingMode === 'Bypass Iran') {
    rules.push({type: 'field', domain: ['geosite:ir'], outboundTag: 'direct'});
    rules.push({type: 'field', ip: ['geoip:ir'], outboundTag: 'direct'});
  } else if (settings.routingMode === 'Bypass China') {
    rules.push({type: 'field', domain: ['geosite:cn'], outboundTag: 'direct'});
    rules.push({type: 'field', ip: ['geoip:cn'], outboundTag: 'direct'});
  }

  const dnsServers: Array<unknown> = [];
  if (settings.enableFakeDns) {
    dnsServers.push('fakedns');
  }
  dnsServers.push(settings.vpnDns || '9.9.9.9');

  const xrayLogLevel =
    settings.hevTunLogLevel === 'warn'
      ? 'warning'
      : settings.hevTunLogLevel || 'error';

  const policyConfig: Record<string, unknown> = {
    levels: {'8': {handshake: 4, connIdle: 300, uplinkOnly: 1, downlinkOnly: 1}},
  };
  if (!settings.useHevTun) {
    policyConfig.system = {statsOutboundUplink: true, statsOutboundDownlink: true};
  }

  const fullConfig: Record<string, unknown> = {
    log: {loglevel: xrayLogLevel},
    ...(!settings.useHevTun ? {stats: {}} : {}),
    policy: policyConfig,
    dns: {
      servers: dnsServers,
      queryStrategy: settings.preferIpv6 ? 'UseIP' : 'UseIPv4',
    },
    inbounds,
    outbounds: [
      proxyOutbound,
      {tag: 'direct', protocol: 'freedom', settings: {}},
      {tag: 'block', protocol: 'blackhole', settings: {response: {type: 'http'}}},
    ],
    routing: {
      domainStrategy: 'AsIs',
      rules,
    },
  };

  if (settings.enableLocalDns && settings.enableFakeDns) {
    fullConfig.fakedns = [{ipPool: '198.18.0.0/15', poolSize: 10000}];
  }

  return JSON.stringify(fullConfig);
}

export function buildXrayProbeJson(cfg: VpnConfig, settings: V2raySettings): string {
  if (cfg.category !== 'v2ray') return '';
  try {
    const outbound = buildOutboundFromUri(cfg, settings, true);
    return JSON.stringify({
      log: {loglevel: 'none'},
      dns: {
        servers: [settings.vpnDns || '9.9.9.9'],
        queryStrategy: settings.preferIpv6 ? 'UseIP' : 'UseIPv4',
      },
      outbounds: [outbound],
    });
  } catch {
    return '';
  }
}
