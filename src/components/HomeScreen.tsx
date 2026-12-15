import {ArrowDown, ArrowUp, ChevronRight, Power, ShieldCheck, ShieldOff, SlidersHorizontal} from 'lucide-react';
import {useEffect, useState} from 'react';
import type {ConnectionState, ProtocolFilter, V2raySettings, VpnConfig} from '../types/vpn.ts';
import {getCountryInfo} from '../utils/countries.ts';
import type {TranslationDict} from '../utils/i18n.ts';
import type {ThemePalette} from '../utils/themes.ts';

interface HomeScreenProps {
  t: TranslationDict;
  lang: 'en' | 'fa' | string;
  isRtl: boolean;
  theme: ThemePalette;
  selectedConfig: VpnConfig | null;
  connection: ConnectionState;
  protocolFilter: ProtocolFilter;
  v2raySettings: V2raySettings;
  onChangeProtocol: (p: ProtocolFilter) => void;
  onToggleConnect: () => void;
  onOpenLocations: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatSpeed(bps: number): string {
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export function HomeScreen({
  t,
  lang,
  isRtl,
  theme,
  selectedConfig,
  connection,
  protocolFilter,
  v2raySettings,
  onChangeProtocol,
  onToggleConnect,
  onOpenLocations,
}: HomeScreenProps) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (connection.status !== 'connected' || !connection.connectedAt) {
      setElapsedMs(0);
      return;
    }
    const update = () => setElapsedMs(Date.now() - connection.connectedAt!);
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [connection.status, connection.connectedAt]);

  const isConnected = connection.status === 'connected';
  const isConnecting = connection.status === 'connecting';

  const protocols: Array<{id: ProtocolFilter; label: string}> = [
    {id: 'auto', label: t.protoAuto},
    {id: 'wireguard', label: t.protoWireguard},
    {id: 'v2ray', label: t.protoV2ray},
    {id: 'json', label: t.protoJson},
    {id: 'dns', label: t.protoDns},
    {id: 'doh', label: t.protoDoh},
  ];

  const country = selectedConfig ? getCountryInfo(selectedConfig.countryCode) : null;
  const countryLabel = country
    ? selectedConfig?.countryCode === 'DOH'
      ? t.protoDoh
      : lang === 'fa'
        ? country.fa
        : country.en
    : '';

  const powerRingColor = isConnected
    ? theme.connected
    : isConnecting
      ? '#D97706'
      : theme.accent;

  const activeCoreLabel = (() => {
    if (!selectedConfig) return 'V2rayNG Core';
    if (selectedConfig.protocol === 'WireGuard') {
      return connection.wgFallbackToDns ? 'WireGuard · DNS' : 'WireGuard Core';
    }
    if (selectedConfig.protocol === 'DNS') return 'DNS Changer';
    if (selectedConfig.protocol === 'DoH') return 'DoH Core';
    return v2raySettings.useHevTun ? 'Xray-core + Hev TUN' : 'Xray-core';
  })();

  return (
    <div className="flex flex-col items-center justify-between gap-6 py-4 px-4 sm:px-6 min-h-[calc(100vh-140px)] lg:min-h-0">
      {/* Status Headline */}
      <div className="text-center space-y-1.5 pt-2">
        <div className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300">
          {isConnected ? (
            <ShieldCheck className="w-4 h-4 shrink-0" style={{color: theme.connected}} />
          ) : (
            <ShieldOff className="w-4 h-4 shrink-0 text-slate-400" />
          )}
          <span
            className="font-display text-lg font-bold tracking-tight"
            style={{
              color: isConnected ? theme.connected : isConnecting ? '#D97706' : undefined,
            }}
          >
            {isConnected ? t.connected : isConnecting ? t.connecting : t.notConnected}
          </span>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
          {isConnected
            ? connection.wgFallbackToDns
              ? t.dnsFallbackBanner
              : `${activeCoreLabel} · ${connection.activeDnsUsed || v2raySettings.vpnDns}`
            : selectedConfig
              ? t.tapToConnect
              : t.selectConfigFirst}
        </p>
      </div>

      {/* ExpressVPN-Style Central Power Button */}
      <div className="relative flex items-center justify-center my-2">
        {isConnected && (
          <div
            className="absolute w-48 h-48 rounded-full animate-express-ring pointer-events-none"
            style={{backgroundColor: theme.connectedRing}}
          />
        )}
        <div
          className="w-44 h-44 rounded-full flex items-center justify-center transition-colors duration-200"
          style={{
            backgroundColor: isConnected
              ? `${theme.connected}18`
              : isConnecting
                ? 'rgba(217, 119, 6, 0.14)'
                : `${theme.accent}14`,
          }}
        >
          <button
            type="button"
            onClick={onToggleConnect}
            aria-label={isConnected ? t.disconnect : t.connect}
            className="w-32 h-32 rounded-full flex items-center justify-center text-white shadow-lg transition-transform duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-4 cursor-pointer"
            style={{
              backgroundColor: powerRingColor,
              boxShadow: `0 14px 32px -6px ${powerRingColor}55`,
            }}
          >
            <Power className={`w-12 h-12 stroke-[2.4] ${isConnecting ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Live Session Stats (Only when connected) */}
      {isConnected && (
        <div className="w-full max-w-md grid grid-cols-3 gap-2 rounded-2xl border border-black/8 dark:border-white/10 bg-white/80 dark:bg-white/5 px-4 py-3">
          <div className="flex flex-col items-center text-center">
            <span className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <ArrowDown className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              {t.download}
            </span>
            <span className="font-mono-num text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
              {formatSpeed(connection.rxSpeedBps)}
            </span>
            <span className="font-mono-num text-[11px] text-slate-400">
              {formatBytes(connection.rxBytes)}
            </span>
          </div>

          <div className="flex flex-col items-center text-center border-x border-black/8 dark:border-white/10 px-2">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">{t.duration}</span>
            <span className="font-mono-num text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
              {formatDuration(elapsedMs)}
            </span>
            <span className="text-[11px] text-slate-400 truncate max-w-full">
              {selectedConfig?.protocol}
            </span>
          </div>

          <div className="flex flex-col items-center text-center">
            <span className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <ArrowUp className="w-3 h-3 text-sky-600 dark:text-sky-400" />
              {t.upload}
            </span>
            <span className="font-mono-num text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
              {formatSpeed(connection.txSpeedBps)}
            </span>
            <span className="font-mono-num text-[11px] text-slate-400">
              {formatBytes(connection.txBytes)}
            </span>
          </div>
        </div>
      )}

      {/* ExpressVPN Location Picker Card + Protocol Selector */}
      <div className="w-full max-w-md space-y-3">
        <button
          type="button"
          onClick={onOpenLocations}
          className="w-full min-h-[64px] rounded-2xl border border-black/8 dark:border-white/10 bg-white dark:bg-white/5 px-4 py-3 flex items-center justify-between gap-3 text-start transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.08] active:scale-[0.99] cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-white/10 flex items-center justify-center text-xl shrink-0">
              {selectedConfig ? (selectedConfig.countryCode === 'DOH' ? '🛡️' : country?.flag) : '🌐'}
            </div>
            <div className="min-w-0">
              <div className="text-xs text-slate-500 dark:text-slate-400">{t.selectedLocation}</div>
              <div className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                {selectedConfig ? selectedConfig.name : t.chooseLocation}
              </div>
              {selectedConfig && (
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  <span>{selectedConfig.protocol}</span>
                  {countryLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{countryLabel}</span>
                    </>
                  )}
                  {typeof selectedConfig.latencyMs === 'number' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num text-emerald-600 dark:text-emerald-400">
                        {selectedConfig.latencyMs} ms
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
          <ChevronRight
            className={`w-5 h-5 text-slate-400 shrink-0 ${isRtl ? 'rotate-180' : ''}`}
          />
        </button>

        {/* Protocol Switcher Bar */}
        <div className="rounded-2xl border border-black/8 dark:border-white/10 bg-white dark:bg-white/5 p-3">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {t.protocol}
            </span>
            <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
              {protocols.find((p) => p.id === protocolFilter)?.label}
            </span>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {protocols.map((p) => {
              const active = protocolFilter === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onChangeProtocol(p.id)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-white/8 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/12'
                  }`}
                  style={active ? {backgroundColor: theme.accent} : undefined}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
