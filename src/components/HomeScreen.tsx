import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Globe2,
  Lock,
  MapPin,
  Power,
  ShieldCheck,
  SlidersHorizontal,
  Unlock,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import type {ConnectionState, ProtocolFilter, V2raySettings, VpnConfig} from '../types/vpn.ts';
import {getCountryInfo} from '../utils/countries.ts';
import type {TranslationDict} from '../utils/i18n.ts';
import type {ThemePalette} from '../utils/themes.ts';

interface HomeScreenProps {
  t: TranslationDict;
  lang: 'en' | 'fa' | string;
  isRtl: boolean;
  darkMode: boolean;
  theme: ThemePalette;
  selectedConfig: VpnConfig | null;
  connection: ConnectionState;
  protocolFilter: ProtocolFilter;
  v2raySettings: V2raySettings;
  configsCount: number;
  countryCount: number;
  isPingingSelected: boolean;
  onPingSelected: () => void;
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
  darkMode,
  theme,
  selectedConfig,
  connection,
  protocolFilter,
  v2raySettings,
  configsCount,
  countryCount,
  isPingingSelected,
  onPingSelected,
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

  const isXrayConfig =
    !selectedConfig || selectedConfig.category === 'v2ray' || selectedConfig.category === 'json';

  const country =
    selectedConfig && !isXrayConfig ? getCountryInfo(selectedConfig.countryCode) : null;
  const countryLabel = country
    ? selectedConfig?.countryCode === 'DOH'
      ? t.protoDoh
      : lang === 'fa'
        ? country.fa
        : country.en
    : '';

  const activeCoreLabel = (() => {
    if (!selectedConfig) return 'V2rayNG + WireGuard';
    if (selectedConfig.protocol === 'WireGuard') {
      return connection.wgFallbackToDns ? 'WireGuard · DNS' : 'WireGuard Core';
    }
    if (selectedConfig.protocol === 'DNS') return 'DNS Changer TUN';
    if (selectedConfig.protocol === 'DoH') return 'DoH (RFC 8484)';
    return v2raySettings.useHevTun ? 'Xray-core + Hev TUN' : 'Xray-core';
  })();

  const activeDnsDisplay = (() => {
    if (connection.activeDnsUsed) return connection.activeDnsUsed;
    if (!selectedConfig || isXrayConfig) return null;
    if (selectedConfig.protocol === 'DoH') return selectedConfig.dohUrl || selectedConfig.host;
    if (selectedConfig.protocol === 'DNS') return selectedConfig.dns?.primary || selectedConfig.host;
    if (selectedConfig.protocol === 'WireGuard') {
      return (selectedConfig.wireguard?.dns || '1.1.1.1').split(',')[0].trim();
    }
    return null;
  })();

  // ExpressVPN 12.72.1 concentric arch palette (adapts to ALL themes in both Light and Dark mode)
  const archGradient = isConnected
    ? 'radial-gradient(circle at 50% 88%, #BCE8D5 0%, #72CEA8 28%, #1C9B6B 58%, #007A4F 95%)'
    : isConnecting
      ? 'radial-gradient(circle at 50% 88%, #FDE68A 0%, #FBBF24 30%, #D97706 65%, #92400E 100%)'
      : darkMode
        ? theme.heroDarkGradient
        : theme.heroLightGradient;

  const powerIconColor = isConnected
    ? theme.connected
    : isConnecting
      ? '#D97706'
      : theme.id === 'classic'
        ? '#6D1D46'
        : theme.accent;

  return (
    <div className="flex flex-col items-center pb-6 overflow-hidden">
      {/* ExpressVPN 12.72.1 Concentric Arch Hero Banner */}
      <div className="relative w-full h-64 sm:h-68 lg:h-58 flex flex-col items-center justify-end select-none">
        <div
          className="absolute inset-x-0 top-0 h-52 sm:h-56 lg:h-46 overflow-hidden lg:rounded-t-3xl transition-all duration-500"
          style={{background: archGradient}}
        >
          {/* Layered translucent semi-circular ExpressVPN rings */}
          <div className="absolute left-1/2 -translate-x-1/2 -bottom-24 w-[420px] h-[420px] rounded-full border border-white/25 bg-white/10 pointer-events-none" />
          <div className="absolute left-1/2 -translate-x-1/2 -bottom-24 w-[310px] h-[310px] rounded-full border border-white/30 bg-white/14 pointer-events-none" />
          <div className="absolute left-1/2 -translate-x-1/2 -bottom-24 w-[210px] h-[210px] rounded-full border border-white/40 bg-white/18 pointer-events-none" />
          {isConnected && (
            <div
              className="absolute left-1/2 -translate-x-1/2 -bottom-16 w-[170px] h-[170px] rounded-full animate-express-ring pointer-events-none"
              style={{backgroundColor: theme.connectedRing}}
            />
          )}
        </div>

        {/* Crisp White ExpressVPN Circular Power Button */}
        <button
          type="button"
          onClick={onToggleConnect}
          aria-label={isConnected ? t.disconnect : t.connect}
          className="relative z-10 w-28 h-28 rounded-full bg-white dark:bg-[#1E252D] flex items-center justify-center shadow-[0_14px_34px_rgba(0,0,0,0.18)] border border-black/5 dark:border-white/10 transition-transform duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-4 cursor-pointer"
        >
          <Power
            className={`w-11 h-11 stroke-[2.3] ${isConnecting ? 'animate-spin' : ''}`}
            style={{color: powerIconColor}}
          />
        </button>
      </div>

      {/* ExpressVPN Protection Status Row */}
      <div className="text-center space-y-1 mt-3.5 px-4">
        <div className="inline-flex items-center gap-2">
          {isConnected ? (
            <Lock className="w-5 h-5 shrink-0" style={{color: theme.connected}} />
          ) : (
            <Unlock
              className="w-5 h-5 shrink-0"
              style={{color: isConnecting ? '#D97706' : '#334155'}}
            />
          )}
          <span
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100"
            style={{
              color: isConnected ? theme.connected : isConnecting ? '#D97706' : undefined,
            }}
          >
            {isConnected ? t.connected : isConnecting ? t.connecting : t.notConnected}
          </span>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto truncate">
          {isConnected
            ? connection.wgFallbackToDns
              ? t.dnsFallbackBanner
              : isXrayConfig
                ? `${activeCoreLabel} · ${selectedConfig?.protocol || 'Xray'}`
                : `${activeCoreLabel} · ${activeDnsDisplay || selectedConfig?.protocol || ''}`
            : selectedConfig
              ? t.tapToConnect
              : t.selectConfigFirst}
        </p>
      </div>

      {/* Main ExpressVPN Location Card, Protocol Grid & Functional Express Cards */}
      <div className="w-full max-w-md px-4 sm:px-6 mt-5 space-y-3.5">
        {/* ExpressVPN Selected Location Card */}
        <button
          type="button"
          onClick={onOpenLocations}
          className="theme-surface w-full min-h-[68px] rounded-2xl border shadow-[0_4px_16px_rgba(0,0,0,0.04)] px-4 py-3 flex items-center justify-between gap-3 text-start transition-all duration-150 active:scale-[0.985] cursor-pointer"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="theme-surface-alt w-10 h-8 rounded-lg flex items-center justify-center text-xl shrink-0">
              {selectedConfig
                ? selectedConfig.category === 'doh'
                  ? '🛡️'
                  : selectedConfig.category === 'v2ray'
                    ? '⚡'
                    : selectedConfig.category === 'json'
                      ? '🎮'
                      : country?.flag || '🌐'
                : '🌐'}
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {t.selectedLocation}
              </div>
              <div className="font-display font-bold text-[15px] text-slate-900 dark:text-slate-100 truncate">
                {selectedConfig ? selectedConfig.name : t.chooseLocation}
              </div>
              {selectedConfig && (
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  <span className="font-semibold" style={{color: theme.accent}}>
                    {selectedConfig.protocol}
                  </span>
                  {isXrayConfig && !selectedConfig.secret && selectedConfig.host && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate font-mono-num">{selectedConfig.host}</span>
                    </>
                  )}
                  {!isXrayConfig && countryLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{countryLabel}</span>
                    </>
                  )}
                  {typeof selectedConfig.latencyMs === 'number' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                        {selectedConfig.latencyMs}ms
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 shrink-0">
            <span>{lang === 'fa' ? 'تغییر' : 'Change'}</span>
            <MapPin className="w-4 h-4" style={{color: theme.accent}} />
          </div>
        </button>

        {/* Live Session Stats (Only when connected) */}
        {isConnected && (
          <div className="animate-fade-slide theme-surface w-full grid grid-cols-3 gap-2 rounded-2xl border shadow-[0_4px_16px_rgba(0,0,0,0.04)] px-4 py-3">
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

        {/* Protocol Switcher Grid (3x2 so all 6 protocols fit cleanly without horizontal clipping) */}
        <div className="theme-surface rounded-2xl border shadow-[0_4px_16px_rgba(0,0,0,0.04)] p-3.5">
          <div className="flex items-center justify-between mb-2.5 px-0.5">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {t.protocol}
            </span>
            <span className="text-xs font-bold" style={{color: theme.connected}}>
              {protocols.find((p) => p.id === protocolFilter)?.label}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {protocols.map((p) => {
              const active = protocolFilter === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onChangeProtocol(p.id)}
                  className={`min-h-[38px] px-2 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold text-center truncate transition-all duration-150 active:scale-95 cursor-pointer ${
                    active
                      ? 'text-white shadow-sm'
                      : 'theme-surface-alt text-slate-700 dark:text-slate-300 hover:opacity-90'
                  }`}
                  style={active ? {backgroundColor: theme.accent} : undefined}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* ExpressVPN-Style Core Shield & Live Latency Card */}
        <div
          className="relative overflow-hidden rounded-2xl p-4 text-white shadow-[0_8px_24px_rgba(0,0,0,0.14)]"
          style={{
            background: theme.coreCardGradient,
          }}
        >
          {/* Subtle decorative signal waves */}
          <svg
            aria-hidden="true"
            viewBox="0 0 180 120"
            className="pointer-events-none absolute -right-4 -bottom-4 w-36 h-24 opacity-15 text-white"
            fill="none"
          >
            <circle cx="140" cy="95" r="32" stroke="currentColor" strokeWidth="2" />
            <circle cx="140" cy="95" r="56" stroke="currentColor" strokeWidth="2" />
            <circle cx="140" cy="95" r="80" stroke="currentColor" strokeWidth="2" />
          </svg>

          <div className="relative z-10 flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-100/90">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>{t.activeCore}</span>
              </div>
              <div className="font-display text-[15px] font-bold truncate">
                {activeCoreLabel}
              </div>
              <div className="text-[11px] text-emerald-100/85 truncate">
                {isXrayConfig ? (
                  <>
                    {t.routingMode}: <span className="font-semibold">{v2raySettings.routingMode}</span> · MTU {v2raySettings.vpnMtu}
                  </>
                ) : (
                  <>
                    {t.activeDnsLabel}: <span className="font-mono-num font-semibold">{activeDnsDisplay}</span>
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={selectedConfig ? onPingSelected : onOpenLocations}
              disabled={isPingingSelected}
              className="shrink-0 min-h-[40px] px-3.5 py-2 rounded-xl bg-white text-[#055C43] text-xs font-bold shadow-sm hover:bg-emerald-50 active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-70"
            >
              <Activity className={`w-3.5 h-3.5 ${isPingingSelected ? 'animate-pulse' : ''}`} />
              <span>
                {isPingingSelected
                  ? t.testingLatency
                  : selectedConfig
                    ? typeof selectedConfig.latencyMs === 'number'
                      ? `${selectedConfig.latencyMs} ms`
                      : t.testLatency
                    : t.chooseLocation}
              </span>
            </button>
          </div>
        </div>

        {/* ExpressVPN-Style Subtle World Map Locations Card */}
        <button
          type="button"
          onClick={onOpenLocations}
          className="theme-surface relative w-full overflow-hidden rounded-2xl border px-4 py-3.5 text-start transition-all duration-150 active:scale-[0.985] cursor-pointer"
        >
          {/* Decorative stylized continent dots / map geometry */}
          <svg
            aria-hidden="true"
            viewBox="0 0 320 90"
            className="pointer-events-none absolute inset-0 w-full h-full opacity-15"
            style={{color: theme.connected}}
            fill="currentColor"
          >
            <path d="M24 22c14-6 34-4 42 5 6 7 2 18-7 22-12 5-28 1-35-8-5-7-6-15 0-19zm92-4c18-8 45-6 61 4 10 6 12 18 4 27-9 10-28 14-44 10-16-4-30-15-28-27 1-6 3-11 7-14zm116 9c15-5 35-2 46 8 9 8 8 22-3 28-14 8-35 7-48-3-10-8-10-24 5-33zm-65 36c11-4 25-2 31 6 5 7 1 16-9 18-12 3-26-2-29-10-2-6 1-11 7-14z" />
          </svg>

          <div className="relative z-10 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs"
                style={{
                  backgroundColor: darkMode ? theme.accentSoftDark : theme.accentSoftLight,
                  color: theme.accent,
                }}
              >
                <Globe2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  {t.savedLocationsTitle}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 flex items-center gap-2 mt-0.5">
                  <span className="font-semibold">
                    {countryCount} {t.countriesCountLabel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold">
                    {configsCount} {t.serversCountLabel}
                  </span>
                </div>
              </div>
            </div>
            <ChevronRight
              className={`w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 ${
                isRtl ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>
      </div>
    </div>
  );
}
