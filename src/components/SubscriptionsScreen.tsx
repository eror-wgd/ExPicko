import {Check, Pencil, Plus, RefreshCw, Trash2, X} from 'lucide-react';
import {useState} from 'react';
import type {SubscriptionItem} from '../types/vpn.ts';
import type {TranslationDict} from '../utils/i18n.ts';
import type {ThemePalette} from '../utils/themes.ts';

interface SubscriptionsScreenProps {
  t: TranslationDict;
  theme: ThemePalette;
  subscriptions: SubscriptionItem[];
  onAddNew: () => void;
  onRefreshSub: (sub: SubscriptionItem) => void;
  onRefreshAll: () => void;
  onUpdateSub: (id: string, name: string, url: string, autoUpdate: boolean) => void;
  onDeleteSub: (id: string) => void;
}

export function SubscriptionsScreen({
  t,
  theme,
  subscriptions,
  onAddNew,
  onRefreshSub,
  onRefreshAll,
  onUpdateSub,
  onDeleteSub,
}: SubscriptionsScreenProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editAuto, setEditAuto] = useState(true);

  const startEdit = (sub: SubscriptionItem) => {
    setEditingId(sub.id);
    setEditName(sub.name);
    setEditUrl(sub.url);
    setEditAuto(sub.autoUpdate);
  };

  return (
    <div className="p-4 sm:p-5 space-y-4 pb-24">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
          {t.navSubs}
        </h2>
        <div className="flex items-center gap-2">
          {subscriptions.length > 0 && (
            <button
              type="button"
              onClick={onRefreshAll}
              className="min-h-[40px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t.subRefreshAll}
            </button>
          )}
          <button
            type="button"
            onClick={onAddNew}
            className="min-h-[40px] px-3.5 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
            style={{backgroundColor: theme.accent}}
          >
            <Plus className="w-4 h-4" />
            {t.addSubscription}
          </button>
        </div>
      </div>

      {subscriptions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-black/15 dark:border-white/15 py-12 px-6 text-center space-y-2">
          <p className="font-display font-semibold text-sm text-slate-800 dark:text-slate-100">
            {t.subNoSubs}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t.addSubscriptionDesc}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {subscriptions.map((sub) => {
            const isEditing = editingId === sub.id;
            return (
              <div
                key={sub.id}
                className="rounded-2xl border border-black/8 dark:border-white/10 bg-white dark:bg-white/5 p-4 space-y-3"
              >
                {isEditing ? (
                  <div className="space-y-3">
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder={t.subNameLabel}
                      className="w-full min-h-[40px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent text-sm text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="url"
                      dir="ltr"
                      value={editUrl}
                      onChange={(e) => setEditUrl(e.target.value)}
                      placeholder={t.subUrlLabel}
                      className="w-full min-h-[40px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-transparent font-mono-num text-xs text-slate-900 dark:text-slate-100"
                    />
                    <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
                      <span>{t.subAutoUpdate}</span>
                      <input
                        type="checkbox"
                        checked={editAuto}
                        onChange={(e) => setEditAuto(e.target.checked)}
                        className="w-4 h-4 accent-current"
                      />
                    </label>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="min-h-[38px] px-3 rounded-xl text-xs font-medium text-slate-500 flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        {t.cancel}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateSub(sub.id, editName.trim() || sub.name, editUrl.trim() || sub.url, editAuto);
                          setEditingId(null);
                        }}
                        className="min-h-[38px] px-4 rounded-xl text-xs font-semibold text-white flex items-center gap-1 cursor-pointer"
                        style={{backgroundColor: theme.accent}}
                      >
                        <Check className="w-3.5 h-3.5" />
                        {t.save}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                        {sub.name}
                      </div>
                      <div
                        dir="ltr"
                        className="font-mono-num text-xs text-slate-500 dark:text-slate-400 truncate"
                      >
                        {sub.url}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-mono-num">{sub.configCount} configs</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {t.subUpdated}:{' '}
                          {sub.lastUpdated ? new Date(sub.lastUpdated).toLocaleTimeString() : '—'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onRefreshSub(sub)}
                        aria-label="Refresh"
                        className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-4 h-4 ${sub.status === 'updating' ? 'animate-spin' : ''}`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(sub)}
                        aria-label={t.edit}
                        className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSub(sub.id)}
                        aria-label={t.delete}
                        className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
