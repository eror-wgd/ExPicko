import {
  Activity,
  ChevronDown,
  Download,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import type {ProtocolFilter, SubscriptionItem, VpnConfig} from '../types/vpn.ts';
import {getCountryInfo} from '../utils/countries.ts';
import type {TranslationDict} from '../utils/i18n.ts';
import type {ThemePalette} from '../utils/themes.ts';

interface ServerListScreenProps {
  t: TranslationDict;
  lang: string;
  theme: ThemePalette;
  configs: VpnConfig[];
  subscriptions: SubscriptionItem[];
  selectedConfigId: string | null;
  connectedConfigId: string | null;
  protocolFilter: ProtocolFilter;
  pingingIds: Set<string>;
  isPingingAll: boolean;
  onChangeProtocol: (p: ProtocolFilter) => void;
  onSelectConfig: (cfg: VpnConfig) => void;
  onPingConfig: (cfg: VpnConfig) => void;
  onPingAll: (visibleConfigs: VpnConfig[]) => void;
  onEditConfig: (cfg: VpnConfig) => void;
  onExportConfig: (cfg: VpnConfig) => void;
  onDeleteConfig: (id: string) => void;
  onRefreshSub: (sub: SubscriptionItem) => void;
  onOpenFab: () => void;
}

export function ServerListScreen({
  t,
  lang,
  theme,
  configs,
  subscriptions,
  selectedConfigId,
  connectedConfigId,
  protocolFilter,
  pingingIds,
  isPingingAll,
  onChangeProtocol,
  onSelectConfig,
  onPingConfig,
  onPingAll,
  onEditConfig,
  onExportConfig,
  onDeleteConfig,
  onRefreshSub,
  onOpenFab,
}: ServerListScreenProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [locationTab, setLocationTab] = useState<'all' | 'subs'>('all');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const protocols: Array<{id: ProtocolFilter; label: string}> = [
    {id: 'auto', label: t.protoAuto},
    {id: 'wireguard', label: t.protoWireguard},
    {id: 'v2ray', label: t.protoV2ray},
    {id: 'json', label: t.protoJson},
    {id: 'dns', label: t.protoDns},
    {id: 'doh', label: t.protoDoh},
  ];

  const filteredConfigs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return configs.filter((cfg) => {
      if (protocolFilter !== 'auto' && cfg.category !== protocolFilter) {
        return false;
      }
      if (!q) return true;
      const country = getCountryInfo(cfg.countryCode);
      return (
        cfg.name.toLowerCase().includes(q) ||
        cfg.protocol.toLowerCase().includes(q) ||
        cfg.host.toLowerCase().includes(q) ||
        country.en.toLowerCase().includes(q) ||
        country.fa.toLowerCase().includes(q) ||
        cfg.countryCode.toLowerCase().includes(q) ||
        (cfg.subscriptionName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [configs, protocolFilter, searchQuery]);

  // 1. Dedicated DoH list (never placed inside any country group)
  const dohConfigs = useMemo(
    () => filteredConfigs.filter((c) => c.category === 'doh'),
    [filteredConfigs]
  );

  // 2. Country groups (only countries that have >= 1 config appear!)
  const countryGroups = useMemo(() => {
    const map = new Map<string, VpnConfig[]>();
    for (const cfg of filteredConfigs) {
      if (cfg.category === 'doh') continue;
      const code = cfg.countryCode || 'ZZ';
      const arr = map.get(code) || [];
      arr.push(cfg);
      map.set(code, arr);
    }
    return [...map.entries()]
      .map(([code, items]) => ({
        code,
        info: getCountryInfo(code),
        items,
      }))
      .sort((a, b) => {
        if (a.code === 'ZZ') return 1;
        if (b.code === 'ZZ') return -1;
        const nameA = lang === 'fa' ? a.info.fa : a.info.en;
        const nameB = lang === 'fa' ? b.info.fa : b.info.en;
        return nameA.localeCompare(nameB);
      });
  }, [filteredConfigs, lang]);

  // 3. Subscription groups (each subscription creates its own expandable group in the list)
  const subscriptionGroups = useMemo(() => {
    return subscriptions
      .map((sub) => ({
        sub,
        items: filteredConfigs.filter((c) => c.subscriptionId === sub.id),
      }))
      .filter((g) => g.items.length > 0);
  }, [subscriptions, filteredConfigs]);

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [key]: !(prev[key] ?? true),
    }));
  };

  const isExpanded = (key: string) => expandedGroups[key] ?? true;

  const renderConfigRow = (cfg: VpnConfig, keyPrefix: string) => {
    const isSelected = cfg.id === selectedConfigId;
    const isConnected = cfg.id === connectedConfigId;
    const isPinging = pingingIds.has(cfg.id);

    const latencyColor =
      typeof cfg.latencyMs === 'number'
        ? cfg.latencyMs < 180
          ? 'text-emerald-600 dark:text-emerald-400'
          : cfg.latencyMs < 450
            ? 'text-amber-600 dark:text-amber-400'
            : 'text-rose-600 dark:text-rose-400'
        : 'text-slate-400';

    return (
      <div
        key={`${keyPrefix}_${cfg.id}`}
        className={`flex items-center justify-between gap-2 ps-14 pe-3 py-2.5 border-t border-black/6 dark:border-white/8 transition-colors ${
          isSelected
            ? 'bg-emerald-500/[0.06] dark:bg-emerald-500/[0.08]'
            : 'bg-black/[0.015] dark:bg-white/[0.015] hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
        }`}
      >
        {/* Main tappable selection area */}
        <button
          type="button"
          onClick={() => onSelectConfig(cfg)}
          className="flex-1 min-w-0 min-h-[42px] flex items-center gap-2.5 text-start cursor-pointer"
        >
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0 border-2"
            style={{
              backgroundColor: isConnected
                ? theme.connected
                : isSelected
                  ? theme.accent
                  : 'transparent',
              borderColor: isConnected
                ? theme.connected
                : isSelected
                  ? theme.accent
                  : 'rgba(148,163,184,0.6)',
            }}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                {cfg.name}
              </span>
              {cfg.secret && (
                <Lock
                  className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                  aria-label={t.protectedConfig}
                />
              )}
            </div>
            {/* V2rayNG-style protocol tag right next to server info */}
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                {cfg.protocol}
              </span>
              {!cfg.secret && cfg.host && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-[130px] font-mono-num">{cfg.host}</span>
                </>
              )}
              {cfg.secret && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{t.protectedConfig}</span>
                </>
              )}
            </div>
          </div>
        </button>

        {/* Actions: Ping latency, Edit (if !secret), Export (if !secret), Delete */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onPingConfig(cfg)}
            title={t.ping}
            className="min-h-[38px] min-w-[44px] px-1.5 rounded-xl flex items-center justify-center text-xs font-mono-num hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            {isPinging ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-slate-400" />
            ) : typeof cfg.latencyMs === 'number' ? (
              <span className={`font-semibold ${latencyColor}`}>{cfg.latencyMs}ms</span>
            ) : cfg.latencyMs === null ? (
              <span className="text-rose-500 font-medium">×</span>
            ) : (
              <Activity className="w-4 h-4 text-slate-400" />
            )}
          </button>

          {!cfg.secret && (
            <>
              <button
                type="button"
                onClick={() => onEditConfig(cfg)}
                title={t.edit}
                aria-label={t.edit}
                className="min-h-[38px] min-w-[34px] rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onExportConfig(cfg)}
                title={t.export}
                aria-label={t.export}
                className="min-h-[38px] min-w-[34px] rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <Download className="w-4 h-4" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => onDeleteConfig(cfg.id)}
            title={t.delete}
            aria-label={t.delete}
            className="min-h-[38px] min-w-[34px] rounded-xl flex items-center justify-center text-slate-400 hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="relative flex flex-col h-full bg-white dark:bg-[#141A21] pb-24 lg:pb-20">
      {/* ExpressVPN Locations Header Bar */}
      <div className="px-4 pt-3.5 pb-2 border-b border-black/8 dark:border-white/10">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
            {lang === 'fa' ? 'موقعیت‌های VPN' : 'VPN Locations'}
          </h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onPingAll(filteredConfigs)}
              disabled={isPingingAll || filteredConfigs.length === 0}
              className="min-h-[38px] px-3 rounded-xl border border-black/10 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 hover:bg-black/[0.03] dark:hover:bg-white/10 disabled:opacity-45 cursor-pointer"
            >
              <Activity className={`w-3.5 h-3.5 ${isPingingAll ? 'animate-pulse' : ''}`} />
              <span>{isPingingAll ? t.pinging : t.pingAll}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchOpen(!searchOpen);
                if (searchOpen) setSearchQuery('');
              }}
              aria-label="Search"
              className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              {searchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Expandable Search Field */}
        {searchOpen && (
          <div className="relative mt-2.5">
            <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full min-h-[42px] ps-9 pe-3 rounded-xl border border-black/12 dark:border-white/12 bg-slate-50 dark:bg-white/5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
            />
          </div>
        )}

        {/* ExpressVPN Underline Tabs: ALL LOCATIONS / SUBSCRIPTIONS */}
        <div className="grid grid-cols-2 mt-2 -mx-4 border-b border-black/8 dark:border-white/10">
          <button
            type="button"
            onClick={() => setLocationTab('all')}
            className={`py-2.5 text-xs font-bold tracking-wide uppercase border-b-2 transition-colors cursor-pointer ${
              locationTab === 'all'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 dark:text-slate-400'
            }`}
            style={locationTab === 'all' ? {borderColor: theme.connected, color: theme.connected} : undefined}
          >
            {lang === 'fa' ? 'همه کشورها' : 'ALL LOCATIONS'}
          </button>
          <button
            type="button"
            onClick={() => setLocationTab('subs')}
            className={`py-2.5 text-xs font-bold tracking-wide uppercase border-b-2 transition-colors cursor-pointer ${
              locationTab === 'subs'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 dark:text-slate-400'
            }`}
            style={locationTab === 'subs' ? {borderColor: theme.connected, color: theme.connected} : undefined}
          >
            {lang === 'fa' ? 'لیست سابسکریبشن‌ها' : 'SUBSCRIPTIONS'}
          </button>
        </div>

        {/* Protocol Tabs Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-2.5 pb-1">
          {protocols.map((p) => {
            const active = protocolFilter === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onChangeProtocol(p.id)}
                className={`min-h-[32px] px-3 py-1 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'text-white'
                    : 'bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
                }`}
                style={active ? {backgroundColor: theme.accent} : undefined}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ExpressVPN Flat Hairline-Divided Accordions */}
      <div className="flex-1 overflow-y-auto divide-y divide-black/8 dark:divide-white/8">
        {filteredConfigs.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-2">
            <p className="font-display font-semibold text-base text-slate-800 dark:text-slate-100">
              {configs.length === 0 ? t.noConfigsTitle : t.noServersMatch}
            </p>
            {configs.length === 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                {t.noConfigsHint}
              </p>
            )}
          </div>
        ) : (
          <>
            {/* 1. Country Accordions (shown on ALL LOCATIONS, only countries with >= 1 config) */}
            {locationTab === 'all' &&
              countryGroups.map(({code, info, items}) => {
                const key = `country_${code}`;
                const open = isExpanded(key);
                const countryName = lang === 'fa' ? info.fa : info.en;
                return (
                  <div key={key}>
                    <button
                      type="button"
                      onClick={() => toggleGroup(key)}
                      className="w-full min-h-[64px] px-4 py-3 flex items-center justify-between gap-3 text-start hover:bg-black/[0.015] dark:hover:bg-white/[0.03] cursor-pointer"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <span className="w-9 h-7 rounded bg-slate-100 dark:bg-white/10 flex items-center justify-center text-xl shrink-0">
                          {info.flag}
                        </span>
                        <div className="min-w-0">
                          <div className="font-display font-semibold text-[15px] text-slate-900 dark:text-slate-100 truncate">
                            {countryName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                            {items.length} {lang === 'fa' ? 'سرور' : items.length === 1 ? 'location' : 'locations'}
                          </div>
                        </div>
                      </div>
                      <ChevronDown
                        className={`w-5 h-5 text-slate-500 shrink-0 transition-transform duration-150 ${
                          open ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {open && <div>{items.map((cfg) => renderConfigRow(cfg, key))}</div>}
                  </div>
                );
              })}

            {/* 2. Dedicated DoH Endpoints List (shown on ALL LOCATIONS, outside countries) */}
            {locationTab === 'all' && dohConfigs.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => toggleGroup('doh_list')}
                  className="w-full min-h-[64px] px-4 py-3 flex items-center justify-between gap-3 text-start hover:bg-black/[0.015] dark:hover:bg-white/[0.03] cursor-pointer"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span className="w-9 h-7 rounded bg-slate-100 dark:bg-white/10 flex items-center justify-center text-base shrink-0">
                      🛡️
                    </span>
                    <div className="min-w-0">
                      <div className="font-display font-semibold text-[15px] text-slate-900 dark:text-slate-100">
                        {t.dohSectionTitle}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                        {dohConfigs.length} {lang === 'fa' ? 'مورد' : 'endpoints'}
                      </div>
                    </div>
                  </div>
                  <ChevronDown
                    className={`w-5 h-5 text-slate-500 shrink-0 transition-transform duration-150 ${
                      isExpanded('doh_list') ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isExpanded('doh_list') && (
                  <div>{dohConfigs.map((cfg) => renderConfigRow(cfg, 'doh'))}</div>
                )}
              </div>
            )}

            {/* 3. Subscription Groups (shown in BOTH ALL LOCATIONS and SUBSCRIPTIONS tab) */}
            {subscriptionGroups.map(({sub, items}) => {
              const key = `sub_${sub.id}`;
              const open = isExpanded(key);
              return (
                <div key={key}>
                  <div className="flex items-center justify-between px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleGroup(key)}
                      className="flex-1 min-h-[40px] flex items-center gap-3.5 text-start cursor-pointer min-w-0"
                    >
                      <span className="w-9 h-7 rounded bg-slate-100 dark:bg-white/10 flex items-center justify-center text-base shrink-0">
                        📡
                      </span>
                      <div className="min-w-0">
                        <div className="font-display font-semibold text-[15px] text-slate-900 dark:text-slate-100 truncate">
                          {sub.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {t.subscriptionGroupBadge} · {items.length}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onRefreshSub(sub)}
                        aria-label="Refresh"
                        className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-4 h-4 ${sub.status === 'updating' ? 'animate-spin' : ''}`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleGroup(key)}
                        aria-label="Toggle"
                        className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 cursor-pointer"
                      >
                        <ChevronDown
                          className={`w-5 h-5 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </div>
                  </div>
                  {open && <div>{items.map((cfg) => renderConfigRow(cfg, key))}</div>}
                </div>
              );
            })}

            {locationTab === 'subs' && subscriptionGroups.length === 0 && (
              <div className="py-12 px-6 text-center text-xs text-slate-500 dark:text-slate-400">
                {t.subNoSubs}
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom-Center Floating Action Button (FAB) */}
      <div className="fixed lg:absolute bottom-20 lg:bottom-5 left-1/2 -translate-x-1/2 z-30">
        <button
          type="button"
          onClick={onOpenFab}
          aria-label={t.addConfigTitle}
          className="w-14 h-14 rounded-full text-white shadow-xl flex items-center justify-center transition-transform duration-150 hover:scale-105 active:scale-95 cursor-pointer"
          style={{
            backgroundColor: theme.accent,
            boxShadow: `0 10px 25px -4px ${theme.accent}70`,
          }}
        >
          <Plus className="w-7 h-7 stroke-[2.5]" />
        </button>
      </div>
    </div>
  );
}
