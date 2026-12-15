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
  const [searchQuery, setSearchQuery] = useState('');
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

  // 1. Dedicated DoH list (never placed in any country group)
  const dohConfigs = useMemo(
    () => filteredConfigs.filter((c) => c.category === 'doh'),
    [filteredConfigs]
  );

  // 2. Country groups (only countries that have >= 1 config are included!)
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
        className={`flex items-center justify-between gap-2 px-3.5 py-2.5 border-t border-black/6 dark:border-white/8 transition-colors ${
          isSelected
            ? 'bg-black/[0.03] dark:bg-white/[0.07]'
            : 'hover:bg-black/[0.015] dark:hover:bg-white/[0.03]'
        }`}
      >
        {/* Main tappable selection area */}
        <button
          type="button"
          onClick={() => onSelectConfig(cfg)}
          className="flex-1 min-w-0 min-h-[44px] flex items-center gap-3 text-start cursor-pointer"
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
            <div className="flex items-center gap-2 min-w-0">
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
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                {cfg.protocol}
              </span>
              {!cfg.secret && cfg.host && (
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
          </div>
        </button>

        {/* Actions: Individual Ping, Edit (if !secret), Export (if !secret), Delete */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onPingConfig(cfg)}
            title={t.ping}
            className="min-h-[40px] min-w-[44px] px-2 rounded-xl flex items-center justify-center gap-1 text-xs font-mono-num hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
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
                className="min-h-[40px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onExportConfig(cfg)}
                title={t.export}
                aria-label={t.export}
                className="min-h-[40px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white cursor-pointer"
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
            className="min-h-[40px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-400 hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="relative flex flex-col h-full pb-24 lg:pb-20">
      {/* Search + Ping All Header */}
      <div className="p-4 pb-3 space-y-3">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full min-h-[44px] ps-10 pe-3 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-400/40"
            />
          </div>

          <button
            type="button"
            onClick={() => onPingAll(filteredConfigs)}
            disabled={isPingingAll || filteredConfigs.length === 0}
            className="min-h-[44px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:hover:bg-white/10 disabled:opacity-50 cursor-pointer"
          >
            <Activity className={`w-4 h-4 ${isPingingAll ? 'animate-pulse' : ''}`} />
            <span>{isPingingAll ? t.pinging : t.pingAll}</span>
          </button>
        </div>

        {/* Protocol Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {protocols.map((p) => {
            const active = protocolFilter === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onChangeProtocol(p.id)}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'text-white'
                    : 'bg-black/[0.04] dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 hover:bg-black/[0.08] dark:hover:bg-white/10'
                }`}
                style={active ? {backgroundColor: theme.accent} : undefined}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable ExpressVPN Country & Subscription Accordions */}
      <div className="flex-1 overflow-y-auto px-4 space-y-3">
        {filteredConfigs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-black/15 dark:border-white/15 py-12 px-6 text-center space-y-2 mt-4">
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
            {/* 1. Subscription Accordions */}
            {subscriptionGroups.map(({sub, items}) => {
              const key = `sub_${sub.id}`;
              const open = isExpanded(key);
              return (
                <div
                  key={key}
                  className="rounded-2xl border border-black/8 dark:border-white/10 bg-white dark:bg-white/5 overflow-hidden"
                >
                  <div className="flex items-center justify-between px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleGroup(key)}
                      className="flex-1 min-h-[40px] flex items-center gap-3 text-start cursor-pointer min-w-0"
                    >
                      <span className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/10 flex items-center justify-center text-sm shrink-0">
                        📡
                      </span>
                      <div className="min-w-0">
                        <div className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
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
                        className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-4 h-4 ${sub.status === 'updating' ? 'animate-spin' : ''}`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleGroup(key)}
                        aria-label="Toggle"
                        className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-400 cursor-pointer"
                      >
                        <ChevronDown
                          className={`w-4 h-4 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </div>
                  </div>
                  {open && <div>{items.map((cfg) => renderConfigRow(cfg, key))}</div>}
                </div>
              );
            })}

            {/* 2. Country Accordions (ExpressVPN style — only visible when >= 1 config) */}
            {countryGroups.map(({code, info, items}) => {
              const key = `country_${code}`;
              const open = isExpanded(key);
              const countryName = lang === 'fa' ? info.fa : info.en;
              return (
                <div
                  key={key}
                  className="rounded-2xl border border-black/8 dark:border-white/10 bg-white dark:bg-white/5 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => toggleGroup(key)}
                    className="w-full min-h-[56px] px-4 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-black/[0.015] dark:hover:bg-white/[0.03] cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/10 flex items-center justify-center text-lg shrink-0">
                        {info.flag}
                      </span>
                      <div className="min-w-0">
                        <div className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                          {countryName}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                          {items.length}
                        </div>
                      </div>
                    </div>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                        open ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {open && <div>{items.map((cfg) => renderConfigRow(cfg, key))}</div>}
                </div>
              );
            })}

            {/* 3. Dedicated DoH Endpoints List */}
            {dohConfigs.length > 0 && (
              <div className="rounded-2xl border border-black/8 dark:border-white/10 bg-white dark:bg-white/5 overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleGroup('doh_list')}
                  className="w-full min-h-[56px] px-4 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-black/[0.015] dark:hover:bg-white/[0.03] cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/10 flex items-center justify-center text-base shrink-0">
                      🛡️
                    </span>
                    <div className="min-w-0">
                      <div className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                        {t.dohSectionTitle}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                        {dohConfigs.length}
                      </div>
                    </div>
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                      isExpanded('doh_list') ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isExpanded('doh_list') && (
                  <div>{dohConfigs.map((cfg) => renderConfigRow(cfg, 'doh'))}</div>
                )}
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
