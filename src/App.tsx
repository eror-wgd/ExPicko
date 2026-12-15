import {Globe2, Link2, Moon, Shield, Sliders, Sun, X} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AddConfigModals, type ModalMode} from './components/AddConfigModals.tsx';
import {BrandMark} from './components/BrandMark.tsx';
import {HomeScreen} from './components/HomeScreen.tsx';
import {OfflineIndicator, PWAInstallButton} from './components/PWAInstallButton.tsx';
import {ServerListScreen} from './components/ServerListScreen.tsx';
import {SettingsScreen} from './components/SettingsScreen.tsx';
import {SubscriptionsScreen} from './components/SubscriptionsScreen.tsx';
import {
  DEFAULT_V2RAY_SETTINGS,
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
  nativeDetectExitCountry,
  nativeFetchSubscription,
  nativeGeoip,
  nativeGetVpnState,
  nativePing,
  nativeStartVpn,
  nativeStopVpn,
  type NativeVpnEvent,
} from './utils/nativeBridge.ts';
import {extractHostPortFromDns, parseSubscriptionPayload} from './utils/parsers.ts';
import {EXPRESS_THEMES} from './utils/themes.ts';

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

export default function App() {
  const [configs, setConfigs] = useState<VpnConfig[]>(() => readStorage('expicko_configs', []));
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
  const [darkMode, setDarkMode] = useState<boolean>(() => readStorage('expicko_dark', false));
  const [lang, setLang] = useState<AppLanguage>(() => readStorage('expicko_lang', 'en'));
  const [v2raySettings, setV2raySettings] = useState<V2raySettings>(() => ({
    ...DEFAULT_V2RAY_SETTINGS,
    ...readStorage('expicko_v2ray_settings', {}),
  }));
  const [countryOrder, setCountryOrder] = useState<string[]>(() =>
    readStorage('expicko_country_order', [])
  );

  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [desktopRightTab, setDesktopRightTab] = useState<'servers' | 'subs' | 'settings'>('servers');

  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [editingConfig, setEditingConfig] = useState<VpnConfig | null>(null);
  const [pendingDohUrl, setPendingDohUrl] = useState('');
  const [pendingSubUrl, setPendingSubUrl] = useState('');

  const [pingingIds, setPingingIds] = useState<Set<string>>(new Set());
  const [isPingingAll, setIsPingingAll] = useState(false);
  const [isDetectingExitIps, setIsDetectingExitIps] = useState(false);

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

  // Sync dark class and RTL direction on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    root.setAttribute('dir', dir);
    root.setAttribute('lang', lang);
  }, [darkMode, dir, lang]);

  const showToast = useCallback((msg: string, isError = false) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({msg, isError});
    toastTimerRef.current = window.setTimeout(() => setToast(null), isError ? 5200 : 3200);
  }, []);

  // Resolve countries strictly by IP / GeoIP for V2ray & JSON (never by config name)
  const enrichCountriesViaGeoIp = useCallback(async (targetConfigs: VpnConfig[]) => {
    const candidates = targetConfigs.filter(
      (c) =>
        (c.category === 'v2ray' || c.category === 'json') &&
        !c.countryVerifiedByIp &&
        c.host
    );
    const hostsToResolve = [...new Set(candidates.map((c) => c.host))];
    if (hostsToResolve.length === 0) return;
    try {
      let map: Record<string, string> = {};
      if (isNativeAndroid()) {
        map = await nativeGeoip(hostsToResolve);
      } else {
        const res = await fetch('/api/geoip', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({hosts: hostsToResolve}),
        });
        if (!res.ok) return;
        const data = (await res.json()) as {results?: Record<string, string>};
        map = data.results || {};
      }
      if (Object.keys(map).length === 0) return;

      const targetIds = new Set(candidates.map((c) => c.id));
      setConfigs((prev) =>
        prev.map((cfg) => {
          if (targetIds.has(cfg.id) && !cfg.countryVerifiedByIp && map[cfg.host]) {
            return {
              ...cfg,
              countryCode: map[cfg.host],
              countryVerifiedByIp: true,
            };
          }
          return cfg;
        })
      );
    } catch {
      // Ignore GeoIP network errors
    }
  }, []);

  // On initial launch, migrate any previously-saved V2ray/JSON configs so they group by IP rather than name
  const didGeoMigrateRef = useRef(false);
  useEffect(() => {
    if (didGeoMigrateRef.current) return;
    didGeoMigrateRef.current = true;
    const unverified = configs.filter(
      (c) => (c.category === 'v2ray' || c.category === 'json') && !c.countryVerifiedByIp
    );
    if (unverified.length > 0) {
      void enrichCountriesViaGeoIp(unverified);
    }
  }, [configs, enrichCountriesViaGeoIp]);

  // Probe true outbound Exit-IP countries through Xray SOCKS5 (resolves Cloudflare/CDN entry IPs to real exit country)
  const detectExitCountriesSilent = useCallback(
    async (targetConfigs: VpnConfig[]): Promise<number> => {
      if (!isNativeAndroid()) return 0;
      const xrayTargets = targetConfigs.filter(
        (c) => (c.category === 'v2ray' || c.category === 'json') && !c.countryVerifiedByExitIp
      );
      if (xrayTargets.length === 0) return 0;
      const queue = [...xrayTargets];
      let updatedCount = 0;
      const workers = Array.from({length: Math.min(2, queue.length)}, async () => {
        while (queue.length > 0) {
          const next = queue.shift();
          if (!next) continue;
          const exitCc = await nativeDetectExitCountry(next, v2raySettings);
          if (exitCc) {
            updatedCount++;
            setConfigs((prev) =>
              prev.map((item) =>
                item.id === next.id
                  ? {
                      ...item,
                      countryCode: exitCc,
                      countryVerifiedByIp: true,
                      countryVerifiedByExitIp: true,
                    }
                  : item
              )
            );
          }
        }
      });
      await Promise.all(workers);
      return updatedCount;
    },
    [v2raySettings]
  );

  const handleDetectExitCountries = useCallback(
    async (visible: VpnConfig[]) => {
      if (isDetectingExitIps) return;
      const xrayVisible = visible.filter((c) => c.category === 'v2ray' || c.category === 'json');
      if (xrayVisible.length === 0) return;

      if (!isNativeAndroid()) {
        await enrichCountriesViaGeoIp(xrayVisible);
        return;
      }

      setIsDetectingExitIps(true);
      try {
        const queue = [...xrayVisible];
        let updatedCount = 0;
        const workers = Array.from({length: Math.min(2, queue.length)}, async () => {
          while (queue.length > 0) {
            const next = queue.shift();
            if (!next) continue;
            const exitCc = await nativeDetectExitCountry(next, v2raySettings);
            if (exitCc) {
              updatedCount++;
              setConfigs((prev) =>
                prev.map((item) =>
                  item.id === next.id
                    ? {
                        ...item,
                        countryCode: exitCc,
                        countryVerifiedByIp: true,
                        countryVerifiedByExitIp: true,
                      }
                    : item
                )
              );
            }
          }
        });
        await Promise.all(workers);
        if (updatedCount > 0) {
          showToast(`${t.detectExitIp}: ${updatedCount}`);
        }
      } finally {
        setIsDetectingExitIps(false);
      }
    },
    [enrichCountriesViaGeoIp, isDetectingExitIps, showToast, t.detectExitIp, v2raySettings]
  );

  const handleAddConfigs = useCallback(
    (incoming: VpnConfig[]) => {
      setConfigs((prev) => {
        const next = [...prev, ...incoming];
        return next;
      });
      setSelectedConfigId((prevSelected) => prevSelected || incoming[0]?.id || null);
      void (async () => {
        await enrichCountriesViaGeoIp(incoming);
        if (isNativeAndroid()) {
          const xrayBatch = incoming
            .filter((c) => c.category === 'v2ray' || c.category === 'json')
            .slice(0, 12);
          if (xrayBatch.length > 0) {
            await detectExitCountriesSilent(xrayBatch);
          }
        }
      })();
    },
    [detectExitCountriesSilent, enrichCountriesViaGeoIp]
  );

  const fetchSubRaw = useCallback(async (url: string): Promise<string | null> => {
    if (isNativeAndroid()) {
      const res = await nativeFetchSubscription(url);
      return res.ok ? res.content || '' : null;
    }
    const res = await fetch('/api/fetch-subscription', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({url}),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {content?: string};
    return data.content || '';
  }, []);

  const refreshSubscription = useCallback(
    async (sub: SubscriptionItem) => {
      setSubscriptions((prev) =>
        prev.map((s) => (s.id === sub.id ? {...s, status: 'updating'} : s))
      );
      try {
        const content = await fetchSubRaw(sub.url);
        if (content === null) throw new Error('Fetch failed');
        const parsed = parseSubscriptionPayload(content, sub.id, sub.name);

        setConfigs((prev) => [...prev.filter((c) => c.subscriptionId !== sub.id), ...parsed]);
        setSubscriptions((prev) =>
          prev.map((s) =>
            s.id === sub.id
              ? {...s, lastUpdated: Date.now(), configCount: parsed.length, status: 'ok'}
              : s
          )
        );
        void (async () => {
          await enrichCountriesViaGeoIp(parsed);
          if (isNativeAndroid()) {
            const xrayBatch = parsed
              .filter((c) => c.category === 'v2ray' || c.category === 'json')
              .slice(0, 12);
            if (xrayBatch.length > 0) {
              await detectExitCountriesSilent(xrayBatch);
            }
          }
        })();
      } catch {
        setSubscriptions((prev) =>
          prev.map((s) => (s.id === sub.id ? {...s, status: 'error'} : s))
        );
      }
    },
    [detectExitCountriesSilent, enrichCountriesViaGeoIp, fetchSubRaw]
  );

  const handleAddSubscription = useCallback(
    async (name: string, url: string) => {
      const id = `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const content = await fetchSubRaw(url);
      if (content === null) {
        showToast(t.invalidFormat, true);
        return;
      }
      const parsed = parseSubscriptionPayload(content, id, name);
      if (parsed.length === 0) {
        showToast(t.invalidFormat, true);
        return;
      }

      const newSub: SubscriptionItem = {
        id,
        name,
        url,
        lastUpdated: Date.now(),
        configCount: parsed.length,
        autoUpdate: true,
        status: 'ok',
      };
      setSubscriptions((prev) => [...prev, newSub]);
      handleAddConfigs(parsed);
      showToast(`${t.importSuccess} (${parsed.length})`);
    },
    [fetchSubRaw, handleAddConfigs, showToast, t.importSuccess, t.invalidFormat]
  );

  // Auto-update subscriptions every time the app is launched
  const didAutoUpdateRef = useRef(false);
  useEffect(() => {
    if (didAutoUpdateRef.current) return;
    didAutoUpdateRef.current = true;
    const autoSubs = subscriptions.filter((s) => s.autoUpdate);
    if (autoSubs.length > 0) {
      autoSubs.forEach((sub) => {
        void refreshSubscription(sub);
      });
    }
  }, [subscriptions, refreshSubscription]);

  const pingSingleConfig = useCallback(
    async (
      cfg: VpnConfig,
      detectExitCountryOnXray = true
    ): Promise<{ok: boolean; latencyMs: number | null; usedDnsFallback: boolean}> => {
      setPingingIds((prev) => new Set(prev).add(cfg.id));
      try {
        let latencyMs: number | null = null;
        let usedDnsFallback = false;
        let ok = false;
        let exitCountryCode: string | null = null;

        if (isNativeAndroid()) {
          const wantExit =
            detectExitCountryOnXray &&
            (cfg.category === 'v2ray' || cfg.category === 'json') &&
            !cfg.countryVerifiedByExitIp;
          const nativeRes = await nativePing(cfg, v2raySettings, wantExit);
          latencyMs = nativeRes.latencyMs;
          usedDnsFallback = nativeRes.usedDnsFallback;
          ok = nativeRes.ok;
          exitCountryCode = nativeRes.exitCountryCode || null;
        } else {
          let body: Record<string, unknown> = {host: cfg.host, port: cfg.port, mode: 'tcp'};
          if (cfg.protocol === 'DoH') {
            body = {mode: 'doh', dohUrl: cfg.dohUrl || cfg.rawContent};
          } else if (cfg.protocol === 'DNS') {
            body = {mode: 'dns', host: cfg.host, port: cfg.port || 53};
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
              ? {
                  ...item,
                  latencyMs,
                  lastPingUsedDnsFallback: usedDnsFallback,
                  ...(exitCountryCode
                    ? {
                        countryCode: exitCountryCode,
                        countryVerifiedByIp: true,
                        countryVerifiedByExitIp: true,
                      }
                    : {}),
                }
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
        const concurrency = isNativeAndroid() ? 2 : 6;
        const workers = Array.from({length: Math.min(concurrency, queue.length)}, async () => {
          while (queue.length > 0) {
            const next = queue.shift();
            if (next) await pingSingleConfig(next, false);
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

  const countryCount = useMemo(
    () => new Set(configs.map((c) => c.countryCode).filter((cc) => cc && cc !== 'ZZ')).size,
    [configs]
  );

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
      if (ev.status === 'connected' && ev.configId && ev.exitCountryCode) {
        const exitCc = ev.exitCountryCode;
        setConfigs((prev) => {
          const target = prev.find((c) => c.id === ev.configId);
          if (
            !target ||
            (target.countryCode === exitCc &&
              target.countryVerifiedByIp &&
              target.countryVerifiedByExitIp)
          ) {
            return prev;
          }
          return prev.map((c) =>
            c.id === ev.configId
              ? {
                  ...c,
                  countryCode: exitCc,
                  countryVerifiedByIp: true,
                  countryVerifiedByExitIp: true,
                }
              : c
          );
        });
      }
      if (ev.error && (ev.errorTimestamp || 0) > lastErrorTsRef.current) {
        lastErrorTsRef.current = ev.errorTimestamp || Date.now();
        showToast(ev.error, true);
      }
    };

    const initial = nativeGetVpnState();
    if (initial) applyNativeState(initial);

    window.__expickoNativeEvent = (eventJson: string) => {
      try {
        const parsed = JSON.parse(eventJson) as NativeVpnEvent;
        applyNativeState(parsed);
      } catch {}
    };

    const pollTimer = setInterval(() => {
      const st = nativeGetVpnState();
      if (st) applyNativeState(st);
    }, 2500);

    return () => {
      clearInterval(pollTimer);
      delete window.__expickoNativeEvent;
    };
  }, [showToast]);

  // Browser preview traffic ticker (only used outside Android APK)
  useEffect(() => {
    if (isNativeAndroid() || connection.status !== 'connected') return;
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
  }, [connection.status]);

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
          : v2raySettings.vpnDns;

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
    if (connection.status === 'connected' && connection.configId !== cfg.id) {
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

  const handleDeleteConfig = (id: string) => {
    setConfigs((prev) => prev.filter((c) => c.id !== id));
    if (selectedConfigId === id) setSelectedConfigId(null);
    if (connection.configId === id) {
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
  };

  const appBackgroundStyle = {
    backgroundColor: darkMode ? theme.darkBg : theme.lightBg,
  };

  return (
    <div
      style={appBackgroundStyle}
      className="min-h-screen text-slate-900 dark:text-slate-100 transition-colors duration-200 flex flex-col"
    >
      {/* Top Bar (Blends seamlessly into ExpressVPN arch hero on mobile Home tab) */}
      <header
        className={`sticky top-0 z-30 h-14 px-4 sm:px-6 flex items-center justify-between gap-4 transition-colors ${
          activeTab === 'home'
            ? 'bg-transparent border-b border-transparent text-white lg:border-black/8 lg:dark:border-white/10 lg:backdrop-blur-md lg:bg-white/80 lg:dark:bg-black/40 lg:text-slate-900 lg:dark:text-slate-100'
            : 'border-b border-black/8 dark:border-white/10 backdrop-blur-md bg-white/80 dark:bg-black/40'
        }`}
      >
        <div className="flex items-center gap-2.5 shrink-0">
          <BrandMark size={32} />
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
            className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center cursor-pointer ${
              activeTab === 'home'
                ? 'text-white hover:bg-white/15 lg:text-slate-600 lg:dark:text-slate-300 lg:hover:bg-black/5 lg:dark:hover:bg-white/10'
                : 'text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Main Content: Mobile Single-Tab View / Desktop 2-Column Express Workspace */}
      <main className="flex-1 w-full max-w-7xl mx-auto lg:grid lg:grid-cols-12 lg:gap-6 lg:p-6">
        {/* Left Column: VPN Connection Stage (always shown on Desktop; shown on 'home' tab on Mobile) */}
        <section
          className={`lg:col-span-5 lg:rounded-3xl lg:border lg:border-black/8 lg:dark:border-white/10 lg:bg-white/60 lg:dark:bg-white/[0.03] lg:self-start lg:sticky lg:top-20 ${
            activeTab === 'home' ? 'block' : 'hidden lg:block'
          }`}
        >
          <HomeScreen
            t={t}
            lang={lang}
            isRtl={isRtl}
            theme={theme}
            selectedConfig={selectedConfig}
            connection={connection}
            protocolFilter={protocolFilter}
            v2raySettings={v2raySettings}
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
          />
        </section>

        {/* Right Column: Locations + Subscriptions + Settings */}
        <section
          className={`lg:col-span-7 lg:rounded-3xl lg:border lg:border-black/8 lg:dark:border-white/10 lg:bg-white/60 lg:dark:bg-white/[0.03] lg:min-h-[680px] lg:relative lg:overflow-hidden ${
            activeTab !== 'home' ? 'block' : 'hidden lg:block'
          }`}
        >
          {/* Servers / Locations View */}
          <div
            className={`h-full ${
              (activeTab === 'home' ? desktopRightTab === 'servers' : activeTab === 'servers')
                ? 'block'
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
              isDetectingExitIps={isDetectingExitIps}
              onChangeProtocol={setProtocolFilter}
              onReorderCountry={handleReorderCountry}
              onSelectConfig={handleSelectConfig}
              onPingConfig={pingSingleConfig}
              onPingAll={handlePingAll}
              onDetectExitIps={handleDetectExitCountries}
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
              onRefreshSub={refreshSubscription}
              onOpenFab={() => setModalMode('fab_menu')}
            />
          </div>

          {/* Subscriptions View */}
          <div
            className={`${
              (activeTab === 'home' ? desktopRightTab === 'subs' : activeTab === 'subs')
                ? 'block'
                : 'hidden'
            }`}
          >
            <SubscriptionsScreen
              t={t}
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
            className={`${
              (activeTab === 'home' ? desktopRightTab === 'settings' : activeTab === 'settings')
                ? 'block'
                : 'hidden'
            }`}
          >
            <SettingsScreen
              t={t}
              lang={lang}
              theme={theme}
              themeId={themeId}
              darkMode={darkMode}
              v2raySettings={v2raySettings}
              onChangeTheme={setThemeId}
              onToggleDarkMode={() => setDarkMode(!darkMode)}
              onChangeLanguage={setLang}
              onUpdateV2ray={setV2raySettings}
            />
          </div>
        </section>
      </main>

      {/* Mobile Bottom Navigation Bar (ExpressVPN Android style, <= 15% height) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 border-t border-black/10 dark:border-white/10 backdrop-blur-md bg-white/92 dark:bg-[#111519]/92 grid grid-cols-4 items-center">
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
              className="h-full flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer"
              style={active ? {color: theme.accent} : undefined}
            >
              <tab.icon
                className={`w-5 h-5 ${
                  active ? '' : 'text-slate-500 dark:text-slate-400'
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
        pendingDohUrl={pendingDohUrl}
        pendingSubUrl={pendingSubUrl}
        onClose={() => {
          setModalMode(null);
          setEditingConfig(null);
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

      {/* Toast Notification (Responsive wrap + dismiss button so long core messages never clip) */}
      {toast && (
        <div className="animate-toast-in fixed top-16 left-1/2 -translate-x-1/2 z-[60] w-[min(92vw,420px)] px-4 py-3 rounded-2xl shadow-2xl text-xs font-semibold text-white bg-slate-900/95 dark:bg-slate-800/95 backdrop-blur-md border border-white/15 flex items-start justify-between gap-2.5">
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
    </div>
  );
}
