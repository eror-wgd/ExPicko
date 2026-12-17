import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  ExternalLink,
  Lock,
  MapPin,
  MessageCircle,
  Power,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import type {ConnectionState, ProtocolFilter, V2raySettings, VpnConfig} from '../types/vpn.ts';
import {getCountryInfo} from '../utils/countries.ts';
import type {TranslationDict} from '../utils/i18n.ts';
import {isNativeAndroid, nativeOpenExternalUrl} from '../utils/nativeBridge.ts';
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
  weeklySeconds: number[];
  configsCount: number;
  countryCount: number;
  isPingingSelected: boolean;
  onPingSelected: () => void;
  onChangeProtocol: (p: ProtocolFilter) => void;
  onToggleConnect: () => void;
  onOpenLocations: () => void;
  onOpenSettings: () => void;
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

function formatWeeklyTotal(secondsArr: number[], lang: string): string {
  const totalSec = secondsArr.reduce((acc, v) => acc + v, 0);
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) {
    return lang === 'fa' ? `${totalMin} دقیقه` : `${totalMin}m`;
  }
  const hrs = Math.floor(totalMin / 60);
  return lang === 'fa' ? `${hrs} ساعت` : `${hrs}h`;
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
  weeklySeconds,
  configsCount,
  countryCount,
  isPingingSelected,
  onPingSelected,
  onChangeProtocol,
  onToggleConnect,
  onOpenLocations,
  onOpenSettings,
}: HomeScreenProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [protocolSheetOpen, setProtocolSheetOpen] = useState(false);
  const [pageVisible, setPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden
  );

  useEffect(() => {
    const onVisChange = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, []);

  useEffect(() => {
    if (connection.status !== 'connected' || !connection.connectedAt) {
      setElapsedMs(0);
      return;
    }
    const update = () => setElapsedMs(Date.now() - connection.connectedAt!);
    update();
    if (!pageVisible) return;
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [connection.status, connection.connectedAt, pageVisible]);

  const isConnected = connection.status === 'connected';
  const isConnecting = connection.status === 'connecting';

  const protocols: Array<{id: ProtocolFilter; label: string; desc: string}> = [
    {id: 'auto', label: t.protoAuto, desc: t.allConfigs},
    {id: 'wireguard', label: t.protoWireguard, desc: 'WireGuard + DNS Fallback'},
    {id: 'v2ray', label: t.protoV2ray, desc: 'VLESS · VMess · Trojan'},
    {id: 'json', label: t.protoJson, desc: 'Custom Xray JSON & Gaming'},
    {id: 'dns', label: t.protoDns, desc: 'IPv4 & IPv6 Parallel DNS TUN'},
    {id: 'doh', label: t.protoDoh, desc: 'DNS-over-HTTPS (RFC 8484)'},
  ];

  const isSecret = Boolean(selectedConfig?.secret);
  const country = selectedConfig && selectedConfig.countryCode !== 'DOH'
    ? getCountryInfo(selectedConfig.countryCode)
    : null;
  const countryLabel = selectedConfig
    ? selectedConfig.countryCode === 'DOH'
      ? t.protoDoh
      : country
        ? lang === 'fa'
          ? country.fa
          : country.en
        : ''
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
    if (isSecret) return t.protectedConfig;
    if (connection.activeDnsUsed) return connection.activeDnsUsed;
    if (!selectedConfig || selectedConfig.category === 'v2ray' || selectedConfig.category === 'json') {
      return null;
    }
    if (selectedConfig.protocol === 'DoH') return selectedConfig.dohUrl || selectedConfig.host;
    if (selectedConfig.protocol === 'DNS') return selectedConfig.dns?.primary || selectedConfig.host;
    if (selectedConfig.protocol === 'WireGuard') {
      return (selectedConfig.wireguard?.dns || '9.9.9.9').split(',')[0].trim();
    }
    return null;
  })();

  // ExpressVPN 12.72.1 concentric arch palette
  const archGradient = isConnected
    ? 'radial-gradient(circle at 50% 88%, #BCE8D5 0%, #72CEA8 28%, #1C9B6B 58%, #007A4F 95%)'
    : isConnecting
      ? 'radial-gradient(circle at 50% 88%, #FEF3C7 0%, #FCD34D 28%, #F59E0B 64%, #B45309 100%)'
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

  const maxWeekly = Math.max(60, ...weeklySeconds);
  const weekDayLetters = lang === 'fa'
    ? ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج']
    : ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  const activeProtoLabel = protocols.find((p) => p.id === protocolFilter)?.label || t.protoAuto;

  return (
    <div className="flex flex-col items-center pb-10">
      {/* ExpressVPN 12.72.1 Concentric Arch Hero Banner */}
      <div className="relative w-full h-64 sm:h-68 lg:h-58 flex flex-col items-center justify-end select-none">
        <div
          className="absolute inset-x-0 top-0 h-52 sm:h-56 lg:h-46 overflow-hidden lg:rounded-t-3xl transition-all duration-500"
          style={{background: archGradient}}
        >
          {/* Stepped concentric ExpressVPN rings */}
          <div className="absolute left-1/2 -translate-x-1/2 -bottom-24 w-[430px] h-[430px] rounded-full border border-white/25 bg-white/10 pointer-events-none" />
          <div className="absolute left-1/2 -translate-x-1/2 -bottom-24 w-[320px] h-[320px] rounded-full border border-white/30 bg-white/14 pointer-events-none" />
          <div className="absolute left-1/2 -translate-x-1/2 -bottom-24 w-[215px] h-[215px] rounded-full border border-white/40 bg-white/18 pointer-events-none" />
          {isConnected && (
            <div
              className={`absolute left-1/2 -translate-x-1/2 -bottom-16 w-[170px] h-[170px] rounded-full pointer-events-none ${
                pageVisible ? 'animate-express-ring' : ''
              }`}
              style={{backgroundColor: theme.connectedRing}}
            />
          )}
        </div>

        {/* Crisp White ExpressVPN Circular Power Button — icon stays upright; outer SVG arc rotates when connecting */}
        <button
          type="button"
          onClick={onToggleConnect}
          aria-label={isConnected ? t.disconnect : t.connect}
          className="relative z-10 w-28 h-28 rounded-full bg-white dark:bg-[#1E252D] flex items-center justify-center shadow-[0_14px_34px_rgba(0,0,0,0.18)] border border-black/5 dark:border-white/10 transition-transform duration-150 active:scale-95 focus-visible:outline-none cursor-pointer"
        >
          {isConnecting && (
            <svg
              viewBox="0 0 112 112"
              className="absolute inset-0 w-full h-full animate-arc-orbit pointer-events-none"
              aria-hidden="true"
            >
              <circle
                cx="56"
                cy="56"
                r="52"
                fill="none"
                stroke="#F59E0B"
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeDasharray="95 240"
              />
            </svg>
          )}
          {isConnected && (
            <svg
              viewBox="0 0 112 112"
              className="absolute inset-0 w-full h-full pointer-events-none"
              aria-hidden="true"
            >
              <circle
                cx="56"
                cy="56"
                r="52"
                fill="none"
                stroke={theme.connected}
                strokeWidth="3.5"
                strokeOpacity="0.85"
              />
            </svg>
          )}
          <Power
            className="w-11 h-11 stroke-[2.3]"
            style={{color: powerIconColor}}
          />
        </button>
      </div>

      {/* ExpressVPN Protection Status Row */}
      <div className="text-center space-y-1 mt-3 px-4">
        <div className="inline-flex items-center gap-2">
          {isConnected ? (
            <Lock className="w-5 h-5 shrink-0" style={{color: theme.connected}} />
          ) : (
            <Unlock
              className="w-5 h-5 shrink-0 text-slate-700 dark:text-slate-300"
              style={isConnecting ? {color: '#D97706'} : undefined}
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
              ? !isSecret && connection.activeDnsUsed
                ? `${t.dnsFallbackBanner} (${connection.activeDnsUsed})`
                : t.dnsFallbackBanner
              : isSecret
                ? `${activeCoreLabel} · ${t.protectedConfig}`
                : activeDnsDisplay
                  ? `${activeCoreLabel} · ${activeDnsDisplay}`
                  : `${activeCoreLabel} · ${selectedConfig?.protocol || ''}`
            : selectedConfig
              ? t.tapToConnect
              : t.selectConfigFirst}
        </p>
      </div>

      {/* Main ExpressVPN 12.72.1 Cards Stack */}
      <div className="w-full max-w-md px-4 sm:px-5 mt-4 space-y-3">
        {/* 1. Selected Location Card */}
        <button
          type="button"
          onClick={onOpenLocations}
          className="theme-surface w-full min-h-[64px] rounded-2xl border shadow-[0_4px_16px_rgba(0,0,0,0.04)] px-4 py-3 flex items-center justify-between gap-3 text-start transition-all duration-150 active:scale-[0.985] cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="theme-surface-alt w-10 h-8 rounded-lg flex items-center justify-center text-xl shrink-0">
              {selectedConfig
                ? selectedConfig.category === 'doh'
                  ? '🛡️'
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
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 shrink-0">
            <span>{t.changeBtn}</span>
            <MapPin className="w-4 h-4" style={{color: theme.accent}} />
          </div>
        </button>

        {/* 2. ExpressVPN-Style World Map Card with Glowing Pin & Callout */}
        <button
          type="button"
          onClick={onOpenLocations}
          className="theme-surface relative w-full h-36 overflow-hidden rounded-2xl border shadow-[0_4px_16px_rgba(0,0,0,0.04)] text-start transition-all duration-150 active:scale-[0.99] cursor-pointer"
        >
          {/* Soft World Continents Map Canvas */}
          <div
            className="absolute inset-0 opacity-65 dark:opacity-35"
            style={{
              background: darkMode
                ? 'linear-gradient(135deg, #13222B 0%, #192B36 100%)'
                : 'linear-gradient(135deg, #EBF4F2 0%, #DFECE8 100%)',
            }}
          />
          <svg
            aria-hidden="true"
            viewBox="0 0 380 140"
            className="pointer-events-none absolute inset-0 w-full h-full"
            fill={darkMode ? '#294452' : '#CFE3DC'}
          >
            {/* Stylized continents matching ExpressVPN map silhouette */}
            <path d="M22 25c18-9 42-6 52 5 8 9 3 22-8 27-14 7-33 2-42-10-6-8-7-17-2-22zM68 78c11-4 22 2 25 13 4 12-3 28-14 31-10 3-20-6-21-18-1-11 2-22 10-26zM145 18c22-10 58-7 76 6 12 8 15 24 5 34-12 12-36 17-56 12-20-5-37-19-34-34 2-7 5-14 9-18zM168 62c16-4 32 3 37 16 6 15-4 35-20 40-15 5-30-6-32-22-2-15 3-30 15-34zM245 24c28-11 66-5 86 10 15 11 13 31-4 40-22 12-56 10-77-4-16-11-18-33-5-46zM305 88c14-5 31-2 38 8 6 9 1 21-11 24-15 4-32-2-36-13-2-8 1-15 9-19z" />
          </svg>

          {/* Glowing Location Pin */}
          <div className="absolute start-8 sm:start-10 top-1/2 -translate-y-1/2 flex items-center justify-center">
            <span
              className={`w-11 h-11 rounded-full opacity-30 ${isConnected && pageVisible ? 'animate-express-ring' : ''}`}
              style={{backgroundColor: isConnected ? theme.connected : theme.accent}}
            />
            <span
              className="absolute w-6 h-6 rounded-full opacity-45"
              style={{backgroundColor: isConnected ? theme.connected : theme.accent}}
            />
            <span
              className="absolute w-3.5 h-3.5 rounded-full border-2 border-white shadow"
              style={{backgroundColor: isConnected ? theme.connected : theme.accent}}
            />
          </div>

          {/* Floating ExpressVPN Location & Endpoint Callout */}
          <div className="theme-surface absolute end-3.5 top-1/2 -translate-y-1/2 w-[62%] max-w-[235px] rounded-xl border shadow-lg px-3.5 py-2.5 space-y-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-base shrink-0">
                {selectedConfig?.category === 'doh' ? '🛡️' : country?.flag || '🌐'}
              </span>
              <span className="font-display font-bold text-[13px] text-slate-900 dark:text-slate-100 truncate">
                {selectedConfig
                  ? countryLabel || selectedConfig.name
                  : `${countryCount} ${t.countriesCountLabel} · ${configsCount}`}
              </span>
            </div>

            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {selectedConfig ? (
                isSecret ? (
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    🔒 {t.protectedConfig}
                  </span>
                ) : (
                  <span className="font-mono-num">
                    {selectedConfig.protocol} · {selectedConfig.host}
                  </span>
                )
              ) : (
                <span>{t.savedLocationsTitle}</span>
              )}
            </div>

            {selectedConfig && typeof selectedConfig.latencyMs === 'number' && (
              <div
                className="font-mono-num text-[11px] font-bold"
                style={{color: theme.connected}}
              >
                {selectedConfig.protocol === 'WireGuard' && selectedConfig.lastPingUsedDnsFallback
                  ? `DNS · ${selectedConfig.latencyMs} ms`
                  : `${selectedConfig.latencyMs} ms`}
              </div>
            )}
          </div>
        </button>

        {/* Live Traffic & Timer Row (shown when connected) */}
        {isConnected && (
          <div className="animate-fade-slide theme-surface w-full grid grid-cols-3 gap-2 rounded-2xl border shadow-[0_4px_16px_rgba(0,0,0,0.04)] px-3.5 py-3">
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

        {/* 3. ExpressVPN v12.72.1 2x2 Bento Grid (All functional — zero fake features) */}
        <div className="grid grid-cols-2 gap-3">
          {/* Card 1: Time Protected (Real tracked weekly session bars) */}
          <div className="theme-surface rounded-2xl border shadow-[0_4px_16px_rgba(0,0,0,0.04)] p-3.5 flex flex-col justify-between min-h-[118px]">
            <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300">
              <span className="truncate">{t.timeProtected}</span>
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{color: theme.connected}} />
            </div>
            <div className="flex items-end justify-between gap-2 mt-2">
              <div className="min-w-0">
                <div className="font-display font-bold text-base text-slate-900 dark:text-slate-100 leading-tight">
                  {formatWeeklyTotal(weeklySeconds, lang)}
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                  {t.thisWeek}
                </div>
              </div>

              <div className="flex items-end gap-1 h-12 shrink-0">
                {weeklySeconds.map((sec, i) => {
                  const pct = sec > 0 ? Math.max(18, Math.round((sec / maxWeekly) * 100)) : 0;
                  return (
                    <div key={i} className="flex flex-col items-center gap-0.5">
                      <div className="w-2 h-9 rounded-full bg-black/6 dark:bg-white/10 overflow-hidden flex items-end">
                        {pct > 0 && (
                          <div
                            className="w-full rounded-full transition-all duration-300"
                            style={{
                              height: `${pct}%`,
                              backgroundColor: theme.connected,
                            }}
                          />
                        )}
                      </div>
                      <span className="text-[8px] font-semibold text-slate-400">
                        {weekDayLetters[i]}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Card 2: Test Ping Card with ExpressVPN Green-Bordered Pill Button */}
          <div className="theme-surface rounded-2xl border shadow-[0_4px_16px_rgba(0,0,0,0.04)] p-3.5 flex flex-col justify-between min-h-[118px]">
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
                {selectedConfig && typeof selectedConfig.latencyMs === 'number' ? (
                  <span className="font-bold font-mono-num" style={{color: theme.connected}}>
                    {selectedConfig.protocol === 'WireGuard' && selectedConfig.lastPingUsedDnsFallback
                      ? `DNS · ${selectedConfig.latencyMs} ms`
                      : `${selectedConfig.latencyMs} ms`}
                  </span>
                ) : (
                  <span>{t.testLatency}</span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {selectedConfig ? selectedConfig.name : t.chooseLocation}
              </div>
            </div>

            <button
              type="button"
              onClick={selectedConfig ? onPingSelected : onOpenLocations}
              disabled={isPingingSelected}
              className="w-full min-h-[36px] px-3 rounded-full border-2 text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-60"
              style={{
                borderColor: theme.connected,
                color: theme.connected,
              }}
            >
              <Activity className={`w-3.5 h-3.5 ${isPingingSelected ? 'animate-pulse' : ''}`} />
              <span>
                {isPingingSelected
                  ? t.testingLatency
                  : selectedConfig
                    ? t.testLatency
                    : t.chooseLocation}
              </span>
            </button>
          </div>

          {/* Card 3: Active Core -> Settings Pill Button */}
          <div className="theme-surface rounded-2xl border shadow-[0_4px_16px_rgba(0,0,0,0.04)] p-3.5 flex flex-col justify-between min-h-[112px]">
            <div className="space-y-0.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {t.activeCore}
              </div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                {activeCoreLabel}
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenSettings}
              className="w-full min-h-[36px] px-3 rounded-full border-2 text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer"
              style={{
                borderColor: theme.connected,
                color: theme.connected,
              }}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{t.navSettings}</span>
            </button>
          </div>

          {/* Card 4: ExpressVPN Protocol Selector Card */}
          <button
            type="button"
            onClick={() => setProtocolSheetOpen(true)}
            className="theme-surface rounded-2xl border shadow-[0_4px_16px_rgba(0,0,0,0.04)] p-3.5 flex flex-col justify-between text-start min-h-[112px] transition-all active:scale-[0.98] cursor-pointer"
          >
            <div className="w-full flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>{t.protocol}</span>
              <ChevronRight className={`w-4 h-4 ${isRtl ? 'rotate-180' : ''}`} />
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {t.selectedLabel}
              </div>
              <div className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                {activeProtoLabel}
              </div>
            </div>
          </button>
        </div>

        {/* 4. Bottom ExpressVPN-Map-Styled Support, Creator & Free Configs Card */}
        <div className="theme-surface relative w-full overflow-hidden rounded-2xl border shadow-[0_4px_16px_rgba(0,0,0,0.04)] p-4 space-y-3">
          {/* Map-like soft background tint + stylized silhouette waves */}
          <div
            className="pointer-events-none absolute inset-0 opacity-65 dark:opacity-35"
            style={{
              background: darkMode
                ? 'linear-gradient(135deg, #13222B 0%, #192B36 100%)'
                : 'linear-gradient(135deg, #EBF4F2 0%, #DFECE8 100%)',
            }}
          />
          <svg
            aria-hidden="true"
            viewBox="0 0 380 140"
            className="pointer-events-none absolute inset-0 w-full h-full"
            fill={darkMode ? '#294452' : '#CFE3DC'}
          >
            <path d="M18 28c22-12 52-8 66 6 10 10 3 26-12 32-18 8-42 3-52-12-8-10-9-20-2-26zM265 18c26-10 64-4 82 12 14 12 11 32-6 41-20 11-52 8-72-6-16-11-18-35-4-47zM145 86c22-9 50-5 66 8 10 9 7 24-8 31-18 8-45 5-58-8-10-10-10-24 0-31z" />
          </svg>

          <div className="relative z-10 space-y-2.5">
            {/* Header row: Support Heading + Creator PICKO badge */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="relative flex items-center justify-center w-6 h-6 shrink-0">
                  <span
                    className="absolute w-6 h-6 rounded-full opacity-25"
                    style={{backgroundColor: theme.connected}}
                  />
                  <span
                    className="w-2.5 h-2.5 rounded-full border-2 border-white shadow"
                    style={{backgroundColor: theme.connected}}
                  />
                </span>
                <span className="font-display font-bold text-[13px] text-slate-900 dark:text-slate-100 truncate">
                  {t.supportCardHeading}
                </span>
              </div>

              <div className="theme-surface px-2.5 py-1 rounded-xl border shadow-xs flex items-center gap-1.5 text-[11px] shrink-0">
                <span className="text-slate-500 dark:text-slate-400">{t.creatorLabel}</span>
                <span className="font-display font-extrabold tracking-wide" style={{color: theme.accent}}>
                  PICKO
                </span>
              </div>
            </div>

            {/* Interactive Telegram Links */}
            <div className="space-y-2">
              <a
                href="https://t.me/KhodePICKO"
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (isNativeAndroid()) {
                    e.preventDefault();
                    nativeOpenExternalUrl('https://t.me/KhodePICKO');
                  }
                }}
                className="theme-surface w-full min-h-[46px] px-3.5 py-2 rounded-xl border shadow-xs flex items-center justify-between gap-3 transition-transform active:scale-[0.985]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0"
                    style={{backgroundColor: theme.connected}}
                  >
                    <MessageCircle className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      {t.supportTitle}
                    </div>
                    <div dir="ltr" className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400 truncate text-start">
                      t.me/KhodePICKO
                    </div>
                  </div>
                </div>
                <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
              </a>

              <a
                href="https://t.me/PickoGaming"
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (isNativeAndroid()) {
                    e.preventDefault();
                    nativeOpenExternalUrl('https://t.me/PickoGaming');
                  }
                }}
                className="theme-surface w-full min-h-[46px] px-3.5 py-2 rounded-xl border shadow-xs flex items-center justify-between gap-3 transition-transform active:scale-[0.985]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0"
                    style={{backgroundColor: theme.accent}}
                  >
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      {t.freeConfigSubTitle}
                    </div>
                    <div dir="ltr" className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400 truncate text-start">
                      t.me/PickoGaming
                    </div>
                  </div>
                </div>
                <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* ExpressVPN Clean 6-Protocol Picker Sheet (Portaled to body) */}
      {protocolSheetOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
            onClick={() => setProtocolSheetOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="animate-modal-pop theme-surface w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border shadow-2xl overflow-hidden safe-bottom-pad"
            >
              <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-600 rounded-full mx-auto mt-3" />
              <div className="flex items-center justify-between px-5 py-4 border-b border-black/8 dark:border-white/10">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4" style={{color: theme.accent}} />
                  <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                    {t.protocolModalTitle}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setProtocolSheetOpen(false)}
                  aria-label={t.close}
                  className="min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center text-slate-500 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-4 space-y-2 max-h-[75dvh] overflow-y-auto">
                {protocols.map((p) => {
                  const active = protocolFilter === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onChangeProtocol(p.id);
                        setProtocolSheetOpen(false);
                      }}
                      className="w-full min-h-[54px] px-4 py-2.5 rounded-2xl border flex items-center justify-between gap-3 text-start transition-all active:scale-[0.985] cursor-pointer"
                      style={{
                        borderColor: active ? theme.accent : 'var(--app-border)',
                        backgroundColor: active
                          ? darkMode
                            ? theme.accentSoftDark
                            : theme.accentSoftLight
                          : 'transparent',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                          {p.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {p.desc}
                        </div>
                      </div>
                      {active && (
                        <span
                          className="w-6 h-6 rounded-full text-white flex items-center justify-center shrink-0"
                          style={{backgroundColor: theme.accent}}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
