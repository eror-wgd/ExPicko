import type {V2raySettings, VpnConfig} from '../types/vpn.ts';
import {buildXrayConfigJson, buildXrayProbeJson} from './xrayConfigBuilder.ts';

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
  errorTimestamp?: number;
}

interface ExPickoNativeBridge {
  isNativeAndroid(): boolean;
  consumeColdLaunch?(): boolean;
  openExternalUrl?(url: string): void;
  getAppIcon?(): string;
  setAppIcon?(iconId: string): boolean;
  startVpn(payloadJson: string): void;
  stopVpn(): void;
  getVpnState(): string;
  readClipboard(): string;
  writeClipboard(text: string): boolean;
  exportFile(fileName: string, content: string): void;
  pingAsync(reqId: string, payloadJson: string): void;
  fetchSubscriptionAsync(reqId: string, url: string): void;
  geoipAsync(reqId: string, hostsJson: string): void;
}

declare global {
  interface Window {
    ExPickoNative?: ExPickoNativeBridge;
    __expickoNativeEvent?: (eventJson: string) => void;
    __expickoNativeCallback?: (reqId: string, resultJson: string) => void;
  }
}

const pendingNativeRequests = new Map<string, (resultJson: string) => void>();

function ensureCallbackDispatcher() {
  if (typeof window !== 'undefined' && !window.__expickoNativeCallback) {
    window.__expickoNativeCallback = (reqId: string, resultJson: string) => {
      const resolver = pendingNativeRequests.get(reqId);
      if (resolver) {
        pendingNativeRequests.delete(reqId);
        resolver(resultJson);
      }
    };
  }
}

function invokeNativeAsync(
  invoker: (reqId: string) => void,
  timeoutMs = 15000
): Promise<string> {
  ensureCallbackDispatcher();
  return new Promise((resolve) => {
    const reqId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setTimeout(() => {
      pendingNativeRequests.delete(reqId);
      resolve('{}');
    }, timeoutMs);

    pendingNativeRequests.set(reqId, (json) => {
      window.clearTimeout(timer);
      resolve(json);
    });

    try {
      invoker(reqId);
    } catch {
      window.clearTimeout(timer);
      pendingNativeRequests.delete(reqId);
      resolve('{}');
    }
  });
}

export function isNativeAndroid(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.ExPickoNative?.isNativeAndroid());
  } catch {
    return false;
  }
}

export function nativeConsumeColdLaunch(): boolean {
  try {
    if (isNativeAndroid() && typeof window.ExPickoNative?.consumeColdLaunch === 'function') {
      return Boolean(window.ExPickoNative.consumeColdLaunch());
    }
    return true;
  } catch {
    return true;
  }
}

export function nativeOpenExternalUrl(url: string): boolean {
  try {
    if (isNativeAndroid() && typeof window.ExPickoNative?.openExternalUrl === 'function') {
      window.ExPickoNative.openExternalUrl(url);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function nativeGetAppIcon(): string | null {
  try {
    if (isNativeAndroid() && typeof window.ExPickoNative?.getAppIcon === 'function') {
      return window.ExPickoNative.getAppIcon() || 'original';
    }
    return null;
  } catch {
    return null;
  }
}

export function nativeSetAppIcon(iconId: string): boolean {
  try {
    if (isNativeAndroid() && typeof window.ExPickoNative?.setAppIcon === 'function') {
      return Boolean(window.ExPickoNative.setAppIcon(iconId));
    }
    return false;
  } catch {
    return false;
  }
}

export function nativeReadClipboard(): string {
  try {
    return window.ExPickoNative?.readClipboard() || '';
  } catch {
    return '';
  }
}

export function nativeWriteClipboard(text: string): boolean {
  try {
    return Boolean(window.ExPickoNative?.writeClipboard(text));
  } catch {
    return false;
  }
}

export function nativeExportFile(fileName: string, content: string): void {
  try {
    window.ExPickoNative?.exportFile(fileName, content);
  } catch {}
}

export function nativeStartVpn(cfg: VpnConfig, settings: V2raySettings): void {
  if (!window.ExPickoNative) return;
  try {
    let xrayJson = '';
    if (cfg.category === 'v2ray' || cfg.category === 'json') {
      try {
        xrayJson = buildXrayConfigJson(cfg, settings);
      } catch {
        xrayJson = '';
      }
    }
    const payload = {
      configId: cfg.id,
      name: cfg.name,
      protocol: cfg.protocol,
      category: cfg.category,
      secret: cfg.secret,
      rawContent: cfg.rawContent,
      xrayJson,
      wireguard: cfg.wireguard || null,
      dns: cfg.dns || null,
      dohUrl: cfg.dohUrl || null,
      settings,
    };
    window.ExPickoNative.startVpn(JSON.stringify(payload));
  } catch {}
}

export function nativeStopVpn(): void {
  try {
    window.ExPickoNative?.stopVpn();
  } catch {}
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
): Promise<{
  ok: boolean;
  latencyMs: number | null;
  usedDnsFallback: boolean;
}> {
  if (!window.ExPickoNative) {
    return {ok: false, latencyMs: null, usedDnsFallback: false};
  }
  try {
    let xrayProbeJson = '';
    if (cfg.category === 'v2ray' || cfg.category === 'json') {
      xrayProbeJson = buildXrayProbeJson(cfg, settings);
    }
    const dnsEndpoints = cfg.dns
      ? [
          cfg.dns.primary,
          cfg.dns.secondary || '',
          cfg.dns.primaryIpv6 || '',
          cfg.dns.secondaryIpv6 || '',
        ].filter(Boolean)
      : [];
    const payload = {
      protocol: cfg.protocol,
      category: cfg.category,
      host: cfg.host,
      port: cfg.port,
      rawContent: cfg.protocol === 'WireGuard' || cfg.category === 'json' ? cfg.rawContent : '',
      dohUrl: cfg.dohUrl || cfg.rawContent,
      dnsPrimary: cfg.dns?.primary || '',
      dnsSecondary: cfg.dns?.secondary || '',
      dnsPrimaryIpv6: cfg.dns?.primaryIpv6 || '',
      dnsSecondaryIpv6: cfg.dns?.secondaryIpv6 || '',
      dnsEndpoints,
      wgDns: cfg.wireguard?.dns || '',
      xrayProbeJson,
    };
    const resRaw = await invokeNativeAsync(
      (reqId) => window.ExPickoNative!.pingAsync(reqId, JSON.stringify(payload)),
      15000
    );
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

export async function nativeFetchSubscription(
  url: string
): Promise<{ok: boolean; content?: string; userinfo?: string; profileTitle?: string}> {
  if (!window.ExPickoNative) return {ok: false};
  try {
    const raw = await invokeNativeAsync(
      (reqId) => window.ExPickoNative!.fetchSubscriptionAsync(reqId, url),
      15000
    );
    return JSON.parse(raw) as {ok: boolean; content?: string; userinfo?: string; profileTitle?: string};
  } catch {
    return {ok: false};
  }
}

export async function nativeGeoip(hosts: string[]): Promise<Record<string, string>> {
  if (!window.ExPickoNative || hosts.length === 0) return {};
  try {
    const raw = await invokeNativeAsync(
      (reqId) => window.ExPickoNative!.geoipAsync(reqId, JSON.stringify(hosts)),
      15000
    );
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}
