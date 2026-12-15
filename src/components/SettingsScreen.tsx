import {Moon, RotateCcw, Sun} from 'lucide-react';
import {useState} from 'react';
import type {AppLanguage, ExpressTheme, V2raySettings} from '../types/vpn.ts';
import {DEFAULT_V2RAY_SETTINGS} from '../types/vpn.ts';
import {SUPPORTED_LANGUAGES} from '../utils/i18n.ts';
import type {TranslationDict} from '../utils/i18n.ts';
import {EXPRESS_THEMES} from '../utils/themes.ts';
import type {ThemePalette} from '../utils/themes.ts';

interface SettingsScreenProps {
  t: TranslationDict;
  lang: AppLanguage;
  theme: ThemePalette;
  themeId: ExpressTheme;
  darkMode: boolean;
  v2raySettings: V2raySettings;
  onChangeTheme: (id: ExpressTheme) => void;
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
  darkMode,
  v2raySettings,
  onChangeTheme,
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
    <div className="p-4 sm:p-5 space-y-6 pb-24">
      <div className="flex items-center justify-between">
        <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
          {t.settingsTitle}
        </h2>
      </div>

      {/* Section 1: ExpressVPN Themes, Dark Mode & Languages (No Arabic) */}
      <section className="theme-surface rounded-2xl border overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-black/6 dark:border-white/8">
          <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
            {t.appearanceSection}
          </h3>
        </div>

        {/* ExpressVPN Theme Swatches */}
        <div className="p-4 space-y-3 border-b border-black/6 dark:border-white/8">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {t.themeLabel}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {Object.values(EXPRESS_THEMES).map((item) => {
              const active = item.id === themeId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeTheme(item.id)}
                  className="min-h-[48px] p-2.5 rounded-xl border text-start flex items-center gap-2.5 transition-all duration-150 active:scale-[0.97] cursor-pointer"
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
                        className="w-4 h-4 rounded-full border border-black/15"
                        style={{backgroundColor: hex}}
                      />
                    ))}
                  </div>
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {lang === 'fa' ? item.nameFa : item.nameEn}
                  </span>
                </button>
              );
            })}
          </div>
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
          {/* Prefer IPv6 */}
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

          {/* Enable local DNS */}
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

          {/* Enable FakeDNS (dimmed when local DNS disabled, matching screenshot) */}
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

          {/* VPN DNS (IPv4/IPv6 only) - default 9.9.9.9 */}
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

          {/* Add HTTP proxy to VPN */}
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

          {/* Bypass LAN in VPN mode */}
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

          {/* VPN Interface Address */}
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

          {/* VPN MTU (default 1500) */}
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

          {/* Use Hev TUN */}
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

          {/* Hev TUN log level */}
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

          {/* Routing Mode */}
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

          {/* Sniffing, Mux, Allow Insecure */}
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

          {/* Local Ports */}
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

      {/* Edit Dialog */}
      {dialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="animate-modal-pop theme-surface w-full max-w-sm rounded-3xl border p-5 space-y-4 shadow-2xl">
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
                      if (
                        dialog.key === 'vpnMtu' ||
                        dialog.key === 'socksPort' ||
                        dialog.key === 'httpPort'
                      ) {
                        const num = parseInt(val, 10);
                        if (!Number.isNaN(num) && num > 0) {
                          onUpdateV2ray({...v2raySettings, [dialog.key]: num});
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
        </div>
      )}
    </div>
  );
}
