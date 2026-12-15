import type {V2raySettings, VpnConfig} from '../types/vpn.ts';
import {buildXrayConfigJson} from './xrayConfigBuilder.ts';

export interface NativeVpnEvent {
  status: 'disconnected' | 'connecting' | 'connected';
  configId: string | null;
  wgFallbackToDns: boolean;
  activeDnsUsed: string | null;
  rxBytes: number;
  txBytes: number;
  rxSpeedBps: number;
  txSpeedBps: number;
  error?: string;
}

interface ExPickoNativeBridge {
  isNativeAndroid(): boolean;
  startVpn(payloadJson: string): void;
  stopVpn(): void;
  getVpnState(): string;
  ping(payloadJson: string): string;
  fetchSubscription(url: string): string;
  geoip(hostsJson: string): string;
}

declare global {
  interface Window {
    ExPickoNative?: ExPickoNativeBridge;
    __expickoNativeEvent?: (eventJson: string) => void;
  }
}

export function isNativeAndroid(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.ExPickoNative?.isNativeAndroid());
  } catch {
    return false;
  }
}

export function nativeStartVpn(cfg: VpnConfig, settings: V2raySettings): void {
  if (!window.ExPickoNative) return;
  let xrayJson = '';
  if (cfg.category === 'v2ray' || cfg.category === 'json') {
    xrayJson = buildXrayConfigJson(cfg, settings);
  }
  const payload = {
    configId: cfg.id,
    name: cfg.name,
    protocol: cfg.protocol,
    category: cfg.category,
    rawContent: cfg.rawContent,
    xrayJson,
    wireguard: cfg.wireguard || null,
    dns: cfg.dns || null,
    dohUrl: cfg.dohUrl || null,
    settings,
  };
  window.ExPickoNative.startVpn(JSON.stringify(payload));
}

export function nativeStopVpn(): void {
  window.ExPickoNative?.stopVpn();
}

export function nativeGetVpnState(): NativeVpnEvent | null {
  try {
    const raw = window.ExPickoNative?.getVpnState();
    if (!raw) return null;
    return JSON.parse(raw) as NativeVpnEvent;
  } catch {
    return null;
  }
}

export async function nativePing(
  cfg: VpnConfig,
  settings: V2raySettings
): Promise<{ok: boolean; latencyMs: number | null; usedDnsFallback: boolean}> {
  if (!window.ExPickoNative) {
    return {ok: false, latencyMs: null, usedDnsFallback: false};
  }
  try {
    let xrayJson = '';
    if (cfg.category === 'v2ray' || cfg.category === 'json') {
      xrayJson = buildXrayConfigJson(cfg, settings);
    }
    const payload = {
      protocol: cfg.protocol,
      category: cfg.category,
      host: cfg.host,
      port: cfg.port,
      dohUrl: cfg.dohUrl || cfg.rawContent,
      dnsPrimary: cfg.dns?.primary || '',
      wgDns: cfg.wireguard?.dns || settings.vpnDns || '9.9.9.9',
      xrayJson,
    };
    const resRaw = window.ExPickoNative.ping(JSON.stringify(payload));
    const parsed = JSON.parse(resRaw) as {
      ok?: boolean;
      latencyMs?: number | null;
      usedDnsFallback?: boolean;
    };
    return {
      ok: Boolean(parsed.ok),
      latencyMs: typeof parsed.latencyMs === 'number' ? parsed.latencyMs : null,
      usedDnsFallback: Boolean(parsed.usedDnsFallback),
    };
  } catch {
    return {ok: false, latencyMs: null, usedDnsFallback: false};
  }
}

export function nativeFetchSubscription(url: string): {ok: boolean; content?: string} {
  try {
    const raw = window.ExPickoNative?.fetchSubscription(url);
    if (!raw) return {ok: false};
    return JSON.parse(raw) as {ok: boolean; content?: string};
  } catch {
    return {ok: false};
  }
}

export function nativeGeoip(hosts: string[]): Record<string, string> {
  try {
    const raw = window.ExPickoNative?.geoip(JSON.stringify(hosts));
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}
