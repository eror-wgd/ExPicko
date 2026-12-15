import {Download, WifiOff, X} from 'lucide-react';
import {useState} from 'react';
import {createPortal} from 'react-dom';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWAInstall.ts';
import type {TranslationDict} from '../utils/i18n.ts';
import {isNativeAndroid} from '../utils/nativeBridge.ts';
import type {ThemePalette} from '../utils/themes.ts';

interface PWAInstallButtonProps {
  t: TranslationDict;
  theme: ThemePalette;
}

export function PWAInstallButton({t, theme}: PWAInstallButtonProps) {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled || isNativeAndroid()) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="min-h-[36px] px-3 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-transform active:scale-95 cursor-pointer"
        style={{backgroundColor: theme.accent}}
      >
        <Download className="w-3.5 h-3.5" />
        <span>{t.installApp}</span>
      </button>

      {showGuide &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#1B222A] border border-black/10 dark:border-white/10 p-5 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                  {t.installGuideTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Close"
                  className="min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center text-slate-500 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {isIOS ? t.installGuideIos : t.installGuideAndroid}
              </p>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full min-h-[44px] rounded-xl text-sm font-semibold text-white cursor-pointer"
                style={{backgroundColor: theme.accent}}
              >
                {t.close}
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

export function OfflineIndicator({t}: {t: TranslationDict}) {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 lg:bottom-4 start-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white shadow-lg">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>{t.offlineBanner}</span>
    </div>
  );
}
