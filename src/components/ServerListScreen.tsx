import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckSquare,
  ChevronDown,
  Download,
  Globe2,
  Link2,
  Lock,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {type ReactNode, useMemo, useState} from 'react';
import {createPortal} from 'react-dom';
import type {ProtocolFilter, SubscriptionItem, VpnConfig} from '../types/vpn.ts';
import {getCountryInfo} from '../utils/countries.ts';
import {formatSubscriptionMeta} from '../utils/formatters.ts';
import type {TranslationDict} from '../utils/i18n.ts';
import type {ThemePalette} from '../utils/themes.ts';

export type ServerViewMode = 'countries' | 'subscriptions';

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
  onReorderCountry: (code: string, direction: 'up' | 'down', visibleOrder: string[]) => void;
  onSelectConfig: (cfg: VpnConfig) => void;
  onPingConfig: (cfg: VpnConfig) => void;
  onPingGroup: (groupConfigs: VpnConfig[]) => void;
  onPingAll: (visibleConfigs: VpnConfig[]) => void;
  onEditConfig: (cfg: VpnConfig) => void;
  onExportConfig: (cfg: VpnConfig) => void;
  onDeleteConfig: (id: string) => void;
  onDeleteConfigs: (ids: string[]) => void;
  onBatchExport: (configs: VpnConfig[]) => void;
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
  onReorderCountry,
  onSelectConfig,
  onPingConfig,
  onPingGroup,
  onPingAll,
  onEditConfig,
  onExportConfig,
  onDeleteConfig,
  onDeleteConfigs,
  onBatchExport,
  onRefreshSub,
  onOpenFab,
}: ServerListScreenProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<ServerViewMode>('countries');
  const [topMenuOpen, setTopMenuOpen] = useState(false);
  const [reorderMode, setReorderMode] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDeleteCountry, setConfirmDeleteCountry] = useState<{
    code: string;
    name: string;
    flag: string;
    items: VpnConfig[];
  } | null>(null);
  const [actionSheetConfig, setActionSheetConfig] = useState<VpnConfig | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const subscriptionMap = useMemo(
    () => new Map<string, SubscriptionItem>(subscriptions.map((s) => [s.id, s])),
    [subscriptions]
  );

  // Filter strictly by Home's selected protocolFilter + searchQuery
  const filteredConfigs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return configs.filter((cfg) => {
      if (protocolFilter !== 'auto' && cfg.category !== protocolFilter) {
        return false;
      }
      if (!q) return true;
      const country = getCountryInfo(cfg.countryCode);
      const nameLower = (cfg.name || '').toLowerCase();
      const protoLower = (cfg.protocol || '').toLowerCase();
      const hostLower = (cfg.host || '').toLowerCase();
      const codeLower = (cfg.countryCode || '').toLowerCase();
      return (
        nameLower.includes(q) ||
        protoLower.includes(q) ||
        (!cfg.secret && hostLower.includes(q)) ||
        country.en.toLowerCase().includes(q) ||
        country.fa.toLowerCase().includes(q) ||
        codeLower.includes(q) ||
        (cfg.subscriptionName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [configs, protocolFilter, searchQuery]);

  // DoH endpoints list (separate non-country DNS-over-HTTPS list)
  const dohConfigs = useMemo(
    () => (viewMode === 'countries' ? filteredConfigs.filter((c) => c.category === 'doh') : []),
    [filteredConfigs, viewMode]
  );

  // Countries View: ALL non-DoH protocols (V2ray, Json, WireGuard, DNS) grouped by country!
  const countryGroups = useMemo(() => {
    if (viewMode !== 'countries') return [];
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

  // Subscriptions View: each Subscription + Other (non-subscription configs)
  const subscriptionGroups = useMemo(() => {
    if (viewMode !== 'subscriptions') return [];
    return subscriptions
      .map((sub) => ({
        sub,
        items: filteredConfigs.filter((c) => c.subscriptionId === sub.id),
      }))
      .filter((g) => g.items.length > 0);
  }, [subscriptions, filteredConfigs, viewMode]);

  const otherConfigs = useMemo(
    () => (viewMode === 'subscriptions' ? filteredConfigs.filter((c) => !c.subscriptionId) : []),
    [filteredConfigs, viewMode]
  );

  const selectedGroupKey = useMemo(() => {
    const sel = configs.find((c) => c.id === selectedConfigId);
    if (!sel) return null;
    if (viewMode === 'subscriptions') {
      return sel.subscriptionId ? `sub_${sel.subscriptionId}` : 'sub_other';
    }
    if (sel.category === 'doh') return 'doh_list';
    return `country_${sel.countryCode || 'ZZ'}`;
  }, [configs, selectedConfigId, viewMode]);

  const totalGroupsCount =
    viewMode === 'countries'
      ? countryGroups.length + (dohConfigs.length > 0 ? 1 : 0)
      : subscriptionGroups.length + (otherConfigs.length > 0 ? 1 : 0);

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [key]: !(prev[key] ?? (totalGroupsCount <= 2 || key === selectedGroupKey)),
    }));
  };

  const isExpanded = (key: string) => {
    if (reorderMode) return false;
    if (searchQuery.trim().length > 0) return true;
    if (key in expandedGroups) return expandedGroups[key];
    return totalGroupsCount <= 2 || key === selectedGroupKey;
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectGroup = (items: VpnConfig[]) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = items.length > 0 && items.every((c) => next.has(c.id));
      for (const item of items) {
        if (allSelected) next.delete(item.id);
        else next.add(item.id);
      }
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const allSelected =
        filteredConfigs.length > 0 && filteredConfigs.every((c) => prev.has(c.id));
      if (allSelected) return new Set();
      return new Set(filteredConfigs.map((c) => c.id));
    });
  };

  const selectedVisibleCount = useMemo(
    () => configs.filter((c) => selectedIds.has(c.id)).length,
    [configs, selectedIds]
  );

  const renderConfigRow = (cfg: VpnConfig, keyPrefix: string) => {
    const isSelected = cfg.id === selectedConfigId;
    const isMultiSelected = selectedIds.has(cfg.id);
    const isConnected = cfg.id === connectedConfigId;
    const isPinging = pingingIds.has(cfg.id);
    const sub = cfg.subscriptionId ? subscriptionMap.get(cfg.subscriptionId) : undefined;
    const subFormatted = sub ? formatSubscriptionMeta(sub, lang) : null;
    const country = cfg.category !== 'doh' ? getCountryInfo(cfg.countryCode) : null;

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
        className="relative flex items-center justify-between gap-2 ps-4 pe-2.5 py-2.5 border-t border-black/5 dark:border-white/6 transition-colors"
        style={
          (selectionMode ? isMultiSelected : isSelected)
            ? {backgroundColor: 'var(--app-accent-soft)'}
            : undefined
        }
      >
        <button
          type="button"
          onClick={() => (selectionMode ? toggleSelectId(cfg.id) : onSelectConfig(cfg))}
          className="flex-1 min-w-0 min-h-[42px] flex items-center gap-2.5 text-start cursor-pointer active:scale-[0.985] transition-transform duration-150"
        >
          {selectionMode ? (
            <span
              className="w-5 h-5 rounded-md shrink-0 border-2 flex items-center justify-center transition-colors"
              style={{
                backgroundColor: isMultiSelected ? theme.accent : 'transparent',
                borderColor: isMultiSelected ? theme.accent : 'rgba(148,163,184,0.65)',
              }}
            >
              {isMultiSelected && <Check className="w-3.5 h-3.5 text-white stroke-[3]" />}
            </span>
          ) : (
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
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              {viewMode === 'subscriptions' && country && (
                <span className="text-sm shrink-0">{country.flag}</span>
              )}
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

            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              <span className="font-semibold" style={{color: theme.accent}}>
                {cfg.protocol}
              </span>
              {!cfg.secret &&
                cfg.host &&
                !(
                  isConnected &&
                  (cfg.protocol === 'DNS' ||
                    cfg.protocol === 'DoH' ||
                    cfg.protocol === 'WireGuard')
                ) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[140px] font-mono-num">{cfg.host}</span>
                  </>
                )}
              {cfg.secret && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{t.protectedConfig}</span>
                </>
              )}
            </div>

            {/* In Countries View, show Subscription name + formatted quota/time cleanly */}
            {viewMode === 'countries' && sub && (
              <div className="mt-1 inline-flex max-w-full items-center gap-1.5 rounded-md bg-black/[0.04] dark:bg-white/[0.07] px-2 py-0.5 text-[10.5px] text-slate-600 dark:text-slate-300">
                <span className="font-semibold truncate max-w-[100px]">{sub.name}</span>
                {subFormatted?.compactSummary && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate font-mono-num">{subFormatted.compactSummary}</span>
                  </>
                )}
              </div>
            )}
          </div>
        </button>

        {/* Ping Single + Row More Menu (hidden in selectionMode) */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onPingConfig(cfg)}
            title={t.ping}
            className={`min-h-[32px] px-2.5 rounded-lg flex items-center justify-center text-[11px] font-mono-num transition-all active:scale-95 cursor-pointer ${
              typeof cfg.latencyMs === 'number'
                ? latencyColor
                : 'hover:bg-black/5 dark:hover:bg-white/10 text-slate-400'
            }`}
          >
            {isPinging ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-slate-400" />
            ) : typeof cfg.latencyMs === 'number' ? (
              <span className="font-semibold">
                {cfg.protocol === 'WireGuard' && cfg.lastPingUsedDnsFallback
                  ? `DNS · ${cfg.latencyMs}ms`
                  : `${cfg.latencyMs}ms`}
              </span>
            ) : cfg.latencyMs === null ? (
              <span className="text-rose-500 font-semibold">×</span>
            ) : (
              <Activity className="w-3.5 h-3.5" />
            )}
          </button>

          {!selectionMode && (
            <button
              type="button"
              onClick={() => setActionSheetConfig(cfg)}
              aria-label="Actions"
              className="min-h-[34px] min-w-[34px] rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderAnimatedGroup = (
    key: string,
    icon: string,
    title: string,
    subtitle: ReactNode,
    items: VpnConfig[],
    rightExtra?: ReactNode,
    showGroupPing = true,
    groupExtraAction?: ReactNode
  ) => {
    const open = isExpanded(key);
    const groupIsPinging = items.some((c) => pingingIds.has(c.id));
    const groupAllSelected = items.length > 0 && items.every((c) => selectedIds.has(c.id));

    return (
      <div key={key} className="theme-surface rounded-2xl border overflow-hidden shadow-xs">
        <div className="flex items-center justify-between px-3.5 py-2.5 hover:bg-black/[0.015] dark:hover:bg-white/[0.03] transition-colors gap-2">
          <button
            type="button"
            onClick={() => !reorderMode && toggleGroup(key)}
            className="flex-1 min-h-[42px] flex items-center gap-3 text-start cursor-pointer min-w-0"
          >
            <span className="theme-surface-alt w-9 h-7 rounded-lg flex items-center justify-center text-lg shrink-0">
              {icon}
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-display font-semibold text-[14.5px] text-slate-900 dark:text-slate-100 truncate">
                {title}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {subtitle}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            {selectionMode && items.length > 0 && (
              <button
                type="button"
                onClick={() => toggleSelectGroup(items)}
                aria-label={t.selectAll}
                className="min-h-[34px] min-w-[34px] rounded-xl flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <span
                  className="w-5 h-5 rounded-md border-2 flex items-center justify-center transition-colors"
                  style={{
                    backgroundColor: groupAllSelected ? theme.accent : 'transparent',
                    borderColor: groupAllSelected ? theme.accent : 'rgba(148,163,184,0.65)',
                  }}
                >
                  {groupAllSelected && <Check className="w-3.5 h-3.5 text-white stroke-[3]" />}
                </span>
              </button>
            )}

            {!selectionMode && showGroupPing && !reorderMode && items.length > 0 && (
              <button
                type="button"
                onClick={() => onPingGroup(items)}
                disabled={groupIsPinging}
                title={t.pingCountry}
                className="theme-surface-alt min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 active:scale-95 transition-transform cursor-pointer disabled:opacity-60"
              >
                <Activity
                  className={`w-3.5 h-3.5 ${groupIsPinging ? 'animate-pulse' : ''}`}
                  style={{color: theme.accent}}
                />
                <span>{viewMode === 'countries' ? t.pingCountry : t.pingSub}</span>
              </button>
            )}

            {!selectionMode && !reorderMode && groupExtraAction}

            {rightExtra || (
              <button
                type="button"
                onClick={() => toggleGroup(key)}
                aria-label="Toggle"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-500 shrink-0 cursor-pointer"
              >
                <ChevronDown
                  className={`w-5 h-5 transition-transform duration-300 ease-out ${
                    open ? 'rotate-180' : ''
                  }`}
                />
              </button>
            )}
          </div>
        </div>

        <div className="accordion-panel" data-open={open}>
          <div className="accordion-inner">
            {open && items.map((cfg) => renderConfigRow(cfg, key))}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="relative flex flex-col h-full min-h-0">
      {/* Clean ExpressVPN Locations Header */}
      <div className="theme-surface px-4 pt-3.5 pb-3 border-b space-y-2.5 shrink-0 safe-top-pad">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100 truncate">
              {t.navServers}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {selectionMode
                ? `${selectedVisibleCount} ${t.selectedCountLabel}`
                : `${viewMode === 'countries' ? t.viewByCountries : t.viewBySubscriptions}${
                    protocolFilter !== 'auto' ? ` · ${protocolFilter.toUpperCase()}` : ''
                  }`}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {selectionMode ? (
              <>
                <button
                  type="button"
                  onClick={toggleSelectAllVisible}
                  disabled={filteredConfigs.length === 0}
                  className="theme-surface-alt min-h-[34px] px-2.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 active:scale-95 disabled:opacity-45 cursor-pointer"
                >
                  <CheckSquare className="w-3.5 h-3.5" style={{color: theme.accent}} />
                  <span>
                    {filteredConfigs.length > 0 && filteredConfigs.every((c) => selectedIds.has(c.id))
                      ? t.deselectAll
                      : t.selectAll}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode(false);
                    setSelectedIds(new Set());
                  }}
                  className="min-h-[34px] px-2.5 rounded-xl text-xs font-semibold text-white flex items-center gap-1 active:scale-95 cursor-pointer"
                  style={{backgroundColor: theme.accent}}
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{t.doneSelecting}</span>
                </button>
              </>
            ) : (
              <>
                {reorderMode && (
                  <button
                    type="button"
                    onClick={() => setReorderMode(false)}
                    className="min-h-[34px] px-2.5 rounded-xl text-xs font-semibold text-white flex items-center gap-1 active:scale-95 cursor-pointer"
                    style={{backgroundColor: theme.connected}}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{t.doneReordering}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onPingAll(filteredConfigs)}
                  disabled={isPingingAll || filteredConfigs.length === 0}
                  className="theme-surface-alt min-h-[34px] px-2.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 active:scale-95 transition-transform disabled:opacity-45 cursor-pointer"
                >
                  <Activity
                    className={`w-3.5 h-3.5 ${isPingingAll ? 'animate-pulse' : ''}`}
                    style={{color: theme.accent}}
                  />
                  <span>{isPingingAll ? t.pinging : t.pingAll}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen(!searchOpen);
                    if (searchOpen) setSearchQuery('');
                  }}
                  aria-label="Search"
                  className="min-h-[34px] min-w-[34px] rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  {searchOpen ? <X className="w-4.5 h-4.5" /> : <Search className="w-4.5 h-4.5" />}
                </button>

                {/* Top-right ⋮ menu: switch between Countries View & Subscriptions View + Multi-Select + Reorder */}
                <button
                  type="button"
                  onClick={() => setTopMenuOpen(true)}
                  aria-label="View options"
                  className="min-h-[34px] min-w-[34px] rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <MoreVertical className="w-4.5 h-4.5" />
                </button>
              </>
            )}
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
              className="theme-surface-alt w-full min-h-[38px] ps-9 pe-3 rounded-xl border border-black/8 dark:border-white/10 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
            />
          </div>
        )}
      </div>

      {/* Smooth Momentum-Scrolling Server List */}
      <div className="flex-1 min-h-0 overflow-y-auto smooth-scroll p-3.5 pb-28 lg:pb-24 space-y-2.5">
        {filteredConfigs.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-2 animate-fade-slide">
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
            {/* COUNTRIES VIEW */}
            {viewMode === 'countries' && (
              <>
                {countryGroups.map(({code, info, items}, index) => {
                  const key = `country_${code}`;
                  const countryName = lang === 'fa' ? info.fa : info.en;
                  const rightExtra = reorderMode ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => onReorderCountry(code, 'up', visibleCountryOrder)}
                        aria-label="Move up"
                        className="min-h-[34px] min-w-[34px] rounded-xl border border-black/10 dark:border-white/10 flex items-center justify-center text-slate-700 dark:text-slate-200 disabled:opacity-30 cursor-pointer active:scale-90 transition-transform"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={index === countryGroups.length - 1}
                        onClick={() => onReorderCountry(code, 'down', visibleCountryOrder)}
                        aria-label="Move down"
                        className="min-h-[34px] min-w-[34px] rounded-xl border border-black/10 dark:border-white/10 flex items-center justify-center text-slate-700 dark:text-slate-200 disabled:opacity-30 cursor-pointer active:scale-90 transition-transform"
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                    </div>
                  ) : undefined;

                  const deleteCountryBtn = (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDeleteCountry({
                          code,
                          name: countryName,
                          flag: info.flag,
                          items,
                        })
                      }
                      title={t.delete}
                      aria-label={t.delete}
                      className="min-h-[32px] min-w-[32px] rounded-lg flex items-center justify-center text-rose-500/80 hover:text-rose-600 hover:bg-rose-500/10 active:scale-95 transition-transform cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  );

                  return renderAnimatedGroup(
                    key,
                    info.flag,
                    countryName,
                    `${items.length} ${lang === 'fa' ? 'سرور' : items.length === 1 ? 'server' : 'servers'}`,
                    items,
                    rightExtra,
                    true,
                    deleteCountryBtn
                  );
                })}

                {dohConfigs.length > 0 &&
                  renderAnimatedGroup(
                    'doh_list',
                    '🛡️',
                    t.dohSectionTitle,
                    `${dohConfigs.length} ${lang === 'fa' ? 'مورد' : 'endpoints'}`,
                    dohConfigs
                  )}
              </>
            )}

            {/* SUBSCRIPTIONS VIEW (Subscriptions with formatted stats + Other group) */}
            {viewMode === 'subscriptions' && (
              <>
                {subscriptionGroups.map(({sub, items}) => {
                  const key = `sub_${sub.id}`;
                  const open = isExpanded(key);
                  const formatted = formatSubscriptionMeta(sub, lang);
                  const subtitle = formatted.compactSummary
                    ? `${items.length} · ${formatted.compactSummary}`
                    : `${items.length} ${lang === 'fa' ? 'سرور' : 'servers'}`;

                  return renderAnimatedGroup(
                    key,
                    '📡',
                    sub.name,
                    subtitle,
                    items,
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onRefreshSub(sub)}
                        aria-label="Refresh"
                        className="min-h-[34px] min-w-[34px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-4 h-4 ${sub.status === 'updating' ? 'animate-spin' : ''}`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleGroup(key)}
                        aria-label="Toggle"
                        className="min-h-[34px] min-w-[34px] rounded-xl flex items-center justify-center text-slate-500 cursor-pointer"
                      >
                        <ChevronDown
                          className={`w-5 h-5 transition-transform duration-300 ease-out ${
                            open ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}

                {otherConfigs.length > 0 &&
                  renderAnimatedGroup(
                    'sub_other',
                    '🌐',
                    t.otherConfigsGroup,
                    `${otherConfigs.length} ${lang === 'fa' ? 'سرور' : otherConfigs.length === 1 ? 'server' : 'servers'}`,
                    otherConfigs
                  )}
              </>
            )}
          </>
        )}
      </div>

      {/* Multi-Select Bottom Action Bar */}
      {selectionMode ? (
        <div className="fixed lg:absolute bottom-[calc(4.5rem+var(--safe-bottom))] lg:bottom-4 inset-x-3.5 z-35">
          <div className="theme-surface rounded-2xl border shadow-2xl px-3.5 py-2.5 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 px-1 truncate">
              {selectedVisibleCount} {t.selectedCountLabel}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={selectedVisibleCount === 0}
                onClick={() => {
                  const chosen = configs.filter((c) => selectedIds.has(c.id));
                  onBatchExport(chosen);
                }}
                className="min-h-[38px] px-3.5 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 disabled:opacity-45 active:scale-95 transition-transform cursor-pointer"
                style={{backgroundColor: theme.accent}}
              >
                <Download className="w-4 h-4" />
                <span>{t.exportSelected}</span>
              </button>
              <button
                type="button"
                disabled={selectedVisibleCount === 0}
                onClick={() => {
                  const idsToDelete = configs
                    .filter((c) => selectedIds.has(c.id))
                    .map((c) => c.id);
                  onDeleteConfigs(idsToDelete);
                  setSelectedIds(new Set());
                  setSelectionMode(false);
                }}
                className="min-h-[38px] px-3.5 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 flex items-center gap-1.5 disabled:opacity-45 active:scale-95 transition-transform cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>{t.deleteSelected}</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Bottom-Corner + Button (never overlapping the middle of the list) */
        <div className="fixed lg:absolute bottom-20 lg:bottom-6 end-5 z-30 safe-bottom-pad">
          <button
            type="button"
            onClick={onOpenFab}
            aria-label={t.addConfigTitle}
            className="w-14 h-14 rounded-2xl text-white shadow-xl flex items-center justify-center transition-transform duration-150 hover:scale-105 active:scale-90 cursor-pointer"
            style={{
              backgroundColor: theme.accent,
              boxShadow: `0 10px 25px -4px ${theme.accent}70`,
            }}
          >
            <Plus className="w-7 h-7 stroke-[2.5]" />
          </button>
        </div>
      )}

      {/* Top-Right ⋮ View Switcher Sheet (Portaled to body) */}
      {topMenuOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
            onClick={() => setTopMenuOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="animate-modal-pop theme-surface w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl border shadow-2xl overflow-hidden p-4 space-y-2 safe-bottom-pad"
            >
              <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-600 rounded-full mx-auto mb-2" />
              <button
                type="button"
                onClick={() => {
                  setViewMode('countries');
                  setTopMenuOpen(false);
                }}
                className="w-full min-h-[48px] px-4 rounded-2xl flex items-center justify-between text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Globe2 className="w-4.5 h-4.5" style={{color: theme.accent}} />
                  <span>{t.viewByCountries}</span>
                </span>
                {viewMode === 'countries' && (
                  <Check className="w-4.5 h-4.5" style={{color: theme.connected}} />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setViewMode('subscriptions');
                  setReorderMode(false);
                  setTopMenuOpen(false);
                }}
                className="w-full min-h-[48px] px-4 rounded-2xl flex items-center justify-between text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Link2 className="w-4.5 h-4.5" style={{color: theme.accent}} />
                  <span>{t.viewBySubscriptions}</span>
                </span>
                {viewMode === 'subscriptions' && (
                  <Check className="w-4.5 h-4.5" style={{color: theme.connected}} />
                )}
              </button>

              {configs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setReorderMode(false);
                    setSelectionMode(true);
                    setSelectedIds(new Set());
                    setTopMenuOpen(false);
                  }}
                  className="w-full min-h-[48px] px-4 rounded-2xl flex items-center justify-between text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <span className="flex items-center gap-3">
                    <CheckSquare className="w-4.5 h-4.5" style={{color: theme.accent}} />
                    <span>{t.selectConfigs}</span>
                  </span>
                </button>
              )}

              {viewMode === 'countries' && countryGroups.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setReorderMode((prev) => !prev);
                    setTopMenuOpen(false);
                  }}
                  className="w-full min-h-[48px] px-4 rounded-2xl flex items-center justify-between text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <span className="flex items-center gap-3">
                    <ArrowUpDown className="w-4.5 h-4.5" style={{color: theme.accent}} />
                    <span>{reorderMode ? t.doneReordering : t.reorderCountries}</span>
                  </span>
                </button>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Direct Country Delete Confirmation Sheet (Portaled to body) */}
      {confirmDeleteCountry &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
            onClick={() => setConfirmDeleteCountry(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="animate-modal-pop theme-surface w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl border shadow-2xl overflow-hidden p-5 space-y-4 safe-bottom-pad"
            >
              <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-600 rounded-full mx-auto -mt-1" />
              <div className="flex items-center gap-3">
                <span className="theme-surface-alt w-11 h-9 rounded-xl flex items-center justify-center text-2xl shrink-0">
                  {confirmDeleteCountry.flag}
                </span>
                <div className="min-w-0">
                  <div className="font-display font-bold text-base text-slate-900 dark:text-slate-100 truncate">
                    {t.deleteCountryConfirmTitle}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {confirmDeleteCountry.name} ({confirmDeleteCountry.items.length})
                  </div>
                </div>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {t.deleteCountryConfirmDesc}
              </p>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCountry(null)}
                  className="min-h-[42px] px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ids = confirmDeleteCountry.items.map((c) => c.id);
                    setConfirmDeleteCountry(null);
                    onDeleteConfigs(ids);
                  }}
                  className="min-h-[42px] px-5 rounded-xl text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 cursor-pointer"
                >
                  {t.delete}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Row ⋮ Action Sheet (Portaled to body — NEVER clipped inside accordion-inner) */}
      {actionSheetConfig &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
            onClick={() => setActionSheetConfig(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="animate-modal-pop theme-surface w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl border shadow-2xl overflow-hidden p-4 space-y-2 safe-bottom-pad"
            >
              <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-600 rounded-full mx-auto mb-1" />
              <div className="px-2 pb-2 border-b border-black/8 dark:border-white/10">
                <div className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                  {actionSheetConfig.name}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {actionSheetConfig.protocol}
                  {actionSheetConfig.secret
                    ? ` · ${t.protectedConfig}`
                    : actionSheetConfig.host
                      ? ` · ${actionSheetConfig.host}`
                      : ''}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  const target = actionSheetConfig;
                  setActionSheetConfig(null);
                  onPingConfig(target);
                }}
                className="w-full min-h-[46px] px-3.5 rounded-2xl flex items-center gap-3 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <Activity className="w-4 h-4" style={{color: theme.accent}} />
                <span>{t.ping}</span>
              </button>

              {!actionSheetConfig.secret && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const target = actionSheetConfig;
                      setActionSheetConfig(null);
                      onEditConfig(target);
                    }}
                    className="w-full min-h-[46px] px-3.5 rounded-2xl flex items-center gap-3 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                    <span>{t.edit}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = actionSheetConfig;
                      setActionSheetConfig(null);
                      onExportConfig(target);
                    }}
                    className="w-full min-h-[46px] px-3.5 rounded-2xl flex items-center gap-3 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>{t.export}</span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  const id = actionSheetConfig.id;
                  setActionSheetConfig(null);
                  onDeleteConfig(id);
                }}
                className="w-full min-h-[46px] px-3.5 rounded-2xl flex items-center gap-3 text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>{t.delete}</span>
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
