import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  Download,
  Globe2,
  Lock,
  MoreVertical,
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

export type ServerViewMode = 'countries' | 'hide_subs' | 'only_subs';

interface ServerListScreenProps {
  t: TranslationDict;
  lang: string;
  theme: ThemePalette;
  configs: VpnConfig[];
  subscriptions: SubscriptionItem[];
  selectedConfigId: string | null;
  connectedConfigId: string | null;
  protocolFilter: ProtocolFilter;
  countryOrder: string[];
  pingingIds: Set<string>;
  isPingingAll: boolean;
  isDetectingExitIps?: boolean;
  onChangeProtocol: (p: ProtocolFilter) => void;
  onReorderCountry: (code: string, direction: 'up' | 'down', visibleOrder: string[]) => void;
  onSelectConfig: (cfg: VpnConfig) => void;
  onPingConfig: (cfg: VpnConfig) => void;
  onPingAll: (visibleConfigs: VpnConfig[]) => void;
  onDetectExitIps?: (visibleConfigs: VpnConfig[]) => void;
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
  countryOrder,
  pingingIds,
  isPingingAll,
  isDetectingExitIps = false,
  onChangeProtocol,
  onReorderCountry,
  onSelectConfig,
  onPingConfig,
  onPingAll,
  onDetectExitIps,
  onEditConfig,
  onExportConfig,
  onDeleteConfig,
  onRefreshSub,
  onOpenFab,
}: ServerListScreenProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<ServerViewMode>('countries');
  const [reorderMode, setReorderMode] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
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
      if (viewMode === 'hide_subs' && cfg.subscriptionId) {
        return false;
      }
      if (viewMode === 'only_subs' && !cfg.subscriptionId) {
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
  }, [configs, protocolFilter, viewMode, searchQuery]);

  const hasXrayVisible = useMemo(
    () => filteredConfigs.some((c) => c.category === 'v2ray' || c.category === 'json'),
    [filteredConfigs]
  );

  // Dedicated DoH list (outside country groups)
  const dohConfigs = useMemo(
    () => (viewMode === 'only_subs' ? [] : filteredConfigs.filter((c) => c.category === 'doh')),
    [filteredConfigs, viewMode]
  );

  // Country groups sorted by user's custom countryOrder first, then alphabetically
  const countryGroups = useMemo(() => {
    if (viewMode === 'only_subs') return [];
    const map = new Map<string, VpnConfig[]>();
    for (const cfg of filteredConfigs) {
      if (cfg.category === 'doh') continue;
      const code = cfg.countryCode || 'ZZ';
      const arr = map.get(code) || [];
      arr.push(cfg);
      map.set(code, arr);
    }

    const orderIdx = new Map<string, number>();
    countryOrder.forEach((c, idx) => orderIdx.set(c, idx));

    return [...map.entries()]
      .map(([code, items]) => ({
        code,
        info: getCountryInfo(code),
        items,
      }))
      .sort((a, b) => {
        const idxA = orderIdx.get(a.code);
        const idxB = orderIdx.get(b.code);
        if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
        if (idxA !== undefined) return -1;
        if (idxB !== undefined) return 1;
        if (a.code === 'ZZ') return 1;
        if (b.code === 'ZZ') return -1;
        const nameA = lang === 'fa' ? a.info.fa : a.info.en;
        const nameB = lang === 'fa' ? b.info.fa : b.info.en;
        return nameA.localeCompare(nameB);
      });
  }, [filteredConfigs, lang, countryOrder, viewMode]);

  const visibleCountryOrder = useMemo(
    () => countryGroups.map((g) => g.code),
    [countryGroups]
  );

  // Subscription groups (only shown in 'only_subs' view)
  const subscriptionGroups = useMemo(() => {
    if (viewMode !== 'only_subs') return [];
    return subscriptions
      .map((sub) => ({
        sub,
        items: filteredConfigs.filter((c) => c.subscriptionId === sub.id),
      }))
      .filter((g) => g.items.length > 0);
  }, [subscriptions, filteredConfigs, viewMode]);

  const selectedCountryKey = useMemo(() => {
    const sel = configs.find((c) => c.id === selectedConfigId);
    if (!sel) return null;
    if (sel.category === 'doh') return 'doh_list';
    return `country_${sel.countryCode || 'ZZ'}`;
  }, [configs, selectedConfigId]);

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [key]: !(prev[key] ?? (countryGroups.length <= 3 || key === selectedCountryKey)),
    }));
  };

  const isExpanded = (key: string) => {
    if (reorderMode) return false;
    if (searchQuery.trim().length > 0) return true;
    if (key in expandedGroups) return expandedGroups[key];
    if (viewMode === 'only_subs') return subscriptionGroups.length <= 2;
    return countryGroups.length <= 3 || key === selectedCountryKey;
  };

  const renderConfigRow = (cfg: VpnConfig, keyPrefix: string) => {
    const isSelected = cfg.id === selectedConfigId;
    const isConnected = cfg.id === connectedConfigId;
    const isPinging = pingingIds.has(cfg.id);
    const menuOpen = openMenuId === cfg.id;

    const latencyColor =
      typeof cfg.latencyMs === 'number'
        ? cfg.latencyMs < 180
          ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
          : cfg.latencyMs < 450
            ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10'
            : 'text-rose-600 dark:text-rose-400 bg-rose-500/10'
        : 'text-slate-400';

    return (
      <div
        key={`${keyPrefix}_${cfg.id}`}
        className={`relative flex items-center justify-between gap-2 ps-12 pe-3 py-2.5 border-t border-black/5 dark:border-white/6 transition-colors ${
          isSelected
            ? 'bg-emerald-500/[0.06] dark:bg-emerald-500/[0.09]'
            : 'bg-black/[0.01] dark:bg-white/[0.015] hover:bg-black/[0.025] dark:hover:bg-white/[0.035]'
        }`}
      >
        {/* Main tappable selection row */}
        <button
          type="button"
          onClick={() => {
            setOpenMenuId(null);
            onSelectConfig(cfg);
          }}
          className="flex-1 min-w-0 min-h-[40px] flex items-center gap-2.5 text-start cursor-pointer active:scale-[0.99] transition-transform"
        >
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0 border-2 transition-colors"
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
              <span className="text-[13.5px] font-medium text-slate-900 dark:text-slate-100 truncate">
                {cfg.name}
              </span>
              {cfg.secret && (
                <Lock
                  className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                  aria-label={t.protectedConfig}
                />
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              <span className="font-semibold text-slate-600 dark:text-slate-300">
                {cfg.protocol}
              </span>
              {!cfg.secret && cfg.host && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-[145px] font-mono-num">{cfg.host}</span>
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

        {/* Clean Decluttered Right Actions: Ping Chip + More Menu (⋮) */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onPingConfig(cfg)}
            title={t.ping}
            className={`min-h-[32px] px-2.5 rounded-lg flex items-center justify-center text-[11px] font-mono-num transition-colors cursor-pointer ${
              typeof cfg.latencyMs === 'number'
                ? latencyColor
                : 'hover:bg-black/5 dark:hover:bg-white/10 text-slate-400'
            }`}
          >
            {isPinging ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-slate-400" />
            ) : typeof cfg.latencyMs === 'number' ? (
              <span className="font-semibold">{cfg.latencyMs}ms</span>
            ) : cfg.latencyMs === null ? (
              <span className="text-rose-500 font-semibold">×</span>
            ) : (
              <Activity className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setOpenMenuId(menuOpen ? null : cfg.id)}
            aria-label="Actions"
            className="min-h-[34px] min-w-[34px] rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
        </div>

        {/* Clean Floating Popover Menu */}
        {menuOpen && (
          <div className="animate-modal-pop absolute end-3 top-11 z-40 min-w-[144px] rounded-xl border border-black/10 dark:border-white/15 bg-white dark:bg-[#1E252D] shadow-xl py-1 text-xs font-medium">
            {!cfg.secret && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuId(null);
                    onEditConfig(cfg);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{t.edit}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuId(null);
                    onExportConfig(cfg);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t.export}</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setOpenMenuId(null);
                onDeleteConfig(cfg.id);
              }}
              className="w-full px-3 py-2 flex items-center gap-2 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t.delete}</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="relative flex flex-col h-full bg-white dark:bg-[#141A21] pb-24 lg:pb-20">
      {/* ExpressVPN Locations Header Bar */}
      <div className="px-4 pt-3.5 pb-2.5 border-b border-black/8 dark:border-white/10 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
            {lang === 'fa' ? 'موقعیت‌های VPN' : 'VPN Locations'}
          </h2>
          <div className="flex items-center gap-1.5">
            {viewMode !== 'only_subs' && countryGroups.length > 1 && (
              <button
                type="button"
                onClick={() => setReorderMode((prev) => !prev)}
                className={`min-h-[36px] px-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                  reorderMode
                    ? 'text-white border-transparent'
                    : 'border-black/10 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-black/[0.03] dark:hover:bg-white/10'
                }`}
                style={reorderMode ? {backgroundColor: theme.connected} : undefined}
              >
                {reorderMode ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <ArrowUpDown className="w-3.5 h-3.5" />
                )}
                <span>{reorderMode ? t.doneReordering : t.reorderCountries}</span>
              </button>
            )}

            {onDetectExitIps && hasXrayVisible && (
              <button
                type="button"
                onClick={() => onDetectExitIps(filteredConfigs)}
                disabled={isDetectingExitIps}
                className="min-h-[36px] px-2.5 rounded-xl border border-black/10 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 hover:bg-black/[0.03] dark:hover:bg-white/10 disabled:opacity-45 cursor-pointer"
              >
                <Globe2 className={`w-3.5 h-3.5 ${isDetectingExitIps ? 'animate-spin' : ''}`} />
                <span>{isDetectingExitIps ? t.detectingExitIp : t.detectExitIp}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onPingAll(filteredConfigs)}
              disabled={isPingingAll || filteredConfigs.length === 0}
              className="min-h-[36px] px-2.5 rounded-xl border border-black/10 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 hover:bg-black/[0.03] dark:hover:bg-white/10 disabled:opacity-45 cursor-pointer"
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
              className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              {searchOpen ? <X className="w-4.5 h-4.5" /> : <Search className="w-4.5 h-4.5" />}
            </button>
          </div>
        </div>

        {/* Expandable Search Field */}
        {searchOpen && (
          <div className="relative animate-fade-slide">
            <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full min-h-[40px] ps-9 pe-3 rounded-xl border border-black/12 dark:border-white/12 bg-slate-50 dark:bg-white/5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
            />
          </div>
        )}

        {/* 3-Way View Segmented Bar: Countries / No Subs / Subs Only */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-white/[0.06]">
          {(
            [
              {id: 'countries', label: t.viewCountries},
              {id: 'hide_subs', label: t.viewHideSubs},
              {id: 'only_subs', label: t.viewOnlySubs},
            ] as const
          ).map((tab) => {
            const active = viewMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setViewMode(tab.id);
                  if (tab.id === 'only_subs') setReorderMode(false);
                }}
                className={`min-h-[32px] px-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-[#1E252D] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
                style={active ? {color: theme.connected} : undefined}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Protocol Tabs Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
          {protocols.map((p) => {
            const active = protocolFilter === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onChangeProtocol(p.id)}
                className={`min-h-[30px] px-3 py-1 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  active
                    ? 'text-white shadow-xs'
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

      {/* Flat Hairline-Divided Accordions */}
      <div
        className="flex-1 overflow-y-auto divide-y divide-black/8 dark:divide-white/8"
        onClick={(e) => {
          if (openMenuId && !(e.target as HTMLElement).closest('button')) {
            setOpenMenuId(null);
          }
        }}
      >
        {filteredConfigs.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-2 animate-fade-slide">
            <p className="font-display font-semibold text-base text-slate-800 dark:text-slate-100">
              {configs.length === 0
                ? t.noConfigsTitle
                : viewMode === 'only_subs' && subscriptions.length === 0
                  ? t.subNoSubs
                  : t.noServersMatch}
            </p>
            {configs.length === 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                {t.noConfigsHint}
              </p>
            )}
          </div>
        ) : (
          <>
            {/* Country Accordions (Countries & No Subs modes) */}
            {viewMode !== 'only_subs' &&
              countryGroups.map(({code, info, items}, index) => {
                const key = `country_${code}`;
                const open = isExpanded(key);
                const countryName = lang === 'fa' ? info.fa : info.en;
                return (
                  <div key={key} className="transition-all duration-200">
                    <div className="flex items-center justify-between px-4 py-3 hover:bg-black/[0.015] dark:hover:bg-white/[0.03] transition-colors">
                      <button
                        type="button"
                        onClick={() => !reorderMode && toggleGroup(key)}
                        className="flex-1 min-h-[40px] flex items-center gap-3.5 text-start cursor-pointer min-w-0"
                      >
                        <span className="w-9 h-7 rounded-md bg-slate-100 dark:bg-white/10 flex items-center justify-center text-xl shrink-0">
                          {info.flag}
                        </span>
                        <div className="min-w-0">
                          <div className="font-display font-semibold text-[15px] text-slate-900 dark:text-slate-100 truncate">
                            {countryName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                            {items.length} {lang === 'fa' ? 'سرور' : items.length === 1 ? 'server' : 'servers'}
                          </div>
                        </div>
                      </button>

                      {reorderMode ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => onReorderCountry(code, 'up', visibleCountryOrder)}
                            aria-label="Move up"
                            className="min-h-[36px] min-w-[36px] rounded-xl border border-black/10 dark:border-white/10 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer active:scale-90 transition-transform"
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={index === countryGroups.length - 1}
                            onClick={() => onReorderCountry(code, 'down', visibleCountryOrder)}
                            aria-label="Move down"
                            className="min-h-[36px] min-w-[36px] rounded-xl border border-black/10 dark:border-white/10 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer active:scale-90 transition-transform"
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleGroup(key)}
                          aria-label="Toggle"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-500 shrink-0 cursor-pointer"
                        >
                          <ChevronDown
                            className={`w-5 h-5 transition-transform duration-200 ${
                              open ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                      )}
                    </div>

                    {open && (
                      <div className="animate-fade-slide">
                        {items.map((cfg) => renderConfigRow(cfg, key))}
                      </div>
                    )}
                  </div>
                );
              })}

            {/* Dedicated DoH Endpoints List */}
            {viewMode !== 'only_subs' && dohConfigs.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => toggleGroup('doh_list')}
                  className="w-full min-h-[62px] px-4 py-3 flex items-center justify-between gap-3 text-start hover:bg-black/[0.015] dark:hover:bg-white/[0.03] cursor-pointer"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span className="w-9 h-7 rounded-md bg-slate-100 dark:bg-white/10 flex items-center justify-center text-base shrink-0">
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
                    className={`w-5 h-5 text-slate-500 shrink-0 transition-transform duration-200 ${
                      isExpanded('doh_list') ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isExpanded('doh_list') && (
                  <div className="animate-fade-slide">
                    {dohConfigs.map((cfg) => renderConfigRow(cfg, 'doh'))}
                  </div>
                )}
              </div>
            )}

            {/* Subscription Groups (Only shown in Subs Only mode — never duplicated below countries) */}
            {viewMode === 'only_subs' &&
              subscriptionGroups.map(({sub, items}) => {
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
                        <span className="w-9 h-7 rounded-md bg-slate-100 dark:bg-white/10 flex items-center justify-center text-base shrink-0">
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
                          className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-4 h-4 ${sub.status === 'updating' ? 'animate-spin' : ''}`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleGroup(key)}
                          aria-label="Toggle"
                          className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-slate-500 cursor-pointer"
                        >
                          <ChevronDown
                            className={`w-5 h-5 transition-transform duration-200 ${
                              open ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                    {open && (
                      <div className="animate-fade-slide">
                        {items.map((cfg) => renderConfigRow(cfg, key))}
                      </div>
                    )}
                  </div>
                );
              })}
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
