import {Check, Moon, RotateCcw, Sun} from 'lucide-react';
import {useState} from 'react';
import {createPortal} from 'react-dom';
import type {AppIconId, AppLanguage, ExpressTheme, V2raySettings} from '../types/vpn.ts';
import {DEFAULT_V2RAY_SETTINGS} from '../types/vpn.ts';
import {SUPPORTED_LANGUAGES} from '../utils/i18n.ts';
import type {TranslationDict} from '../utils/i18n.ts';
import {isNativeAndroid} from '../utils/nativeBridge.ts';
import {APP_ICONS, EXPRESS_THEMES} from '../utils/themes.ts';
import type {ThemePalette} from '../utils/themes.ts';

interface SettingsScreenProps {
  t: TranslationDict;
  lang: AppLanguage;
  theme: ThemePalette;
  themeId: ExpressTheme;
  appIconId: AppIconId;
  darkMode: boolean;
  v2raySettings: V2raySettings;
  onChangeTheme: (id: ExpressTheme) => void;
  onChangeAppIcon: (id: AppIconId) => void;
  onToggleDarkMode: () => void;
  onChangeLanguage: (lang: AppLanguage) => void;
  onUpdateV2ray: (next: V2raySettings) => void;
}

type DialogField =
  | null
  | {key: 'vpnDns'; title: string; value: string}
  | {key: 'vpnInterfaceAddress'; title: string; value: string}
  | {key: 'vpnMtu'; title: string; value: string}
  | {key: 'socksPort'; title: string; value: string}
  | {key: 'httpPort'; title: string; value: string}
  | {key: 'bypassLanMode'; title: string; options: Array<V2raySettings['bypassLanMode']>}
  | {key: 'hevTunLogLevel'; title: string; options: Array<V2raySettings['hevTunLogLevel']>}
  | {key: 'routingMode'; title: string; options: Array<V2raySettings['routingMode']>};

export function SettingsScreen({
  t,
  lang,
  theme,
  themeId,
  appIconId,
  darkMode,
  v2raySettings,
  onChangeTheme,
  onChangeAppIcon,
  onToggleDarkMode,
  onChangeLanguage,
  onUpdateV2ray,
}: SettingsScreenProps) {
  const [dialog, setDialog] = useState<DialogField>(null);
  const [textInput, setTextInput] = useState('');

  const openTextDialog = (
    key: 'vpnDns' | 'vpnInterfaceAddress' | 'vpnMtu' | 'socksPort' | 'httpPort',
    title: string,
    current: string
  ) => {
    setTextInput(current);
    setDialog({key, title, value: current});
  };

  const ToggleSwitch = ({
    checked,
    disabled,
    onChange,
  }: {
    checked: boolean;
    disabled?: boolean;
    onChange: () => void;
  }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={onChange}
      className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 ${
        disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
      }`}
      style={{
        backgroundColor: checked ? theme.accent : darkMode ? '#4B5563' : '#CBD5E1',
      }}
    >
      <div
        className={`w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? 'translate-x-5 rtl:-translate-x-5' : ''
        }`}
      />
    </button>
  );

  return (
    <div className="p-4 sm:p-5 space-y-6 pb-24 safe-top-pad">
      <div className="flex items-center justify-between">
        <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
          {t.settingsTitle}
        </h2>
      </div>

      {/* Section 1: 12 ExpressVPN Themes, Dark Mode & Languages */}
      <section className="theme-surface rounded-2xl border overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-black/6 dark:border-white/8">
          <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
            {t.appearanceSection}
          </h3>
        </div>

        {/* ExpressVPN Theme Swatches */}
        <div className="p-4 space-y-3 border-b border-black/6 dark:border-white/8">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {t.themeLabel} ({Object.keys(EXPRESS_THEMES).length})
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {Object.values(EXPRESS_THEMES).map((item) => {
              const active = item.id === themeId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeTheme(item.id)}
                  className="min-h-[48px] p-2.5 rounded-xl border text-start flex items-center gap-2 transition-all duration-150 active:scale-[0.97] cursor-pointer"
                  style={{
                    borderColor: active ? item.accent : 'var(--app-border)',
                    backgroundColor: active
                      ? darkMode
                        ? item.accentSoftDark
                        : item.accentSoftLight
                      : 'transparent',
                  }}
                >
                  <div className="flex -space-x-1 rtl:space-x-reverse shrink-0">
                    {item.previewSwatches.map((hex, i) => (
                      <span
                        key={i}
                        className="w-3.5 h-3.5 rounded-full border border-black/15"
                        style={{backgroundColor: hex}}
                      />
                    ))}
                  </div>
                  <span className="text-[11.5px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {lang === 'fa' ? item.nameFa : item.nameEn}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* App Icon Selector (Original + Theme Color Variants) */}
        <div className="p-4 space-y-3 border-b border-black/6 dark:border-white/8">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.appIconLabel} ({APP_ICONS.length})
            </div>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {APP_ICONS.map((item) => {
              const active = item.id === appIconId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeAppIcon(item.id)}
                  className="relative p-2 rounded-2xl border flex flex-col items-center gap-1.5 text-center transition-all duration-150 active:scale-[0.96] cursor-pointer"
                  style={{
                    borderColor: active ? item.accent : 'var(--app-border)',
                    backgroundColor: active
                      ? darkMode
                        ? 'rgba(255,255,255,0.06)'
                        : 'rgba(0,0,0,0.04)'
                      : 'transparent',
                  }}
                >
                  {active && (
                    <span
                      className="absolute top-1.5 end-1.5 w-4 h-4 rounded-full flex items-center justify-center text-white shadow-xs"
                      style={{backgroundColor: item.accent}}
                    >
                      <Check className="w-2.5 h-2.5" strokeWidth={3} />
                    </span>
                  )}
                  <img
                    src={item.src}
                    alt={lang === 'fa' ? item.nameFa : item.nameEn}
                    className="w-11 h-11 rounded-xl object-cover shadow-sm"
                    loading="lazy"
                    draggable={false}
                  />
                  <span className="text-[10.5px] font-semibold leading-tight text-slate-800 dark:text-slate-100 line-clamp-2">
                    {lang === 'fa' ? item.nameFa : item.nameEn}
                  </span>
                </button>
              );
            })}
          </div>
          {isNativeAndroid() && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {t.appIconNativeHint}
            </p>
          )}
        </div>

        {/* Dark / Light Mode */}
        <div className="px-4 py-3.5 flex items-center justify-between border-b border-black/6 dark:border-white/8">
          <div className="flex items-center gap-3">
            {darkMode ? (
              <Moon className="w-5 h-5 text-slate-300" />
            ) : (
              <Sun className="w-5 h-5 text-amber-500" />
            )}
            <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.darkModeLabel}
            </span>
          </div>
          <ToggleSwitch checked={darkMode} onChange={onToggleDarkMode} />
        </div>

        {/* Language Selector */}
        <div className="px-4 py-3.5 flex items-center justify-between gap-4">
          <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {t.languageLabel}
          </span>
          <select
            value={lang}
            onChange={(e) => onChangeLanguage(e.target.value as AppLanguage)}
            className="min-h-[40px] px-3 rounded-xl border border-black/12 dark:border-white/15 bg-white dark:bg-[#1E252D] text-sm text-slate-900 dark:text-slate-100"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Section 2: V2ray & JSON Core Settings */}
      <section className="theme-surface rounded-2xl border overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-black/6 dark:border-white/8 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
              {t.v2raySettingsSection}
            </h3>
            <button
              type="button"
              onClick={() => onUpdateV2ray(DEFAULT_V2RAY_SETTINGS)}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t.resetDefaults}
            </button>
          </div>
          <p className="text-[11px] text-amber-700 dark:text-amber-300/90 leading-relaxed">
            {t.v2raySettingsNote}
          </p>
        </div>

        <div className="divide-y divide-black/6 dark:divide-white/8">
          <div className="px-4 py-3.5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t.preferIpv6}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.preferIpv6Desc}
              </div>
            </div>
            <ToggleSwitch
              checked={v2raySettings.preferIpv6}
              onChange={() =>
                onUpdateV2ray({...v2raySettings, preferIpv6: !v2raySettings.preferIpv6})
              }
            />
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t.enableLocalDns}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.enableLocalDnsDesc}
              </div>
            </div>
            <ToggleSwitch
              checked={v2raySettings.enableLocalDns}
              onChange={() =>
                onUpdateV2ray({
                  ...v2raySettings,
                  enableLocalDns: !v2raySettings.enableLocalDns,
                  enableFakeDns: !v2raySettings.enableLocalDns
                    ? v2raySettings.enableFakeDns
                    : false,
                })
              }
            />
          </div>

          <div
            className={`px-4 py-3.5 flex items-center justify-between gap-4 ${
              !v2raySettings.enableLocalDns ? 'opacity-50' : ''
            }`}
          >
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t.enableFakeDns}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.enableFakeDnsDesc}
              </div>
            </div>
            <ToggleSwitch
              checked={v2raySettings.enableFakeDns}
              disabled={!v2raySettings.enableLocalDns}
              onChange={() =>
                onUpdateV2ray({...v2raySettings, enableFakeDns: !v2raySettings.enableFakeDns})
              }
            />
          </div>

          <button
            type="button"
            onClick={() => openTextDialog('vpnDns', t.vpnDns, v2raySettings.vpnDns)}
            className="w-full px-4 py-3.5 text-start hover:bg-black/[0.02] dark:hover:bg-white/[0.04] cursor-pointer"
          >
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.vpnDns}
            </div>
            <div className="text-xs font-mono-num text-slate-500 dark:text-slate-400 mt-0.5">
              {v2raySettings.vpnDns}
            </div>
          </button>

          <div className="px-4 py-3.5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t.addHttpProxy}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.addHttpProxyDesc}
              </div>
            </div>
            <ToggleSwitch
              checked={v2raySettings.addHttpProxyToVpn}
              onChange={() =>
                onUpdateV2ray({
                  ...v2raySettings,
                  addHttpProxyToVpn: !v2raySettings.addHttpProxyToVpn,
                })
              }
            />
          </div>

          <button
            type="button"
            onClick={() =>
              setDialog({
                key: 'bypassLanMode',
                title: t.bypassLan,
                options: ['Bypass', 'Do not bypass', 'Bypass LAN & Mainland'],
              })
            }
            className="w-full px-4 py-3.5 text-start hover:bg-black/[0.02] dark:hover:bg-white/[0.04] cursor-pointer"
          >
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.bypassLan}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {v2raySettings.bypassLanMode}
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              openTextDialog(
                'vpnInterfaceAddress',
                t.vpnInterfaceAddr,
                v2raySettings.vpnInterfaceAddress
              )
            }
            className="w-full px-4 py-3.5 text-start hover:bg-black/[0.02] dark:hover:bg-white/[0.04] cursor-pointer"
          >
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.vpnInterfaceAddr}
            </div>
            <div className="text-xs font-mono-num text-slate-500 dark:text-slate-400 mt-0.5">
              {v2raySettings.vpnInterfaceAddress}
            </div>
          </button>

          <button
            type="button"
            onClick={() => openTextDialog('vpnMtu', t.vpnMtu, String(v2raySettings.vpnMtu))}
            className="w-full px-4 py-3.5 text-start hover:bg-black/[0.02] dark:hover:bg-white/[0.04] cursor-pointer"
          >
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.vpnMtu}
            </div>
            <div className="text-xs font-mono-num text-slate-500 dark:text-slate-400 mt-0.5">
              {v2raySettings.vpnMtu}
            </div>
          </button>

          <div className="px-4 py-3.5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t.useHevTun}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.useHevTunDesc}
              </div>
            </div>
            <ToggleSwitch
              checked={v2raySettings.useHevTun}
              onChange={() =>
                onUpdateV2ray({...v2raySettings, useHevTun: !v2raySettings.useHevTun})
              }
            />
          </div>

          <button
            type="button"
            onClick={() =>
              setDialog({
                key: 'hevTunLogLevel',
                title: t.hevTunLogLevel,
                options: ['debug', 'info', 'warn', 'error', 'none'],
              })
            }
            className="w-full px-4 py-3.5 text-start hover:bg-black/[0.02] dark:hover:bg-white/[0.04] cursor-pointer"
          >
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.hevTunLogLevel}
            </div>
            <div className="text-xs font-mono-num text-slate-500 dark:text-slate-400 mt-0.5">
              {v2raySettings.hevTunLogLevel}
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setDialog({
                key: 'routingMode',
                title: t.routingMode,
                options: ['Global', 'Bypass LAN', 'Bypass Iran', 'Bypass China'],
              })
            }
            className="w-full px-4 py-3.5 text-start hover:bg-black/[0.02] dark:hover:bg-white/[0.04] cursor-pointer"
          >
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.routingMode}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {v2raySettings.routingMode}
            </div>
          </button>

          <div className="px-4 py-3.5 flex items-center justify-between gap-4">
            <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.sniffing}
            </span>
            <ToggleSwitch
              checked={v2raySettings.sniffingEnabled}
              onChange={() =>
                onUpdateV2ray({...v2raySettings, sniffingEnabled: !v2raySettings.sniffingEnabled})
              }
            />
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-4">
            <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.mux}
            </span>
            <ToggleSwitch
              checked={v2raySettings.muxEnabled}
              onChange={() =>
                onUpdateV2ray({...v2raySettings, muxEnabled: !v2raySettings.muxEnabled})
              }
            />
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-4">
            <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.allowInsecure}
            </span>
            <ToggleSwitch
              checked={v2raySettings.allowInsecure}
              onChange={() =>
                onUpdateV2ray({...v2raySettings, allowInsecure: !v2raySettings.allowInsecure})
              }
            />
          </div>

          <div className="grid grid-cols-2 divide-x rtl:divide-x-reverse divide-black/6 dark:divide-white/8">
            <button
              type="button"
              onClick={() =>
                openTextDialog('socksPort', t.socksPort, String(v2raySettings.socksPort))
              }
              className="px-4 py-3.5 text-start hover:bg-black/[0.02] dark:hover:bg-white/[0.04] cursor-pointer"
            >
              <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                {t.socksPort}
              </div>
              <div className="text-xs font-mono-num text-slate-500 dark:text-slate-400 mt-0.5">
                {v2raySettings.socksPort}
              </div>
            </button>
            <button
              type="button"
              onClick={() =>
                openTextDialog('httpPort', t.httpPort, String(v2raySettings.httpPort))
              }
              className="px-4 py-3.5 text-start hover:bg-black/[0.02] dark:hover:bg-white/[0.04] cursor-pointer"
            >
              <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                {t.httpPort}
              </div>
              <div className="text-xs font-mono-num text-slate-500 dark:text-slate-400 mt-0.5">
                {v2raySettings.httpPort}
              </div>
            </button>
          </div>
        </div>
      </section>

      {/* Edit Dialog — Portaled directly to document.body so it NEVER detaches/offsets in viewport */}
      {dialog &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4"
            onClick={() => setDialog(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="animate-modal-pop theme-surface w-full max-w-sm max-h-[85dvh] overflow-y-auto rounded-3xl border p-5 space-y-4 shadow-2xl"
            >
              <h4 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                {dialog.title}
              </h4>

              {'options' in dialog ? (
                <div className="space-y-1.5">
                  {dialog.options.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        onUpdateV2ray({...v2raySettings, [dialog.key]: opt});
                        setDialog(null);
                      }}
                      className="w-full min-h-[44px] px-3.5 rounded-xl text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <input
                    type={
                      dialog.key === 'vpnMtu' ||
                      dialog.key === 'socksPort' ||
                      dialog.key === 'httpPort'
                        ? 'number'
                        : 'text'
                    }
                    dir="ltr"
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 dark:border-white/15 bg-transparent font-mono-num text-sm text-slate-900 dark:text-slate-100"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setDialog(null)}
                      className="min-h-[42px] px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      {t.cancel}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const val = textInput.trim();
                        if (!val) return;
                        if (dialog.key === 'vpnMtu') {
                          const num = parseInt(val, 10);
                          if (!Number.isNaN(num)) {
                            onUpdateV2ray({
                              ...v2raySettings,
                              vpnMtu: Math.min(9000, Math.max(1280, num)),
                            });
                          }
                        } else if (dialog.key === 'socksPort' || dialog.key === 'httpPort') {
                          const num = parseInt(val, 10);
                          if (!Number.isNaN(num)) {
                            onUpdateV2ray({
                              ...v2raySettings,
                              [dialog.key]: Math.min(65535, Math.max(1024, num)),
                            });
                          }
                        } else {
                          onUpdateV2ray({...v2raySettings, [dialog.key]: val});
                        }
                        setDialog(null);
                      }}
                      className="min-h-[42px] px-5 rounded-xl text-sm font-semibold text-white cursor-pointer"
                      style={{backgroundColor: theme.accent}}
                    >
                      {t.save}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
