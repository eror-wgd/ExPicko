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

function buildOutboundFromUri(cfg: VpnConfig, settings: V2raySettings): Record<string, unknown> {
  const raw = cfg.rawContent.trim();

  if (raw.startsWith('vless://')) {
    const u = new URL(raw);
    const params = u.searchParams;
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const port = parseInt(u.port || '443', 10) || 443;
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
                id: decodeURIComponent(u.username),
                encryption: params.get('encryption') || 'none',
                ...(flow ? {flow} : {}),
              },
            ],
          },
        ],
      },
      streamSettings: buildStreamSettings(params, host, settings.allowInsecure),
      mux: {enabled: settings.muxEnabled && !flow, concurrency: settings.muxEnabled ? 8 : -1},
    };
  }

  if (raw.startsWith('trojan://')) {
    const u = new URL(raw);
    const params = u.searchParams;
    if (!params.has('security')) params.set('security', 'tls');
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const port = parseInt(u.port || '443', 10) || 443;
    return {
      tag: 'proxy',
      protocol: 'trojan',
      settings: {
        servers: [
          {
            address: host,
            port,
            password: decodeURIComponent(u.username),
          },
        ],
      },
      streamSettings: buildStreamSettings(params, host, settings.allowInsecure),
      mux: {enabled: settings.muxEnabled, concurrency: settings.muxEnabled ? 8 : -1},
    };
  }

  // VMess
  const jsonText = safeDecodeB64(raw.slice('vmess://'.length));
  const v = JSON.parse(jsonText) as Record<string, string | number>;
  const host = String(v.add || '');
  const port = typeof v.port === 'number' ? v.port : parseInt(String(v.port || '443'), 10) || 443;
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
              id: String(v.id || ''),
              alterId: typeof v.aid === 'number' ? v.aid : parseInt(String(v.aid || '0'), 10) || 0,
              security: String(v.scy || 'auto'),
            },
          ],
        },
      ],
    },
    streamSettings: buildStreamSettings(params, host, settings.allowInsecure),
    mux: {enabled: settings.muxEnabled, concurrency: settings.muxEnabled ? 8 : -1},
  };
}

export function buildXrayConfigJson(cfg: VpnConfig, settings: V2raySettings): string {
  const inbounds: Array<Record<string, unknown>> = [
    {
      tag: 'socks',
      port: settings.socksPort || 10808,
      listen: '127.0.0.1',
      protocol: 'socks',
      settings: {auth: 'noauth', udp: true, userLevel: 8},
      sniffing: {
        enabled: settings.sniffingEnabled,
        destOverride: ['http', 'tls', ...(settings.enableFakeDns ? ['fakedns'] : [])],
        routeOnly: false,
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

  // If JSON & Gaming config, preserve user's custom outbounds/routing while ensuring our local socks inbound + DNS
  if (cfg.protocol === 'Json') {
    try {
      const custom = JSON.parse(cfg.rawContent) as Record<string, unknown>;
      const targetSocksPort = settings.socksPort || 10808;
      const customInbounds = Array.isArray(custom.inbounds)
        ? (custom.inbounds as Array<Record<string, unknown>>).filter((ib) => {
            const proto = String(ib.protocol || '').toLowerCase();
            return proto !== 'socks' && proto !== 'tun' && ib.port !== targetSocksPort;
          })
        : [];
      const merged = {
        ...custom,
        stats: custom.stats || {},
        policy: custom.policy || {
          levels: {'8': {handshake: 4, connIdle: 300, uplinkOnly: 1, downlinkOnly: 1}},
          system: {statsOutboundUplink: true, statsOutboundDownlink: true},
        },
        inbounds: [...inbounds, ...customInbounds],
        dns: custom.dns || {
          servers: [settings.vpnDns || '9.9.9.9'],
          queryStrategy: settings.preferIpv6 ? 'UseIP' : 'UseIPv4',
        },
      };
      return JSON.stringify(merged);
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

  const fullConfig: Record<string, unknown> = {
    log: {loglevel: settings.hevTunLogLevel === 'none' ? 'none' : settings.hevTunLogLevel || 'warning'},
    stats: {},
    policy: {
      levels: {'8': {handshake: 4, connIdle: 300, uplinkOnly: 1, downlinkOnly: 1}},
      system: {statsOutboundUplink: true, statsOutboundDownlink: true},
    },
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
