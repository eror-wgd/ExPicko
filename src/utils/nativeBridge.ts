import type {V2raySettings, VpnConfig} from '../types/vpn.ts';
import {buildXrayConfigJson} from './xrayConfigBuilder.ts';

export interface NativeVpnEvent {
  status: 'disconnected' | 'connecting' | 'connected';
  configId: string | null;
  wgFallbackToDns: boolean;
  activeDnsUsed: string | null;
  exitCountryCode?: string | null;
  rxBytes: number;
  txBytes: number;
  rxSpeedBps: number;
  txSpeedBps: number;
  error?: string;
  errorTimestamp?: number;
}

interface ExPickoNativeBridge {
  isNativeAndroid(): boolean;
  startVpn(payloadJson: string): void;
  stopVpn(): void;
  getVpnState(): string;
  readClipboard(): string;
  writeClipboard(text: string): boolean;
  exportFile(fileName: string, content: string): void;
  pingAsync(reqId: string, payloadJson: string): void;
  fetchSubscriptionAsync(reqId: string, url: string): void;
  geoipAsync(reqId: string, hostsJson: string): void;
  detectExitCountryAsync(reqId: string, xrayJson: string): void;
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
  settings: V2raySettings,
  detectExitCountry = false
): Promise<{
  ok: boolean;
  latencyMs: number | null;
  usedDnsFallback: boolean;
  exitCountryCode?: string | null;
}> {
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
      wgDns: cfg.wireguard?.dns || '1.1.1.1',
      xrayJson,
      detectExitCountry,
    };
    const resRaw = await invokeNativeAsync(
      (reqId) => window.ExPickoNative!.pingAsync(reqId, JSON.stringify(payload)),
      15000
    );
    const parsed = JSON.parse(resRaw) as {
      ok?: boolean;
      latencyMs?: number | null;
      usedDnsFallback?: boolean;
      exitCountryCode?: string | null;
    };
    return {
      ok: Boolean(parsed.ok),
      latencyMs: typeof parsed.latencyMs === 'number' ? parsed.latencyMs : null,
      usedDnsFallback: Boolean(parsed.usedDnsFallback),
      exitCountryCode: parsed.exitCountryCode || null,
    };
  } catch {
    return {ok: false, latencyMs: null, usedDnsFallback: false};
  }
}

export async function nativeDetectExitCountry(
  cfg: VpnConfig,
  settings: V2raySettings
): Promise<string | null> {
  if (!window.ExPickoNative || (cfg.category !== 'v2ray' && cfg.category !== 'json')) {
    return null;
  }
  try {
    const xrayJson = buildXrayConfigJson(cfg, settings);
    const raw = await invokeNativeAsync(
      (reqId) => window.ExPickoNative!.detectExitCountryAsync(reqId, xrayJson),
      15000
    );
    const parsed = JSON.parse(raw) as {ok?: boolean; countryCode?: string};
    return parsed.ok && parsed.countryCode ? parsed.countryCode : null;
  } catch {
    return null;
  }
}

export async function nativeFetchSubscription(
  url: string
): Promise<{ok: boolean; content?: string}> {
  if (!window.ExPickoNative) return {ok: false};
  try {
    const raw = await invokeNativeAsync(
      (reqId) => window.ExPickoNative!.fetchSubscriptionAsync(reqId, url),
      15000
    );
    return JSON.parse(raw) as {ok: boolean; content?: string};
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
