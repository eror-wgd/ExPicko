import {
  Check,
  ClipboardPaste,
  Copy,
  Download,
  FileUp,
  Globe,
  KeyRound,
  Link2,
  Plus,
  Shield,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import JSZip from 'jszip';
import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import type {VpnConfig, WireGuardPeer} from '../types/vpn.ts';
import {COUNTRY_CATALOG, detectCountryFromNameOnly} from '../utils/countries.ts';
import {deriveWireGuardPublicKey, generateWireGuardKeypair} from '../utils/cryptoWireguard.ts';
import type {TranslationDict} from '../utils/i18n.ts';
import {
  isNativeAndroid,
  nativeExportFile,
  nativeReadClipboard,
  nativeWriteClipboard,
} from '../utils/nativeBridge.ts';
import {
  autoParseClipboardOrFile,
  detectWgAddressFamilies,
  extractHostPortFromDns,
  filterWireGuardAllowedIps,
  filterWireGuardDns,
  isIpv6EndpointOrCidr,
  normalizeDnsEndpoint,
  parseJsonConfigText,
  parseV2rayUri,
  serializeDnsConfig,
  serializeWireGuardConfig,
} from '../utils/parsers.ts';
import type {ThemePalette} from '../utils/themes.ts';

export type ModalMode =
  | null
  | 'fab_menu'
  | 'clipboard_paste'
  | 'doh_name_prompt'
  | 'add_sub'
  | 'manual_wg'
  | 'manual_dns'
  | 'manual_doh'
  | 'edit_config'
  | 'export_config'
  | 'batch_export';

interface AddConfigModalsProps {
  t: TranslationDict;
  lang: string;
  theme: ThemePalette;
  mode: ModalMode;
  editingConfig: VpnConfig | null;
  batchExportConfigs?: VpnConfig[];
  pendingDohUrl: string;
  pendingSubUrl: string;
  onClose: () => void;
  onSetMode: (m: ModalMode) => void;
  onAddConfigs: (newConfigs: VpnConfig[]) => void;
  onUpdateConfig: (updated: VpnConfig) => void;
  onAddSubscription: (name: string, url: string) => Promise<void>;
  onRequestDohName: (dohUrl: string) => void;
  onRequestSubName: (url: string) => void;
  onShowToast: (msg: string, isError?: boolean) => void;
}

export function AddConfigModals({
  t,
  lang,
  theme,
  mode,
  editingConfig,
  batchExportConfigs = [],
  pendingDohUrl,
  pendingSubUrl,
  onClose,
  onSetMode,
  onAddConfigs,
  onUpdateConfig,
  onAddSubscription,
  onRequestDohName,
  onRequestSubName,
  onShowToast,
}: AddConfigModalsProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Paste fallback state
  const [pasteText, setPasteText] = useState('');

  // DoH state
  const [dohName, setDohName] = useState('');
  const [dohUrl, setDohUrl] = useState('');

  // Subscription state
  const [subName, setSubName] = useState('');
  const [subUrl, setSubUrl] = useState('');
  const [subLoading, setSubLoading] = useState(false);

  // Manual WireGuard state
  const [wgName, setWgName] = useState('');
  const [wgCountry, setWgCountry] = useState('DE');
  const [wgSecret, setWgSecret] = useState(false);
  const [wgPrivateKey, setWgPrivateKey] = useState('');
  const [wgPublicKey, setWgPublicKey] = useState('');
  const [wgAddress, setWgAddress] = useState('10.0.0.2/32');
  const [wgDns, setWgDns] = useState('9.9.9.9');
  const [wgMtu, setWgMtu] = useState('1280');
  const [wgPeers, setWgPeers] = useState<WireGuardPeer[]>([
    {
      publicKey: '',
      presharedKey: '',
      endpoint: '',
      allowedIPs: '0.0.0.0/0',
      persistentKeepalive: 25,
    },
  ]);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Manual DNS state
  const [dnsName, setDnsName] = useState('');
  const [dnsCountry, setDnsCountry] = useState('DE');
  const [dnsSecret, setDnsSecret] = useState(false);
  const [dnsPrimary, setDnsPrimary] = useState('');
  const [dnsSecondary, setDnsSecondary] = useState('');
  const [dnsPrimaryV6, setDnsPrimaryV6] = useState('');
  const [dnsSecondaryV6, setDnsSecondaryV6] = useState('');

  // Edit Config state
  const [editName, setEditName] = useState('');
  const [editRaw, setEditRaw] = useState('');

  useEffect(() => {
    if (mode === 'doh_name_prompt') {
      setDohName('');
      setDohUrl(pendingDohUrl);
    } else if (mode === 'manual_doh') {
      setDohName('');
      setDohUrl('https://dns.quad9.net/dns-query');
    } else if (mode === 'add_sub') {
      setSubName('');
      setSubUrl(pendingSubUrl || '');
    } else if (mode === 'manual_wg') {
      const pair = generateWireGuardKeypair();
      setWgName('');
      setWgCountry('DE');
      setWgSecret(false);
      setWgPrivateKey(pair.privateKey);
      setWgPublicKey(pair.publicKey);
      setWgAddress('10.0.0.2/32');
      setWgDns('9.9.9.9');
      setWgMtu('1280');
      setWgPeers([
        {
          publicKey: '',
          presharedKey: '',
          endpoint: '',
          allowedIPs: '0.0.0.0/0',
          persistentKeepalive: 25,
        },
      ]);
    } else if (mode === 'manual_dns') {
      setDnsName('');
      setDnsCountry('DE');
      setDnsSecret(false);
      setDnsPrimary('');
      setDnsSecondary('');
      setDnsPrimaryV6('');
      setDnsSecondaryV6('');
    } else if (mode === 'edit_config' && editingConfig) {
      setEditName(editingConfig.name);
      setEditRaw(editingConfig.rawContent);
      if (editingConfig.wireguard) {
        setWgName(editingConfig.name);
        setWgCountry(editingConfig.countryCode);
        setWgSecret(editingConfig.secret);
        setWgPrivateKey(editingConfig.wireguard.privateKey);
        setWgPublicKey(
          editingConfig.wireguard.publicKey ||
            deriveWireGuardPublicKey(editingConfig.wireguard.privateKey) ||
            ''
        );
        setWgAddress(editingConfig.wireguard.address);
        setWgDns(editingConfig.wireguard.dns);
        setWgMtu(editingConfig.wireguard.mtu ? String(editingConfig.wireguard.mtu) : '');
        setWgPeers(editingConfig.wireguard.peers || []);
      }
      if (editingConfig.dns) {
        setDnsName(editingConfig.name);
        setDnsCountry(editingConfig.countryCode);
        setDnsSecret(editingConfig.secret);
        setDnsPrimary(editingConfig.dns.primary || '');
        setDnsSecondary(editingConfig.dns.secondary || '');
        setDnsPrimaryV6(editingConfig.dns.primaryIpv6 || '');
        setDnsSecondaryV6(editingConfig.dns.secondaryIpv6 || '');
      }
      if (editingConfig.protocol === 'DoH') {
        setDohName(editingConfig.name);
        setDohUrl(editingConfig.dohUrl || editingConfig.rawContent);
      }
    }
  }, [mode, editingConfig, pendingDohUrl, pendingSubUrl]);

  if (!mode) return null;

  const copyText = async (text: string, fieldId: string) => {
    try {
      if (isNativeAndroid() && nativeWriteClipboard(text)) {
        setCopiedField(fieldId);
        setTimeout(() => setCopiedField(null), 1500);
        return;
      }
      await navigator.clipboard.writeText(text);
      setCopiedField(fieldId);
      setTimeout(() => setCopiedField(null), 1500);
    } catch {
      onShowToast(t.invalidFormat, true);
    }
  };

  const processImportedText = (raw: string, fileName?: string) => {
    const result = autoParseClipboardOrFile(raw, fileName);
    if (!result.ok) {
      onShowToast(
        result.error === 'MISSING_COUNTRY' ? t.missingCountryError : t.invalidFormat,
        true
      );
      return;
    }
    if (result.needsDohName) {
      onRequestDohName(result.needsDohName.dohUrl);
      return;
    }
    if (result.needsSubscriptionName) {
      onRequestSubName(result.needsSubscriptionName.url);
      return;
    }
    if (result.configs.length > 0) {
      onAddConfigs(result.configs);
      onShowToast(`${t.importSuccess} (${result.configs.length})`);
      onClose();
    } else {
      onShowToast(t.invalidFormat, true);
    }
  };

  const handleClipboardImport = async () => {
    if (isNativeAndroid()) {
      const nativeText = nativeReadClipboard();
      if (nativeText && nativeText.trim()) {
        processImportedText(nativeText);
        return;
      }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          processImportedText(text);
          return;
        }
      }
    } catch {
      // Fallback to paste modal if clipboard permission is unavailable
    }
    setPasteText('');
    onSetMode('clipboard_paste');
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let addedCount = 0;
    let hadError = false;
    let hadMissingCountry = false;
    const batchConfigs: VpnConfig[] = [];

    const ignoredBinaryExt = /\.(png|jpe?g|gif|webp|bmp|ico|pdf|apk|exe|dll|so|bin|mp3|mp4|wav|ogg|woff2?|ttf|otf|zip)$/i;

    for (const file of Array.from(files)) {
      const lowerName = file.name.toLowerCase();
      const isZip =
        lowerName.endsWith('.zip') ||
        file.type === 'application/zip' ||
        file.type === 'application/x-zip-compressed';

      if (isZip) {
        try {
          const buf = await file.arrayBuffer();
          const zip = await JSZip.loadAsync(buf);
          let zipHadAnyValid = false;
          for (const entry of Object.values(zip.files)) {
            if (entry.dir) continue;
            if (entry.name.startsWith('__MACOSX/')) continue;
            const baseName = entry.name.split('/').pop() || entry.name;
            if (!baseName || baseName.startsWith('.') || ignoredBinaryExt.test(baseName)) {
              continue;
            }
            try {
              const entryText = await entry.async('string');
              if (!entryText.trim()) continue;
              const parsed = autoParseClipboardOrFile(entryText, baseName);
              if (parsed.ok && parsed.configs.length > 0) {
                // Inside ZIP archives, accept strictly valid WireGuard and DNS configs
                const validZipConfigs = parsed.configs.filter(
                  (c) => c.category === 'wireguard' || c.category === 'dns'
                );
                if (validZipConfigs.length > 0) {
                  batchConfigs.push(...validZipConfigs);
                  addedCount += validZipConfigs.length;
                  zipHadAnyValid = true;
                }
              }
            } catch {
              // Skip invalid or non-UTF8 zip entries cleanly
            }
          }
          if (!zipHadAnyValid) {
            hadError = true;
          }
        } catch {
          hadError = true;
        }
        continue;
      }

      const content = await file.text();
      const result = autoParseClipboardOrFile(content, file.name);
      if (!result.ok) {
        if (result.error === 'MISSING_COUNTRY') hadMissingCountry = true;
        else hadError = true;
      } else if (result.configs.length > 0) {
        batchConfigs.push(...result.configs);
        addedCount += result.configs.length;
      } else {
        hadError = true;
      }
    }

    if (batchConfigs.length > 0) {
      onAddConfigs(batchConfigs);
      onShowToast(`${t.importSuccess} (${addedCount})`);
      onClose();
    } else if (hadMissingCountry) {
      onShowToast(t.missingCountryError, true);
    } else if (hadError) {
      onShowToast(t.invalidFormat, true);
    }
  };

  const handleSaveManualWg = () => {
    if (!wgPrivateKey.trim()) {
      onShowToast(t.invalidFormat, true);
      return;
    }
    const resolvedAddress = wgAddress.trim() || '10.0.0.2/32';
    const {hasV4, hasV6} = detectWgAddressFamilies(resolvedAddress);
    const cleanPeers = wgPeers
      .filter((p) => p.publicKey.trim())
      .map((p) => ({
        ...p,
        allowedIPs: filterWireGuardAllowedIps(p.allowedIPs, resolvedAddress),
      }));
    const filteredDns = filterWireGuardDns(wgDns, resolvedAddress);
    const wgData = {
      privateKey: wgPrivateKey.trim(),
      publicKey: deriveWireGuardPublicKey(wgPrivateKey.trim()) || wgPublicKey.trim(),
      address: resolvedAddress,
      dns: filteredDns,
      mtu: wgMtu.trim() ? parseInt(wgMtu.trim(), 10) || undefined : undefined,
      peers: cleanPeers,
    };
    const rawContent = serializeWireGuardConfig(wgCountry, wgSecret, wgData);
    const ep = cleanPeers[0]?.endpoint || '';
    const epMatch = ep.match(/^(\[[^\]]+\]|[^:]+):(\d+)$/);
    const fallbackDns = hasV6 && !hasV4 ? '[2620:fe::fe]:53' : '9.9.9.9';
    const firstDns = (filteredDns || fallbackDns).split(',')[0].trim();
    const firstDnsParsed = extractHostPortFromDns(
      normalizeDnsEndpoint(firstDns, isIpv6EndpointOrCidr(firstDns))
    );
    const host = ep
      ? epMatch
        ? epMatch[1].replace(/^\[|\]$/g, '')
        : ep
      : firstDnsParsed.host;
    const port = ep ? (epMatch ? parseInt(epMatch[2], 10) || 51820 : 51820) : firstDnsParsed.port;

    if (mode === 'edit_config' && editingConfig) {
      onUpdateConfig({
        ...editingConfig,
        name: wgName.trim() || editingConfig.name,
        countryCode: wgCountry,
        secret: wgSecret,
        host,
        port,
        wireguard: wgData,
        rawContent,
      });
      onClose();
      return;
    }

    onAddConfigs([
      {
        id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        name: wgName.trim() || `WireGuard ${wgCountry}`,
        protocol: 'WireGuard',
        category: 'wireguard',
        countryCode: wgCountry,
        secret: wgSecret,
        host,
        port,
        wireguard: wgData,
        rawContent,
        createdAt: Date.now(),
      },
    ]);
    onShowToast(t.importSuccess);
    onClose();
  };

  const handleSaveManualDns = () => {
    if (!dnsPrimary.trim() && !dnsPrimaryV6.trim()) {
      onShowToast(t.invalidFormat, true);
      return;
    }
    const primary = dnsPrimary.trim() ? normalizeDnsEndpoint(dnsPrimary, false) : undefined;
    const secondary = dnsSecondary.trim() ? normalizeDnsEndpoint(dnsSecondary, false) : undefined;
    const primaryIpv6 = dnsPrimaryV6.trim() ? normalizeDnsEndpoint(dnsPrimaryV6, true) : undefined;
    const secondaryIpv6 = dnsSecondaryV6.trim()
      ? normalizeDnsEndpoint(dnsSecondaryV6, true)
      : undefined;

    const dnsData = {primary, secondary, primaryIpv6, secondaryIpv6};
    const rawContent = serializeDnsConfig(dnsCountry, dnsSecret, dnsData);
    const {host, port} = extractHostPortFromDns(primary || primaryIpv6 || '9.9.9.9:53');

    if (mode === 'edit_config' && editingConfig) {
      onUpdateConfig({
        ...editingConfig,
        name: dnsName.trim() || editingConfig.name,
        countryCode: dnsCountry,
        secret: dnsSecret,
        host,
        port,
        dns: dnsData,
        rawContent,
      });
      onClose();
      return;
    }

    onAddConfigs([
      {
        id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        name: dnsName.trim() || `DNS ${host}`,
        protocol: 'DNS',
        category: 'dns',
        countryCode: dnsCountry,
        secret: dnsSecret,
        host,
        port,
        dns: dnsData,
        rawContent,
        createdAt: Date.now(),
      },
    ]);
    onShowToast(t.importSuccess);
    onClose();
  };

  const handleSaveDoh = () => {
    const cleanUrl = dohUrl.trim();
    if (!cleanUrl.startsWith('https://')) {
      onShowToast(t.invalidFormat, true);
      return;
    }
    let host = 'dns.quad9.net';
    try {
      host = new URL(cleanUrl).hostname;
    } catch {
      onShowToast(t.invalidFormat, true);
      return;
    }

    if (mode === 'edit_config' && editingConfig) {
      onUpdateConfig({
        ...editingConfig,
        name: dohName.trim() || host,
        host,
        port: 443,
        dohUrl: cleanUrl,
        rawContent: cleanUrl,
      });
      onClose();
      return;
    }

    onAddConfigs([
      {
        id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        name: dohName.trim() || host,
        protocol: 'DoH',
        category: 'doh',
        countryCode: 'DOH',
        secret: false,
        host,
        port: 443,
        dohUrl: cleanUrl,
        rawContent: cleanUrl,
        createdAt: Date.now(),
      },
    ]);
    onShowToast(t.importSuccess);
    onClose();
  };

  const handleSaveGenericEdit = () => {
    if (!editingConfig) return;
    if (editingConfig.category === 'v2ray') {
      const parsed = parseV2rayUri(
        editRaw,
        editingConfig.subscriptionId,
        editingConfig.subscriptionName
      );
      if (!parsed) {
        onShowToast(t.invalidFormat, true);
        return;
      }
      const finalName = editName.trim() || parsed.name;
      const detectedCountry = detectCountryFromNameOnly(finalName);
      if (detectedCountry === 'ZZ') {
        onShowToast(t.missingCountryError, true);
        return;
      }
      onUpdateConfig({
        ...parsed,
        id: editingConfig.id,
        name: finalName,
        countryCode: detectedCountry,
        createdAt: editingConfig.createdAt,
      });
      onClose();
      return;
    }
    if (editingConfig.category === 'json') {
      const res = parseJsonConfigText(
        editRaw,
        editName.trim() || editingConfig.name,
        editingConfig.subscriptionId,
        editingConfig.subscriptionName,
        true
      );
      if (!res.ok) {
        onShowToast(
          res.error === 'MISSING_COUNTRY' ? t.missingCountryError : t.invalidFormat,
          true
        );
        return;
      }
      if (!res.configs[0]) {
        onShowToast(t.invalidFormat, true);
        return;
      }
      onUpdateConfig({
        ...res.configs[0],
        id: editingConfig.id,
        createdAt: editingConfig.createdAt,
      });
      onClose();
      return;
    }
  };

  const handleDownloadExport = (cfg: VpnConfig) => {
    if (cfg.secret) return;
    const ext =
      cfg.protocol === 'WireGuard'
        ? 'conf'
        : cfg.protocol === 'Json'
          ? 'json'
          : 'txt';
    const fileName = `${cfg.name || 'config'}.${ext}`;
    if (isNativeAndroid()) {
      nativeExportFile(fileName, cfg.rawContent);
      return;
    }
    const blob = new Blob([cfg.rawContent], {type: 'text/plain;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const countryOptions = COUNTRY_CATALOG.filter((c) => c.code !== 'ZZ');

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".conf,.txt,.json,.zip,application/zip,application/x-zip-compressed"
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      <div className="animate-modal-pop theme-surface w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border shadow-2xl overflow-hidden">
        {/* Drag handle (mobile) + Header */}
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-600 rounded-full mx-auto mt-3" />
        <div className="flex items-center justify-between px-5 py-4 border-b border-black/8 dark:border-white/10">
          <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
            {mode === 'fab_menu' && t.addConfigTitle}
            {mode === 'clipboard_paste' && t.pasteFallbackTitle}
            {mode === 'doh_name_prompt' && t.dohNamePromptTitle}
            {mode === 'add_sub' && t.addSubscription}
            {mode === 'manual_wg' && t.createWireguard}
            {mode === 'manual_dns' && t.createDns}
            {mode === 'manual_doh' && t.createDoh}
            {mode === 'edit_config' && `${t.edit}: ${editingConfig?.name || ''}`}
            {mode === 'export_config' && `${t.export}: ${editingConfig?.name || ''}`}
            {mode === 'batch_export' && `${t.exportSelected} (${batchExportConfigs.filter((c) => !c.secret).length})`}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center text-slate-500 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {mode === 'fab_menu' && (
            <div className="space-y-2">
              {[
                {
                  icon: ClipboardPaste,
                  title: t.importClipboard,
                  desc: t.importClipboardDesc,
                  onClick: handleClipboardImport,
                },
                {
                  icon: FileUp,
                  title: t.importFile,
                  desc: t.importFileDesc,
                  onClick: () => fileInputRef.current?.click(),
                },
                {
                  icon: Link2,
                  title: t.addSubscription,
                  desc: t.addSubscriptionDesc,
                  onClick: () => onSetMode('add_sub'),
                },
                {
                  icon: KeyRound,
                  title: t.createWireguard,
                  desc: t.createWireguardDesc,
                  onClick: () => onSetMode('manual_wg'),
                },
                {
                  icon: Wifi,
                  title: t.createDns,
                  desc: t.createDnsDesc,
                  onClick: () => onSetMode('manual_dns'),
                },
                {
                  icon: Shield,
                  title: t.createDoh,
                  desc: t.createDohDesc,
                  onClick: () => onSetMode('manual_doh'),
                },
              ].map((item, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={item.onClick}
                  className="w-full min-h-[60px] px-4 py-3 rounded-2xl border border-black/8 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] flex items-center gap-3.5 text-start transition-colors cursor-pointer"
                >
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0"
                    style={{backgroundColor: theme.accent}}
                  >
                    <item.icon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                      {item.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {item.desc}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {mode === 'clipboard_paste' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.pasteFallbackHint}</p>
              <textarea
                rows={7}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                dir="ltr"
                placeholder="vless://... | [Interface]... | Primary: 9.9.9.9:53 | https://..."
                className="w-full rounded-xl border border-black/15 dark:border-white/15 bg-black/[0.02] dark:bg-white/5 p-3 text-xs font-mono-num text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-400/50"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  onClick={() => processImportedText(pasteText)}
                  className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white cursor-pointer"
                  style={{backgroundColor: theme.accent}}
                >
                  {t.importNow}
                </button>
              </div>
            </div>
          )}

          {(mode === 'doh_name_prompt' || mode === 'manual_doh') && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  {t.dohNameLabel}
                </label>
                <input
                  type="text"
                  value={dohName}
                  onChange={(e) => setDohName(e.target.value)}
                  placeholder="Quad9 / Cloudflare"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 dark:border-white/15 bg-transparent text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  {t.dohUrlLabel}
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={dohUrl}
                  onChange={(e) => setDohUrl(e.target.value)}
                  readOnly={mode === 'doh_name_prompt'}
                  placeholder="https://dns.quad9.net/dns-query"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 dark:border-white/15 bg-transparent text-sm font-mono-num text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  onClick={handleSaveDoh}
                  className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white cursor-pointer"
                  style={{backgroundColor: theme.accent}}
                >
                  {t.save}
                </button>
              </div>
            </div>
          )}

          {mode === 'add_sub' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  {t.subNameLabel}
                </label>
                <input
                  type="text"
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder="My Servers"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 dark:border-white/15 bg-transparent text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  {t.subUrlLabel}
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={subUrl}
                  onChange={(e) => setSubUrl(e.target.value)}
                  placeholder="https://example.com/sub/..."
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 dark:border-white/15 bg-transparent text-sm font-mono-num text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  disabled={subLoading || !subUrl.trim()}
                  onClick={async () => {
                    setSubLoading(true);
                    try {
                      await onAddSubscription(subName.trim() || 'Subscription', subUrl.trim());
                      onClose();
                    } finally {
                      setSubLoading(false);
                    }
                  }}
                  className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
                  style={{backgroundColor: theme.accent}}
                >
                  {subLoading ? t.subSyncing : t.importNow}
                </button>
              </div>
            </div>
          )}

          {(mode === 'manual_wg' || (mode === 'edit_config' && editingConfig?.protocol === 'WireGuard')) && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {t.configName}
                  </label>
                  <input
                    type="text"
                    value={wgName}
                    onChange={(e) => setWgName(e.target.value)}
                    placeholder="My WireGuard"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {t.country}
                  </label>
                  <select
                    value={wgCountry}
                    onChange={(e) => setWgCountry(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1E252D] text-sm text-slate-900 dark:text-slate-100"
                  >
                    {countryOptions.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {lang === 'fa' ? c.fa : c.en} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* #Secret toggle */}
              <div className="flex items-center justify-between p-3 rounded-xl border border-black/10 dark:border-white/10">
                <div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {t.secretProtection}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {wgSecret ? t.secretOn : t.secretOff}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setWgSecret(!wgSecret)}
                  className={`w-12 h-7 rounded-full transition-colors p-1 cursor-pointer ${
                    wgSecret ? 'bg-amber-600' : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      wgSecret ? 'translate-x-5 rtl:-translate-x-5' : ''
                    }`}
                  />
                </button>
              </div>

              {/* Curve25519 Keypair Generator */}
              <div className="space-y-2.5 p-3.5 rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Curve25519 Keys
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const pair = generateWireGuardKeypair();
                      setWgPrivateKey(pair.privateKey);
                      setWgPublicKey(pair.publicKey);
                    }}
                    className="min-h-[34px] px-3 rounded-lg text-xs font-semibold text-white cursor-pointer"
                    style={{backgroundColor: theme.accent}}
                  >
                    {t.generateKeys}
                  </button>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.privateKey}
                    </label>
                    <button
                      type="button"
                      onClick={() => copyText(wgPrivateKey, 'priv')}
                      className="text-[11px] font-medium flex items-center gap-1 text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      {copiedField === 'priv' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      {copiedField === 'priv' ? t.copied : t.copy}
                    </button>
                  </div>
                  <input
                    type="text"
                    dir="ltr"
                    value={wgPrivateKey}
                    onChange={(e) => {
                      const v = e.target.value;
                      setWgPrivateKey(v);
                      const derived = deriveWireGuardPublicKey(v);
                      if (derived) setWgPublicKey(derived);
                    }}
                    className="w-full min-h-[38px] px-2.5 rounded-lg border border-black/10 dark:border-white/10 bg-white dark:bg-black/20 font-mono-num text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.publicKey}
                    </label>
                    <button
                      type="button"
                      onClick={() => copyText(wgPublicKey, 'pub')}
                      className="text-[11px] font-medium flex items-center gap-1 text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      {copiedField === 'pub' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      {copiedField === 'pub' ? t.copied : t.copy}
                    </button>
                  </div>
                  <input
                    type="text"
                    dir="ltr"
                    readOnly
                    value={wgPublicKey}
                    className="w-full min-h-[38px] px-2.5 rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-black/30 font-mono-num text-xs text-slate-700 dark:text-slate-300"
                  />
                </div>
              </div>

              {/* Interface fields */}
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    {t.interfaceAddress}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={wgAddress}
                    onChange={(e) => setWgAddress(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    {t.mtu}
                  </label>
                  <input
                    type="number"
                    dir="ltr"
                    value={wgMtu}
                    onChange={(e) => setWgMtu(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  {t.dnsServers}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={wgDns}
                  onChange={(e) => setWgDns(e.target.value)}
                  placeholder="9.9.9.9, 1.1.1.1"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              {/* Peers */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {t.peers} ({wgPeers.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const {hasV4, hasV6} = detectWgAddressFamilies(wgAddress);
                      const defaultAllowed = [
                        ...(hasV4 ? ['0.0.0.0/0'] : []),
                        ...(hasV6 ? ['::/0'] : []),
                      ].join(', ');
                      setWgPeers((prev) => [
                        ...prev,
                        {
                          publicKey: '',
                          presharedKey: '',
                          endpoint: '',
                          allowedIPs: defaultAllowed,
                          persistentKeepalive: 25,
                        },
                      ]);
                    }}
                    className="min-h-[34px] px-3 rounded-lg bg-black/5 dark:bg-white/10 text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {t.addPeer}
                  </button>
                </div>

                {wgPeers.map((peer, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl border border-black/10 dark:border-white/10 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Peer #{idx + 1}
                      </span>
                      {wgPeers.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setWgPeers((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-xs text-rose-600 flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {t.removePeer}
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      placeholder={t.peerPublicKey}
                      value={peer.publicKey}
                      onChange={(e) =>
                        setWgPeers((prev) =>
                          prev.map((p, i) => (i === idx ? {...p, publicKey: e.target.value} : p))
                        )
                      }
                      className="w-full min-h-[38px] px-2.5 rounded-lg border border-black/10 dark:border-white/10 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      placeholder={t.presharedKey}
                      value={peer.presharedKey || ''}
                      onChange={(e) =>
                        setWgPeers((prev) =>
                          prev.map((p, i) => (i === idx ? {...p, presharedKey: e.target.value} : p))
                        )
                      }
                      className="w-full min-h-[38px] px-2.5 rounded-lg border border-black/10 dark:border-white/10 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        dir="ltr"
                        placeholder={t.endpoint}
                        value={peer.endpoint}
                        onChange={(e) =>
                          setWgPeers((prev) =>
                            prev.map((p, i) => (i === idx ? {...p, endpoint: e.target.value} : p))
                          )
                        }
                        className="w-full min-h-[38px] px-2.5 rounded-lg border border-black/10 dark:border-white/10 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        dir="ltr"
                        placeholder={t.allowedIPs}
                        value={peer.allowedIPs}
                        onChange={(e) =>
                          setWgPeers((prev) =>
                            prev.map((p, i) => (i === idx ? {...p, allowedIPs: e.target.value} : p))
                          )
                        }
                        className="w-full min-h-[38px] px-2.5 rounded-lg border border-black/10 dark:border-white/10 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  onClick={handleSaveManualWg}
                  className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white cursor-pointer"
                  style={{backgroundColor: theme.accent}}
                >
                  {mode === 'edit_config' ? t.save : t.create}
                </button>
              </div>
            </div>
          )}

          {(mode === 'manual_dns' || (mode === 'edit_config' && editingConfig?.protocol === 'DNS')) && (
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {t.configName}
                  </label>
                  <input
                    type="text"
                    value={dnsName}
                    onChange={(e) => setDnsName(e.target.value)}
                    placeholder="My DNS"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {t.country}
                  </label>
                  <select
                    value={dnsCountry}
                    onChange={(e) => setDnsCountry(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1E252D] text-sm text-slate-900 dark:text-slate-100"
                  >
                    {countryOptions.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {lang === 'fa' ? c.fa : c.en} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl border border-black/10 dark:border-white/10">
                <div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {t.secretProtection}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {dnsSecret ? t.secretOn : t.secretOff}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDnsSecret(!dnsSecret)}
                  className={`w-12 h-7 rounded-full transition-colors p-1 cursor-pointer ${
                    dnsSecret ? 'bg-amber-600' : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      dnsSecret ? 'translate-x-5 rtl:-translate-x-5' : ''
                    }`}
                  />
                </button>
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400">{t.portDefaultHint}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    {t.primaryDns}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={dnsPrimary}
                    onChange={(e) => setDnsPrimary(e.target.value)}
                    placeholder="9.9.9.9 or 9.9.9.9:53"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    {t.secondaryDns}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={dnsSecondary}
                    onChange={(e) => setDnsSecondary(e.target.value)}
                    placeholder="149.112.112.112"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    {t.primaryIpv6}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={dnsPrimaryV6}
                    onChange={(e) => setDnsPrimaryV6(e.target.value)}
                    placeholder="[2620:fe::fe]:53"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    {t.secondaryIpv6}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={dnsSecondaryV6}
                    onChange={(e) => setDnsSecondaryV6(e.target.value)}
                    placeholder="[2620:fe::9]:53"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  onClick={handleSaveManualDns}
                  className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white cursor-pointer"
                  style={{backgroundColor: theme.accent}}
                >
                  {mode === 'edit_config' ? t.save : t.create}
                </button>
              </div>
            </div>
          )}

          {mode === 'edit_config' && editingConfig?.protocol === 'DoH' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  {t.dohNameLabel}
                </label>
                <input
                  type="text"
                  value={dohName}
                  onChange={(e) => setDohName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 dark:border-white/15 bg-transparent text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  {t.dohUrlLabel}
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={dohUrl}
                  onChange={(e) => setDohUrl(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 dark:border-white/15 bg-transparent text-sm font-mono-num text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  onClick={handleSaveDoh}
                  className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white cursor-pointer"
                  style={{backgroundColor: theme.accent}}
                >
                  {t.save}
                </button>
              </div>
            </div>
          )}

          {mode === 'edit_config' &&
            editingConfig &&
            (editingConfig.category === 'v2ray' || editingConfig.category === 'json') && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    {t.configName}
                  </label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    {t.rawConfigEditor}
                  </label>
                  <textarea
                    rows={8}
                    dir="ltr"
                    value={editRaw}
                    onChange={(e) => setEditRaw(e.target.value)}
                    className="w-full rounded-xl border border-black/15 dark:border-white/15 bg-black/[0.02] dark:bg-white/5 p-3 font-mono-num text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    {t.cancel}
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveGenericEdit}
                    className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white cursor-pointer"
                    style={{backgroundColor: theme.accent}}
                  >
                    {t.save}
                  </button>
                </div>
              </div>
            )}

          {mode === 'export_config' && editingConfig && !editingConfig.secret && (
            <div className="space-y-4">
              <pre
                dir="ltr"
                className="w-full max-h-64 overflow-auto rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-black/30 p-3.5 font-mono-num text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-all"
              >
                {editingConfig.rawContent}
              </pre>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => copyText(editingConfig.rawContent, 'export')}
                  className="min-h-[44px] px-4 rounded-xl border border-black/15 dark:border-white/15 text-sm font-medium text-slate-800 dark:text-slate-100 flex items-center gap-2 cursor-pointer"
                >
                  {copiedField === 'export' ? (
                    <Check className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  {copiedField === 'export' ? t.copied : t.copyConfig}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadExport(editingConfig)}
                  className="min-h-[44px] px-4 rounded-xl text-sm font-semibold text-white flex items-center gap-2 cursor-pointer"
                  style={{backgroundColor: theme.accent}}
                >
                  <Download className="w-4 h-4" />
                  {t.exportFile}
                </button>
              </div>
            </div>
          )}

          {mode === 'batch_export' && (() => {
            const exportable = batchExportConfigs.filter((c) => !c.secret);
            const hasSkippedSecret = exportable.length < batchExportConfigs.length;
            const combinedText = exportable.map((c) => c.rawContent.trim()).join('\n\n');
            return (
              <div className="space-y-4">
                {hasSkippedSecret && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-700 dark:text-amber-300">
                    {t.batchExportPartialNote}
                  </div>
                )}
                <pre
                  dir="ltr"
                  className="w-full max-h-64 overflow-auto rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-black/30 p-3.5 font-mono-num text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-all"
                >
                  {combinedText}
                </pre>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => copyText(combinedText, 'batch_export')}
                    className="min-h-[44px] px-4 rounded-xl border border-black/15 dark:border-white/15 text-sm font-medium text-slate-800 dark:text-slate-100 flex items-center gap-2 cursor-pointer"
                  >
                    {copiedField === 'batch_export' ? (
                      <Check className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                    {copiedField === 'batch_export' ? t.copied : t.copyConfig}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const fileName = `ExPickoVPN_export_${exportable.length}.txt`;
                      if (isNativeAndroid()) {
                        nativeExportFile(fileName, combinedText);
                        return;
                      }
                      const blob = new Blob([combinedText], {type: 'text/plain;charset=utf-8'});
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = fileName;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="min-h-[44px] px-4 rounded-xl text-sm font-semibold text-white flex items-center gap-2 cursor-pointer"
                    style={{backgroundColor: theme.accent}}
                  >
                    <Download className="w-4 h-4" />
                    {t.exportFile}
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      </div>
    </div>,
    document.body
  );
}
