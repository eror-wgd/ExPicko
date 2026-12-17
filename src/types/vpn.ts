export type ProtocolFilter = 'auto' | 'wireguard' | 'v2ray' | 'json' | 'dns' | 'doh';

export type ConfigProtocol = 'WireGuard' | 'VLESS' | 'VMess' | 'Trojan' | 'Json' | 'DNS' | 'DoH';

export type ExpressTheme =
  | 'classic'
  | 'obsidian_violet'
  | 'electric_indigo'
  | 'deep_ocean'
  | 'arctic'
  | 'royal_amethyst'
  | 'forest'
  | 'emerald_bright'
  | 'sunset'
  | 'rose_quartz'
  | 'amber_gold'
  | 'monochrome';

export type AppIconId = 'original' | ExpressTheme;

export type AppLanguage = 'en' | 'fa' | 'de' | 'fr' | 'es' | 'tr' | 'ru';

export interface WireGuardPeer {
  publicKey: string;
  presharedKey?: string;
  endpoint: string;
  allowedIPs: string;
  persistentKeepalive?: number;
}

export interface WireGuardData {
  privateKey: string;
  publicKey?: string;
  address: string;
  dns: string;
  mtu?: number;
  peers: WireGuardPeer[];
}

export interface DnsData {
  primary?: string;
  secondary?: string;
  primaryIpv6?: string;
  secondaryIpv6?: string;
}

export interface VpnConfig {
  id: string;
  name: string;
  protocol: ConfigProtocol;
  category: Exclude<ProtocolFilter, 'auto'>;
  countryCode: string;
  countryVerifiedByIp?: boolean;
  countryVerifiedByExitIp?: boolean;
  secret: boolean;
  subscriptionId?: string;
  subscriptionName?: string;
  host: string;
  port: number;
  rawContent: string;
  wireguard?: WireGuardData;
  dns?: DnsData;
  dohUrl?: string;
  latencyMs?: number | null;
  lastPingUsedDnsFallback?: boolean;
  createdAt: number;
}

export interface SubscriptionItem {
  id: string;
  name: string;
  url: string;
  lastUpdated: number;
  configCount: number;
  autoUpdate: boolean;
  status?: 'idle' | 'updating' | 'ok' | 'error';
  uploadBytes?: number;
  downloadBytes?: number;
  totalBytes?: number;
  expireTimestamp?: number;
}

export interface V2raySettings {
  preferIpv6: boolean;
  enableLocalDns: boolean;
  enableFakeDns: boolean;
  vpnDns: string;
  addHttpProxyToVpn: boolean;
  bypassLanMode: 'Bypass' | 'Do not bypass' | 'Bypass LAN & Mainland';
  vpnInterfaceAddress: string;
  vpnMtu: number;
  useHevTun: boolean;
  hevTunLogLevel: 'debug' | 'info' | 'warn' | 'error' | 'none';
  sniffingEnabled: boolean;
  muxEnabled: boolean;
  allowInsecure: boolean;
  socksPort: number;
  httpPort: number;
  routingMode: 'Global' | 'Bypass LAN' | 'Bypass Iran' | 'Bypass China';
}

export interface ConnectionState {
  status: 'disconnected' | 'connecting' | 'connected';
  configId: string | null;
  connectedAt: number | null;
  wgFallbackToDns: boolean;
  activeDnsUsed: string | null;
  rxBytes: number;
  txBytes: number;
  rxSpeedBps: number;
  txSpeedBps: number;
}

export const DEFAULT_V2RAY_SETTINGS: V2raySettings = {
  preferIpv6: false,
  enableLocalDns: false,
  enableFakeDns: false,
  vpnDns: '9.9.9.9',
  addHttpProxyToVpn: false,
  bypassLanMode: 'Bypass',
  vpnInterfaceAddress: '10.10.14.x',
  vpnMtu: 1400,
  useHevTun: true,
  hevTunLogLevel: 'error',
  sniffingEnabled: true,
  muxEnabled: false,
  allowInsecure: false,
  socksPort: 10808,
  httpPort: 10809,
  routingMode: 'Bypass LAN',
};
