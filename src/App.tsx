import {Globe2, Link2, Moon, Shield, Sliders, Sun, X} from 'lucide-react';
import {Component, type ReactNode, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AddConfigModals, type ModalMode} from './components/AddConfigModals.tsx';
import {BrandMark} from './components/BrandMark.tsx';
import {HomeScreen} from './components/HomeScreen.tsx';
import {OfflineIndicator, PWAInstallButton} from './components/PWAInstallButton.tsx';
import {ServerListScreen} from './components/ServerListScreen.tsx';
import {SettingsScreen} from './components/SettingsScreen.tsx';
import {SubscriptionsScreen} from './components/SubscriptionsScreen.tsx';
import {
  DEFAULT_V2RAY_SETTINGS,
  type AppIconId,
  type AppLanguage,
  type ConnectionState,
  type ExpressTheme,
  type ProtocolFilter,
  type SubscriptionItem,
  type V2raySettings,
  type VpnConfig,
} from './types/vpn.ts';
import {getLanguageDir, getTranslations} from './utils/i18n.ts';
import {
  isNativeAndroid,
  nativeConsumeColdLaunch,
  nativeFetchSubscription,
  nativeGetAppIcon,
  nativeGetVpnState,
  nativePing,
  nativeSetAppIcon,
  nativeStartVpn,
  nativeStopVpn,
  type NativeVpnEvent,
} from './utils/nativeBridge.ts';
import {
  applyCountryFromName,
  extractHostPortFromDns,
  extractJsonConfigMetadata,
  parseSubscriptionPayload,
} from './utils/parsers.ts';
import {EXPRESS_THEMES, getAppIconOption} from './utils/themes.ts';

type ActiveTab = 'home' | 'servers' | 'subs' | 'settings';

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getCurrentWeekKey(): string {
  const now = new Date();
  const sunday = new Date(now);
  sunday.setHours(0, 0, 0, 0);
  sunday.setDate(now.getDate() - now.getDay());
  return `${sunday.getFullYear()}-${String(sunday.getMonth() + 1).padStart(2, '0')}-${String(
    sunday.getDate()
  ).padStart(2, '0')}`;
}

function loadWeeklySeconds(): {weekKey: string; seconds: number[]} {
  const currentKey = getCurrentWeekKey();
  const savedKey = readStorage<string>('expicko_weekly_key', '');
  const savedSec = readStorage<number[]>('expicko_weekly_seconds', []);
  if (savedKey === currentKey && Array.isArray(savedSec) && savedSec.length === 7) {
    return {
      weekKey: currentKey,
      seconds: savedSec.map((n) => (typeof n === 'number' && n >= 0 ? n : 0)),
    };
  }
  return {weekKey: currentKey, seconds: [0, 0, 0, 0, 0, 0, 0]};
}

// Auto-repair previously imported JSON remarks/hosts and detect country strictly from name/flag
function loadAndRepairConfigs(): VpnConfig[] {
  const saved = readStorage<VpnConfig[]>('expicko_configs', []);
  return saved.map((cfg) => {
    if (cfg.category === 'json') {
      try {
        const parsed = JSON.parse(cfg.rawContent) as Record<string, unknown>;
        const meta = extractJsonConfigMetadata(parsed);
        const looksGenericName =
          /^.+\s+#\d+$/.test(cfg.name) ||
          cfg.name === cfg.subscriptionName ||
          cfg.name === 'JSON 127.0.0.1' ||
          !cfg.name.trim();
        const repaired: VpnConfig = {
          ...cfg,
          name: looksGenericName && meta.remark ? meta.remark : cfg.name,
          host: cfg.host === '127.0.0.1' || !cfg.host ? meta.host : cfg.host,
          port: cfg.port || meta.port,
        };
        return applyCountryFromName(repaired);
      } catch {
        return applyCountryFromName(cfg);
      }
    }
    if (cfg.category === 'v2ray') {
      return applyCountryFromName(cfg);
    }
    return cfg;
  });
}

class AppErrorBoundary extends Component<
  {children: ReactNode},
  {hasError: boolean}
> {
  constructor(props: {children: ReactNode}) {
    super(props);
    this.state = {hasError: false};
  }

  static getDerivedStateFromError() {
    return {hasError: true};
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[100dvh] flex flex-col items-center justify-center p-6 text-center bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 space-y-4">
          <div className="font-display font-bold text-lg">ExPickoVPN</div>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-xs">
            Unexpected display error occurred.
          </p>
          <button
            type="button"
            onClick={() => this.setState({hasError: false})}
            className="px-5 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-semibold cursor-pointer"
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <AppContent />
    </AppErrorBoundary>
  );
}

function AppContent() {
  const [configs, setConfigs] = useState<VpnConfig[]>(() => loadAndRepairConfigs());
  const [subscriptions, setSubscriptions] = useState<SubscriptionItem[]>(() =>
    readStorage('expicko_subs', [])
  );
  const [selectedConfigId, setSelectedConfigId] = useState<string | null>(() =>
    readStorage('expicko_selected_id', null)
  );
  const [protocolFilter, setProtocolFilter] = useState<ProtocolFilter>(() =>
    readStorage('expicko_protocol', 'auto')
  );
  const [themeId, setThemeId] = useState<ExpressTheme>(() =>
    readStorage('expicko_theme', 'classic')
  );
  const [appIconId, setAppIconId] = useState<AppIconId>(() => {
    const nativeIcon = nativeGetAppIcon();
    const stored = readStorage<AppIconId>('expicko_app_icon', 'original');
    return (nativeIcon as AppIconId | null) || stored || 'original';
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => readStorage('expicko_dark', false));
  const [lang, setLang] = useState<AppLanguage>(() => readStorage('expicko_lang', 'en'));
  const [v2raySettings, setV2raySettings] = useState<V2raySettings>(() => ({
    ...DEFAULT_V2RAY_SETTINGS,
    ...readStorage('expicko_v2ray_settings', {}),
  }));
  const [countryOrder, setCountryOrder] = useState<string[]>(() =>
    readStorage('expicko_country_order', [])
  );
  const [weeklyData, setWeeklyData] = useState<{weekKey: string; seconds: number[]}>(() =>
    loadWeeklySeconds()
  );
  const [pageVisible, setPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden
  );

  useEffect(() => {
    const onVisChange = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, []);

  const [coldLaunch] = useState<boolean>(() => {
    const initial = nativeGetVpnState();
    if (initial && (initial.status === 'connected' || initial.status === 'connecting')) {
      nativeConsumeColdLaunch();
      return false;
    }
    return nativeConsumeColdLaunch();
  });
  const [showSplash, setShowSplash] = useState<boolean>(coldLaunch);
  const [splashFading, setSplashFading] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [desktopRightTab, setDesktopRightTab] = useState<'servers' | 'subs' | 'settings'>('servers');

  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [editingConfig, setEditingConfig] = useState<VpnConfig | null>(null);
  const [batchExportConfigs, setBatchExportConfigs] = useState<VpnConfig[]>([]);
  const [pendingDohUrl, setPendingDohUrl] = useState('');
  const [pendingSubUrl, setPendingSubUrl] = useState('');

  const [pingingIds, setPingingIds] = useState<Set<string>>(new Set());
  const [isPingingAll, setIsPingingAll] = useState(false);

  const [toast, setToast] = useState<{msg: string; isError: boolean} | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [connection, setConnection] = useState<ConnectionState>({
    status: 'disconnected',
    configId: null,
    connectedAt: null,
    wgFallbackToDns: false,
    activeDnsUsed: null,
    rxBytes: 0,
    txBytes: 0,
    rxSpeedBps: 0,
    txSpeedBps: 0,
  });

  const theme = EXPRESS_THEMES[themeId] || EXPRESS_THEMES.classic;
  const t = getTranslations(lang);
  const dir = getLanguageDir(lang);
  const isRtl = dir === 'rtl';

  // Persist to localStorage (debounce configs write so Ping All / batch updates never freeze the WebView thread)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      localStorage.setItem('expicko_configs', JSON.stringify(configs));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [configs]);
  useEffect(() => {
    localStorage.setItem('expicko_subs', JSON.stringify(subscriptions));
  }, [subscriptions]);
  useEffect(() => {
    localStorage.setItem('expicko_selected_id', JSON.stringify(selectedConfigId));
  }, [selectedConfigId]);
  useEffect(() => {
    localStorage.setItem('expicko_protocol', JSON.stringify(protocolFilter));
  }, [protocolFilter]);
  useEffect(() => {
    localStorage.setItem('expicko_theme', JSON.stringify(themeId));
  }, [themeId]);
  useEffect(() => {
    localStorage.setItem('expicko_app_icon', JSON.stringify(appIconId));
    const iconMeta = getAppIconOption(appIconId);
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon) favicon.href = iconMeta.src;
    const appleIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if (appleIcon) appleIcon.href = iconMeta.src;
  }, [appIconId]);
  useEffect(() => {
    localStorage.setItem('expicko_dark', JSON.stringify(darkMode));
  }, [darkMode]);
  useEffect(() => {
    localStorage.setItem('expicko_lang', JSON.stringify(lang));
  }, [lang]);
  useEffect(() => {
    localStorage.setItem('expicko_v2ray_settings', JSON.stringify(v2raySettings));
  }, [v2raySettings]);
  useEffect(() => {
    localStorage.setItem('expicko_country_order', JSON.stringify(countryOrder));
  }, [countryOrder]);
  useEffect(() => {
    localStorage.setItem('expicko_weekly_key', JSON.stringify(weeklyData.weekKey));
    localStorage.setItem('expicko_weekly_seconds', JSON.stringify(weeklyData.seconds));
  }, [weeklyData]);

  // Sync dark class, RTL direction, and live CSS variables for BOTH Light and Dark mode themes
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    root.setAttribute('dir', dir);
    root.setAttribute('lang', lang);

    root.style.setProperty('--app-bg', darkMode ? theme.darkBg : theme.lightBg);
    root.style.setProperty('--app-surface', darkMode ? theme.darkSurface : theme.lightSurface);
    root.style.setProperty(
      '--app-surface-alt',
      darkMode ? theme.darkSurfaceAlt : theme.lightSurfaceAlt
    );
    root.style.setProperty('--app-border', darkMode ? theme.darkBorder : theme.lightBorder);
    root.style.setProperty('--app-accent', theme.accent);
    root.style.setProperty(
      '--app-accent-soft',
      darkMode ? theme.accentSoftDark : theme.accentSoftLight
    );
    root.style.setProperty('--app-connected', theme.connected);
  }, [darkMode, dir, lang, theme]);

  const showToast = useCallback((msg: string, isError = false) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({msg, isError});
    toastTimerRef.current = window.setTimeout(() => setToast(null), isError ? 5200 : 3200);
  }, []);

  const handleChangeAppIcon = useCallback(
    (nextIcon: AppIconId) => {
      setAppIconId(nextIcon);
      if (isNativeAndroid()) {
        nativeSetAppIcon(nextIcon);
      }
      showToast(t.appIconUpdatedToast);
    },
    [showToast, t.appIconUpdatedToast]
  );

  const handleAddConfigs = useCallback((incoming: VpnConfig[]) => {
    setConfigs((prev) => [...prev, ...incoming]);
    setSelectedConfigId((prevSelected) => prevSelected || incoming[0]?.id || null);
  }, []);

  const fetchSubRaw = useCallback(
    async (
      url: string
    ): Promise<{content: string; userinfo?: string; profileTitle?: string} | null> => {
      if (isNativeAndroid()) {
        const res = await nativeFetchSubscription(url);
        return res.ok
          ? {content: res.content || '', userinfo: res.userinfo, profileTitle: res.profileTitle}
          : null;
      }
      const res = await fetch('/api/fetch-subscription', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({url}),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        content?: string;
        userinfo?: string;
        profileTitle?: string;
      };
      return {
        content: data.content || '',
        userinfo: data.userinfo,
        profileTitle: data.profileTitle,
      };
    },
    []
  );

  const refreshSubscription = useCallback(
    async (sub: SubscriptionItem) => {
      setSubscriptions((prev) =>
        prev.map((s) => (s.id === sub.id ? {...s, status: 'updating'} : s))
      );
      try {
        const fetched = await fetchSubRaw(sub.url);
        if (fetched === null) throw new Error('Fetch failed');
        const parsed = parseSubscriptionPayload(
          fetched.content,
          sub.id,
          sub.name,
          fetched.userinfo
        );

        setConfigs((prev) => [
          ...prev.filter((c) => c.subscriptionId !== sub.id),
          ...parsed.configs,
        ]);
        setSubscriptions((prev) =>
          prev.map((s) =>
            s.id === sub.id
              ? {
                  ...s,
                  lastUpdated: Date.now(),
                  configCount: parsed.configs.length,
                  status: 'ok',
                  uploadBytes:
                    parsed.meta.uploadBytes !== undefined
                      ? parsed.meta.uploadBytes
                      : s.uploadBytes,
                  downloadBytes:
                    parsed.meta.downloadBytes !== undefined
                      ? parsed.meta.downloadBytes
                      : s.downloadBytes,
                  totalBytes:
                    parsed.meta.totalBytes !== undefined
                      ? parsed.meta.totalBytes
                      : s.totalBytes,
                  expireTimestamp:
                    parsed.meta.expireTimestamp !== undefined
                      ? parsed.meta.expireTimestamp
                      : s.expireTimestamp,
                }
              : s
          )
        );
      } catch {
        setSubscriptions((prev) =>
          prev.map((s) => (s.id === sub.id ? {...s, status: 'error'} : s))
        );
      }
    },
    [fetchSubRaw]
  );

  const handleAddSubscription = useCallback(
    async (name: string, url: string) => {
      const id = `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const fetched = await fetchSubRaw(url);
      if (fetched === null) {
        showToast(t.invalidFormat, true);
        return;
      }
      const parsed = parseSubscriptionPayload(fetched.content, id, name, fetched.userinfo);
      if (parsed.configs.length === 0) {
        showToast(
          parsed.skippedNoCountry > 0 ? t.missingCountryError : t.invalidFormat,
          true
        );
        return;
      }

      const newSub: SubscriptionItem = {
        id,
        name,
        url,
        lastUpdated: Date.now(),
        configCount: parsed.configs.length,
        autoUpdate: true,
        status: 'ok',
        uploadBytes: parsed.meta.uploadBytes,
        downloadBytes: parsed.meta.downloadBytes,
        totalBytes: parsed.meta.totalBytes,
        expireTimestamp: parsed.meta.expireTimestamp,
      };
      setSubscriptions((prev) => [...prev, newSub]);
      handleAddConfigs(parsed.configs);
      showToast(`${t.importSuccess} (${parsed.configs.length})`);
    },
    [
      fetchSubRaw,
      handleAddConfigs,
      showToast,
      t.importSuccess,
      t.invalidFormat,
      t.missingCountryError,
    ]
  );

  // ExpressVPN Splash screen + auto-update subscriptions ONLY on genuine cold launch (after full close)
  const didAutoUpdateRef = useRef(false);
  useEffect(() => {
    if (didAutoUpdateRef.current) return;
    didAutoUpdateRef.current = true;
    if (!coldLaunch) {
      setShowSplash(false);
      return;
    }

    const autoSubs = subscriptions.filter((s) => s.autoUpdate);
    const minDelay = new Promise<void>((r) => window.setTimeout(r, 800));
    const syncPromise =
      autoSubs.length > 0
        ? Promise.race([
            Promise.allSettled(autoSubs.map((sub) => refreshSubscription(sub))),
            new Promise<void>((r) => window.setTimeout(r, 6500)),
          ])
        : Promise.resolve();

    void Promise.all([minDelay, syncPromise]).then(() => {
      setSplashFading(true);
      window.setTimeout(() => setShowSplash(false), 320);
    });
  }, [coldLaunch, subscriptions, refreshSubscription]);

  // Smooth Android Back button handling (close modals -> return to Home -> let MainActivity moveTaskToBack)
  useEffect(() => {
    const win = window as Window & {__expickoHandleBack?: () => boolean};
    win.__expickoHandleBack = () => {
      if (modalMode) {
        setModalMode(null);
        setEditingConfig(null);
        return true;
      }
      if (activeTab !== 'home') {
        setActiveTab('home');
        return true;
      }
      return false;
    };
    return () => {
      delete win.__expickoHandleBack;
    };
  }, [modalMode, activeTab]);

  // Direct fast Ping (no Check-Host / no Exit-IP country probing)
  const pingSingleConfig = useCallback(
    async (cfg: VpnConfig): Promise<{ok: boolean; latencyMs: number | null; usedDnsFallback: boolean}> => {
      setPingingIds((prev) => new Set(prev).add(cfg.id));
      try {
        let latencyMs: number | null = null;
        let usedDnsFallback = false;
        let ok = false;

        if (isNativeAndroid()) {
          const nativeRes = await nativePing(cfg, v2raySettings);
          latencyMs = nativeRes.latencyMs;
          usedDnsFallback = nativeRes.usedDnsFallback;
          ok = nativeRes.ok;
        } else {
          let body: Record<string, unknown> = {host: cfg.host, port: cfg.port, mode: 'tcp'};
          if (cfg.protocol === 'DoH') {
            body = {mode: 'doh', dohUrl: cfg.dohUrl || cfg.rawContent};
          } else if (cfg.protocol === 'DNS') {
            const dnsEndpoints = [
              cfg.dns?.primary,
              cfg.dns?.secondary,
              cfg.dns?.primaryIpv6,
              cfg.dns?.secondaryIpv6,
            ].filter((x): x is string => Boolean(x && x.trim()));
            body = {mode: 'dns', host: cfg.host, port: cfg.port || 53, dnsEndpoints};
          } else if (cfg.protocol === 'WireGuard') {
            const firstDns = (cfg.wireguard?.dns || '1.1.1.1')
              .split(',')[0]
              .trim();
            const {host: fbHost, port: fbPort} = extractHostPortFromDns(firstDns);
            body = {
              mode: 'wireguard',
              host: cfg.host,
              port: cfg.port || 51820,
              dnsFallbackHost: fbHost,
              dnsFallbackPort: fbPort,
            };
          }

          const res = await fetch('/api/ping', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(body),
          });
          const data = (await res.json()) as {
            ok?: boolean;
            latencyMs?: number | null;
            usedDnsFallback?: boolean;
          };
          latencyMs = typeof data.latencyMs === 'number' ? data.latencyMs : null;
          usedDnsFallback = Boolean(data.usedDnsFallback);
          ok = Boolean(data.ok);
        }

        setConfigs((prev) =>
          prev.map((item) =>
            item.id === cfg.id
              ? {...item, latencyMs, lastPingUsedDnsFallback: usedDnsFallback}
              : item
          )
        );
        return {ok, latencyMs, usedDnsFallback};
      } catch {
        setConfigs((prev) =>
          prev.map((item) => (item.id === cfg.id ? {...item, latencyMs: null} : item))
        );
        return {ok: false, latencyMs: null, usedDnsFallback: false};
      } finally {
        setPingingIds((prev) => {
          const next = new Set(prev);
          next.delete(cfg.id);
          return next;
        });
      }
    },
    [v2raySettings]
  );

  const handlePingAll = useCallback(
    async (visible: VpnConfig[]) => {
      if (isPingingAll || visible.length === 0) return;
      setIsPingingAll(true);
      try {
        const queue = [...visible];
        const concurrency = isNativeAndroid() ? 1 : 6;
        const workers = Array.from({length: Math.min(concurrency, queue.length)}, async () => {
          while (queue.length > 0) {
            const next = queue.shift();
            if (next) await pingSingleConfig(next);
          }
        });
        await Promise.all(workers);
      } finally {
        setIsPingingAll(false);
      }
    },
    [isPingingAll, pingSingleConfig]
  );

  const handleReorderCountry = useCallback(
    (code: string, direction: 'up' | 'down', visibleOrder: string[]) => {
      setCountryOrder((prev) => {
        const merged = [...prev.filter((c) => visibleOrder.includes(c))];
        for (const c of visibleOrder) {
          if (!merged.includes(c)) merged.push(c);
        }
        const idx = merged.indexOf(code);
        if (idx === -1) return prev;
        const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (swapIdx < 0 || swapIdx >= merged.length) return prev;
        const next = [...merged];
        [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
        return next;
      });
    },
    []
  );

  const selectedConfig = useMemo(
    () => configs.find((c) => c.id === selectedConfigId) || null,
    [configs, selectedConfigId]
  );

  const countryCount = useMemo(() => {
    return new Set(
      configs
        .map((c) => c.countryCode)
        .filter((cc) => cc && cc !== 'ZZ' && cc !== 'DOH')
    ).size;
  }, [configs]);

  const lastErrorTsRef = useRef<number>(0);

  // Subscribe to real Android VpnService events & traffic stats when running in APK
  useEffect(() => {
    if (!isNativeAndroid()) return;
    const applyNativeState = (ev: NativeVpnEvent) => {
      setConnection((prev) => ({
        status: ev.status,
        configId: ev.configId,
        connectedAt:
          ev.status === 'connected' ? prev.connectedAt || Date.now() : null,
        wgFallbackToDns: ev.wgFallbackToDns,
        activeDnsUsed: ev.activeDnsUsed,
        rxBytes: ev.rxBytes,
        txBytes: ev.txBytes,
        rxSpeedBps: ev.rxSpeedBps,
        txSpeedBps: ev.txSpeedBps,
      }));
      if (ev.status === 'connected' || ev.status === 'connecting') {
        setShowSplash(false);
      }
      if (ev.error && (ev.errorTimestamp || 0) > lastErrorTsRef.current) {
        lastErrorTsRef.current = ev.errorTimestamp || Date.now();
        showToast(ev.error, true);
      }
    };

    window.__expickoNativeEvent = (eventJson: string) => {
      try {
        const parsed = JSON.parse(eventJson) as NativeVpnEvent;
        applyNativeState(parsed);
      } catch {}
    };

    if (pageVisible) {
      const initial = nativeGetVpnState();
      if (initial) applyNativeState(initial);
    }

    const pollTimer = pageVisible
      ? setInterval(() => {
          const st = nativeGetVpnState();
          if (st) applyNativeState(st);
        }, 3000)
      : null;

    return () => {
      if (pollTimer) clearInterval(pollTimer);
      delete window.__expickoNativeEvent;
    };
  }, [showToast, pageVisible]);

  // Weekly Time Protected tracker (timestamp-based flush every 15s + on hide/disconnect to prevent 1Hz React/disk churn)
  const weeklyLastFlushRef = useRef<number | null>(null);
  useEffect(() => {
    const flushElapsed = () => {
      const lastTs = weeklyLastFlushRef.current;
      if (lastTs === null) return;
      const now = Date.now();
      const deltaSec = Math.floor((now - lastTs) / 1000);
      if (deltaSec <= 0) return;
      weeklyLastFlushRef.current = lastTs + deltaSec * 1000;
      const currentKey = getCurrentWeekKey();
      const dayIdx = new Date().getDay();
      setWeeklyData((prev) => {
        const base = prev.weekKey === currentKey ? [...prev.seconds] : [0, 0, 0, 0, 0, 0, 0];
        base[dayIdx] = (base[dayIdx] || 0) + deltaSec;
        return {weekKey: currentKey, seconds: base};
      });
    };

    if (connection.status !== 'connected') {
      flushElapsed();
      weeklyLastFlushRef.current = null;
      return;
    }

    if (weeklyLastFlushRef.current === null) {
      weeklyLastFlushRef.current = Date.now();
    } else {
      flushElapsed();
    }

    const onVis = () => flushElapsed();
    document.addEventListener('visibilitychange', onVis);

    const timer = pageVisible ? window.setInterval(flushElapsed, 15000) : null;
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (timer) window.clearInterval(timer);
    };
  }, [connection.status, pageVisible]);

  // Browser preview traffic ticker (only used outside Android APK when visible)
  useEffect(() => {
    if (isNativeAndroid() || connection.status !== 'connected' || !pageVisible) return;
    const timer = setInterval(() => {
      setConnection((prev) => {
        if (prev.status !== 'connected') return prev;
        const rxInc = prev.wgFallbackToDns
          ? Math.floor(800 + Math.random() * 2400)
          : Math.floor(18000 + Math.random() * 145000);
        const txInc = prev.wgFallbackToDns
          ? Math.floor(400 + Math.random() * 1200)
          : Math.floor(4500 + Math.random() * 32000);
        return {
          ...prev,
          rxSpeedBps: rxInc,
          txSpeedBps: txInc,
          rxBytes: prev.rxBytes + rxInc,
          txBytes: prev.txBytes + txInc,
        };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [connection.status, pageVisible]);

  const handleToggleConnect = useCallback(async () => {
    if (connection.status === 'connected' || connection.status === 'connecting') {
      if (isNativeAndroid()) {
        nativeStopVpn();
      }
      setConnection({
        status: 'disconnected',
        configId: null,
        connectedAt: null,
        wgFallbackToDns: false,
        activeDnsUsed: null,
        rxBytes: 0,
        txBytes: 0,
        rxSpeedBps: 0,
        txSpeedBps: 0,
      });
      return;
    }

    if (!selectedConfig) {
      setActiveTab('servers');
      setDesktopRightTab('servers');
      showToast(t.selectConfigFirst, true);
      return;
    }

    if (isNativeAndroid()) {
      setConnection((prev) => ({
        ...prev,
        status: 'connecting',
        configId: selectedConfig.id,
        wgFallbackToDns: false,
      }));
      nativeStartVpn(selectedConfig, v2raySettings);
      return;
    }

    setConnection((prev) => ({
      ...prev,
      status: 'connecting',
      configId: selectedConfig.id,
      wgFallbackToDns: false,
    }));

    if (selectedConfig.protocol === 'WireGuard') {
      const result = await pingSingleConfig(selectedConfig);
      const wgDns =
        (selectedConfig.wireguard?.dns || '1.1.1.1')
          .split(',')[0]
          .trim() || '1.1.1.1';
      const fellBackToDns = !result.ok || result.usedDnsFallback;

      setConnection({
        status: 'connected',
        configId: selectedConfig.id,
        connectedAt: Date.now(),
        wgFallbackToDns: fellBackToDns,
        activeDnsUsed: wgDns,
        rxBytes: 0,
        txBytes: 0,
        rxSpeedBps: 0,
        txSpeedBps: 0,
      });
      return;
    }

    await pingSingleConfig(selectedConfig);
    const activeDns =
      selectedConfig.protocol === 'DNS'
        ? selectedConfig.dns?.primary || selectedConfig.host
        : selectedConfig.protocol === 'DoH'
          ? selectedConfig.host
          : null;

    setConnection({
      status: 'connected',
      configId: selectedConfig.id,
      connectedAt: Date.now(),
      wgFallbackToDns: false,
      activeDnsUsed: activeDns,
      rxBytes: 0,
      txBytes: 0,
      rxSpeedBps: 0,
      txSpeedBps: 0,
    });
  }, [
    connection.status,
    pingSingleConfig,
    selectedConfig,
    showToast,
    t.selectConfigFirst,
    v2raySettings,
  ]);

  const handleSelectConfig = (cfg: VpnConfig) => {
    setSelectedConfigId(cfg.id);
    if (
      (connection.status === 'connected' || connection.status === 'connecting') &&
      connection.configId !== cfg.id
    ) {
      if (isNativeAndroid()) nativeStopVpn();
      setConnection({
        status: 'disconnected',
        configId: null,
        connectedAt: null,
        wgFallbackToDns: false,
        activeDnsUsed: null,
        rxBytes: 0,
        txBytes: 0,
        rxSpeedBps: 0,
        txSpeedBps: 0,
      });
    }
    setActiveTab('home');
  };

  const handleDeleteConfigs = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      setConfigs((prev) => prev.filter((c) => !idSet.has(c.id)));
      if (selectedConfigId && idSet.has(selectedConfigId)) setSelectedConfigId(null);
      if (connection.configId && idSet.has(connection.configId)) {
        if (isNativeAndroid()) nativeStopVpn();
        setConnection({
          status: 'disconnected',
          configId: null,
          connectedAt: null,
          wgFallbackToDns: false,
          activeDnsUsed: null,
          rxBytes: 0,
          txBytes: 0,
          rxSpeedBps: 0,
          txSpeedBps: 0,
        });
      }
      showToast(`${t.deletedToast} (${ids.length})`);
    },
    [selectedConfigId, connection.configId, showToast, t.deletedToast]
  );

  const handleDeleteConfig = (id: string) => {
    handleDeleteConfigs([id]);
  };

  const handleBatchExport = useCallback(
    (targetConfigs: VpnConfig[]) => {
      if (targetConfigs.length === 0) return;
      const exportable = targetConfigs.filter((c) => !c.secret);
      if (exportable.length === 0) {
        showToast(t.batchExportNoNonSecret, true);
        return;
      }
      setBatchExportConfigs(targetConfigs);
      setModalMode('batch_export');
    },
    [showToast, t.batchExportNoNonSecret]
  );

  return (
    <div
      style={{backgroundColor: 'var(--app-bg)'}}
      className="h-[100dvh] overflow-hidden lg:h-auto lg:min-h-screen lg:overflow-visible text-slate-900 dark:text-slate-100 transition-colors duration-200 flex flex-col"
    >
      {/* Top Bar (Overlays ExpressVPN arch hero cleanly on mobile Home tab, respects Android safe top inset) */}
      <header
        className={`z-30 min-h-14 pt-[var(--safe-top)] lg:pt-0 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0 transition-colors duration-200 ${
          activeTab === 'home'
            ? 'absolute top-0 inset-x-0 lg:static bg-transparent border-b border-transparent text-white lg:border-b lg:theme-surface lg:text-slate-900 lg:dark:text-slate-100'
            : 'relative theme-surface border-b'
        }`}
      >
        <div className="flex items-center gap-2.5 shrink-0">
          <BrandMark size={32} iconId={appIconId} />
          <span
            className={`font-display font-bold text-base tracking-tight whitespace-nowrap shrink-0 ${
              activeTab === 'home' ? 'drop-shadow-xs lg:drop-shadow-none' : ''
            }`}
          >
            {t.appName}
          </span>
        </div>

        {/* Desktop navigation links */}
        <nav className="hidden lg:flex items-center gap-6 text-sm font-medium">
          {[
            {id: 'servers' as const, label: t.navServers},
            {id: 'subs' as const, label: t.navSubs},
            {id: 'settings' as const, label: t.navSettings},
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setDesktopRightTab(item.id);
                setActiveTab(item.id);
              }}
              className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                desktopRightTab === item.id
                  ? 'text-slate-900 dark:text-white font-semibold'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              style={
                desktopRightTab === item.id ? {borderColor: theme.accent} : undefined
              }
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton t={t} theme={theme} />
          <button
            type="button"
            onClick={() => setDarkMode(!darkMode)}
            aria-label={t.darkModeLabel}
            className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center transition-transform active:scale-90 cursor-pointer ${
              activeTab === 'home'
                ? 'text-white hover:bg-white/15 lg:text-slate-600 lg:dark:text-slate-300 lg:hover:bg-black/5 lg:dark:hover:bg-white/10'
                : 'text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Main Content: Fluid Momentum-Scrolled Mobile Views / Desktop 2-Column Workspace */}
      <main className="flex-1 min-h-0 overflow-hidden lg:overflow-visible w-full max-w-7xl mx-auto lg:grid lg:grid-cols-12 lg:gap-6 lg:p-6">
        {/* Left Column: VPN Connection Stage */}
        <section
          className={`h-full min-h-0 lg:h-auto lg:col-span-5 lg:rounded-3xl lg:border lg:theme-surface lg:self-start lg:sticky lg:top-20 ${
            activeTab === 'home' ? 'block overflow-y-auto smooth-scroll animate-tab-in' : 'hidden lg:block'
          }`}
        >
          <HomeScreen
            t={t}
            lang={lang}
            isRtl={isRtl}
            darkMode={darkMode}
            theme={theme}
            selectedConfig={selectedConfig}
            connection={connection}
            protocolFilter={protocolFilter}
            v2raySettings={v2raySettings}
            weeklySeconds={weeklyData.seconds}
            configsCount={configs.length}
            countryCount={countryCount}
            isPingingSelected={selectedConfig ? pingingIds.has(selectedConfig.id) : false}
            onPingSelected={() => {
              if (selectedConfig) {
                void pingSingleConfig(selectedConfig);
              }
            }}
            onChangeProtocol={setProtocolFilter}
            onToggleConnect={handleToggleConnect}
            onOpenLocations={() => {
              setActiveTab('servers');
              setDesktopRightTab('servers');
            }}
            onOpenSettings={() => {
              setActiveTab('settings');
              setDesktopRightTab('settings');
            }}
          />
        </section>

        {/* Right Column: Locations + Subscriptions + Settings */}
        <section
          className={`h-full min-h-0 lg:col-span-7 lg:rounded-3xl lg:border lg:theme-surface lg:min-h-[680px] lg:relative lg:overflow-hidden ${
            activeTab !== 'home' ? 'block' : 'hidden lg:block'
          }`}
        >
          {/* Servers / Locations View */}
          <div
            key={`servers_${activeTab === 'servers' ? 'active' : 'bg'}`}
            className={`h-full min-h-0 ${
              (activeTab === 'home' ? desktopRightTab === 'servers' : activeTab === 'servers')
                ? 'block animate-tab-in'
                : 'hidden'
            }`}
          >
            <ServerListScreen
              t={t}
              lang={lang}
              theme={theme}
              configs={configs}
              subscriptions={subscriptions}
              selectedConfigId={selectedConfigId}
              connectedConfigId={connection.status === 'connected' ? connection.configId : null}
              protocolFilter={protocolFilter}
              countryOrder={countryOrder}
              pingingIds={pingingIds}
              isPingingAll={isPingingAll}
              onReorderCountry={handleReorderCountry}
              onSelectConfig={handleSelectConfig}
              onPingConfig={pingSingleConfig}
              onPingGroup={handlePingAll}
              onPingAll={handlePingAll}
              onEditConfig={(cfg) => {
                if (cfg.secret) {
                  showToast(t.secretProtectedMsg, true);
                  return;
                }
                setEditingConfig(cfg);
                setModalMode('edit_config');
              }}
              onExportConfig={(cfg) => {
                if (cfg.secret) {
                  showToast(t.secretProtectedMsg, true);
                  return;
                }
                setEditingConfig(cfg);
                setModalMode('export_config');
              }}
              onDeleteConfig={handleDeleteConfig}
              onDeleteConfigs={handleDeleteConfigs}
              onBatchExport={handleBatchExport}
              onRefreshSub={refreshSubscription}
              onOpenFab={() => setModalMode('fab_menu')}
            />
          </div>

          {/* Subscriptions View */}
          <div
            key={`subs_${activeTab === 'subs' ? 'active' : 'bg'}`}
            className={`h-full overflow-y-auto smooth-scroll ${
              (activeTab === 'home' ? desktopRightTab === 'subs' : activeTab === 'subs')
                ? 'block animate-tab-in'
                : 'hidden'
            }`}
          >
            <SubscriptionsScreen
              t={t}
              lang={lang}
              theme={theme}
              subscriptions={subscriptions}
              onAddNew={() => {
                setPendingSubUrl('');
                setModalMode('add_sub');
              }}
              onRefreshSub={refreshSubscription}
              onRefreshAll={() => {
                subscriptions.forEach((sub) => {
                  void refreshSubscription(sub);
                });
              }}
              onUpdateSub={(id, name, url, autoUpdate) => {
                setSubscriptions((prev) =>
                  prev.map((s) => (s.id === id ? {...s, name, url, autoUpdate} : s))
                );
                setConfigs((prev) =>
                  prev.map((c) => (c.subscriptionId === id ? {...c, subscriptionName: name} : c))
                );
              }}
              onDeleteSub={(id) => {
                setSubscriptions((prev) => prev.filter((s) => s.id !== id));
                setConfigs((prev) => prev.filter((c) => c.subscriptionId !== id));
              }}
            />
          </div>

          {/* Settings View */}
          <div
            key={`settings_${activeTab === 'settings' ? 'active' : 'bg'}`}
            className={`h-full overflow-y-auto smooth-scroll ${
              (activeTab === 'home' ? desktopRightTab === 'settings' : activeTab === 'settings')
                ? 'block animate-tab-in'
                : 'hidden'
            }`}
          >
            <SettingsScreen
              t={t}
              lang={lang}
              theme={theme}
              themeId={themeId}
              appIconId={appIconId}
              darkMode={darkMode}
              v2raySettings={v2raySettings}
              onChangeTheme={setThemeId}
              onChangeAppIcon={handleChangeAppIcon}
              onToggleDarkMode={() => setDarkMode(!darkMode)}
              onChangeLanguage={setLang}
              onUpdateV2ray={setV2raySettings}
            />
          </div>
        </section>
      </main>

      {/* Mobile Bottom Navigation Bar with smooth animated active indicator + safe-area inset */}
      <nav className="lg:hidden relative z-40 h-[calc(4rem+var(--safe-bottom))] pb-[var(--safe-bottom)] border-t theme-surface shrink-0 grid grid-cols-4 items-center">
        {[
          {id: 'home' as const, label: t.navHome, icon: Shield},
          {id: 'servers' as const, label: t.navServers, icon: Globe2},
          {id: 'subs' as const, label: t.navSubs, icon: Link2},
          {id: 'settings' as const, label: t.navSettings, icon: Sliders},
        ].map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                if (tab.id !== 'home') setDesktopRightTab(tab.id);
              }}
              className="relative h-full flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-all duration-150 active:scale-95 cursor-pointer"
              style={active ? {color: theme.accent} : undefined}
            >
              {active && (
                <span
                  className="absolute top-0 w-9 h-0.5 rounded-full transition-all duration-200"
                  style={{backgroundColor: theme.accent}}
                />
              )}
              <tab.icon
                className={`w-5 h-5 transition-transform duration-200 ${
                  active ? 'scale-110' : 'text-slate-500 dark:text-slate-400'
                }`}
              />
              <span
                className={
                  active ? 'font-semibold' : 'text-slate-500 dark:text-slate-400'
                }
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Import / Manual Creation / Edit / Export Modals */}
      <AddConfigModals
        t={t}
        lang={lang}
        theme={theme}
        mode={modalMode}
        editingConfig={editingConfig}
        batchExportConfigs={batchExportConfigs}
        pendingDohUrl={pendingDohUrl}
        pendingSubUrl={pendingSubUrl}
        onClose={() => {
          setModalMode(null);
          setEditingConfig(null);
          setBatchExportConfigs([]);
        }}
        onSetMode={setModalMode}
        onAddConfigs={handleAddConfigs}
        onUpdateConfig={(updated) => {
          setConfigs((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
          showToast(t.importSuccess);
        }}
        onAddSubscription={handleAddSubscription}
        onRequestDohName={(url) => {
          setPendingDohUrl(url);
          setModalMode('doh_name_prompt');
        }}
        onRequestSubName={(url) => {
          setPendingSubUrl(url);
          setModalMode('add_sub');
        }}
        onShowToast={showToast}
      />

      {/* Offline Banner */}
      <OfflineIndicator t={t} />

      {/* Toast Notification (Centered cleanly across LTR/RTL with wrap & dismiss button) */}
      {toast && (
        <div className="animate-toast-in fixed top-[calc(3.75rem+var(--safe-top))] inset-x-4 mx-auto max-w-[420px] z-[110] px-4 py-3 rounded-2xl shadow-2xl text-xs font-semibold text-white bg-slate-900/95 dark:bg-slate-800/95 border border-white/15 flex items-start justify-between gap-2.5">
          <span
            className={`break-words leading-relaxed flex-1 ${
              toast.isError ? 'text-rose-300' : 'text-emerald-300'
            }`}
          >
            {toast.msg}
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label={t.close}
            className="shrink-0 p-0.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ExpressVPN Launch Splash Overlay */}
      {showSplash && (
        <div
          className={`fixed inset-0 z-[120] flex flex-col items-center justify-center px-6 transition-opacity duration-300 ${
            splashFading ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
          style={{
            background: darkMode ? theme.heroDarkGradient : theme.heroLightGradient,
          }}
        >
          <div className="relative flex items-center justify-center w-32 h-32">
            <svg
              className="absolute inset-0 w-full h-full animate-arc-orbit"
              viewBox="0 0 120 120"
            >
              <circle
                cx="60"
                cy="60"
                r="54"
                fill="none"
                stroke="rgba(255,255,255,0.22)"
                strokeWidth="3.5"
              />
              <circle
                cx="60"
                cy="60"
                r="54"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray="95 250"
              />
            </svg>
            <div className="w-22 h-22 rounded-3xl bg-white/20 border border-white/25 shadow-2xl flex items-center justify-center">
              <BrandMark size={64} iconId={appIconId} />
            </div>
          </div>
          <h1 className="mt-6 font-display font-extrabold text-2xl tracking-tight text-white">
            {t.appName}
          </h1>
          <p className="mt-2 text-xs text-white/85 text-center max-w-xs">
            {t.splashSubtitle}
          </p>
        </div>
      )}
    </div>
  );
}
