import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Pencil, Tag as TagIcon, Trash2, X } from 'lucide-react';
import type { TagSummary, TagTotal } from '../../../backend/src/transactions/tags.types';
import { API } from '../config';
import { useAmountVisibility } from '../AmountVisibilityContext';
import { usePreferences } from '../PreferencesContext';
import ConfirmDialog from './ConfirmDialog';

interface Props {
  summary: TagSummary;
  /** The totals are still those of the filters before. */
  loading: boolean;
  /** Selected tag id, 'none' for payments without a tag, or '' for all. */
  selected: string;
  onSelect: (tag: string) => void;
  /** A tag was renamed or deleted. */
  onChanged: () => void;
  apiFetch: (url: string, opts?: RequestInit) => Promise<Response>;
}

const COLUMN = 'num w-[84px] sm:w-24 flex-shrink-0 text-right';
// No room beside the name on a phone: the net of the picked tag is shown under the list instead.
const NET_COLUMN = COLUMN.replace('num', 'num hidden sm:block');
const ICON_BUTTON = 'w-11 h-11 grid place-items-center rounded-lg text-muted hover:text-white';

/** Money in and out per tag. Picking a tag filters the list below. */
export default function TransactionTags({ summary, loading, selected, onSelect, onChanged, apiFetch }: Props) {
  const { t } = useTranslation();
  const { formatCurrencyRounded } = usePreferences();
  const { hideAmounts } = useAmountVisibility();
  const [draft, setDraft] = useState<{ id: number; name: string } | null>(null);
  const [deleting, setDeleting] = useState<TagTotal | null>(null);
  const [error, setError] = useState('');

  const amount = (n: number, sign = '') => {
    const text = n === 0 ? '–' : `${sign}${formatCurrencyRounded(Math.abs(n))}`;
    return hideAmounts ? <span className="amount-masked">{text}</span> : text;
  };
  const net = (entry: TagTotal) => amount(entry.net, entry.net < 0 ? '−' : '+');
  const current = summary.tags.find(tag => String(tag.id) === selected);
  const renaming = current && draft?.id === current.id ? draft : null;

  const change = async (id: number, init: RequestInit) => {
    setError('');
    const res = await apiFetch(`${API}/tags/${id}`, init).catch(() => null);
    if (!res?.ok) setError(t(res?.status === 409 ? 'tag_name_used' : 'tag_save_error'));
    else onChanged();
    return !!res?.ok;
  };
  const rename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renaming?.name.trim()) return;
    if (await change(renaming.id, { method: 'PATCH', body: JSON.stringify({ name: renaming.name }) })) setDraft(null);
  };
  const remove = async () => {
    const id = deleting!.id!;
    setDeleting(null);
    if (await change(id, { method: 'DELETE' })) onSelect('');
  };

  const row = (entry: TagTotal) => {
    const key = entry.id === null ? 'none' : String(entry.id);
    const on = selected === key;
    const name = entry.name ?? t('tag_none');
    return (
      <button
        key={key}
        type="button"
        aria-pressed={on}
        onClick={() => onSelect(on ? '' : key)}
        className={`flex items-center gap-1 sm:gap-2.5 w-full h-11 px-1.5 rounded-lg text-xs sm:text-sm text-left whitespace-nowrap transition-colors ${
          on ? 'bg-accent-500/15' : 'hover:bg-white/5'
        }`}
      >
        <TagIcon size={16} aria-hidden className={`flex-shrink-0 ${entry.id === null ? 'text-muted' : 'text-accent-400'}`} />
        <span className={`flex-1 min-w-0 truncate text-sm ${entry.id === null ? 'text-muted' : ''}`} title={name}>
          {name}
          <span className="hidden md:inline text-xs text-muted ml-1.5">{entry.count}</span>
        </span>
        <span className={`${COLUMN} text-green-400`}>{amount(entry.income, '+')}</span>
        <span className={`${COLUMN} text-muted`}>{amount(entry.expenses, '−')}</span>
        <span className={`${NET_COLUMN} font-semibold`}>{net(entry)}</span>
      </button>
    );
  };

  return (
    <section aria-label={t('tag_overview_title')} aria-busy={loading}
      className={`card p-3 md:p-4 mb-3 transition-opacity ${loading ? 'opacity-40 pointer-events-none' : ''}`}>
      {summary.tags.length === 0 ? (
        <p className="text-sm text-muted text-center py-4">{t('tag_empty')}</p>
      ) : (
        <>
          <div className="flex items-center gap-1 sm:gap-2.5 px-1.5 pb-1 text-xs text-muted">
            <span className="flex-1" />
            <span className={COLUMN}>{t('tag_in')}</span>
            <span className={COLUMN}>{t('tag_out')}</span>
            <span className={NET_COLUMN}>{t('tag_net')}</span>
          </div>
          {summary.tags.map(row)}
          {(summary.untagged.count > 0 || selected === 'none') && row(summary.untagged)}
        </>
      )}

      {current && (
        <div className="flex items-center gap-1 pt-2 mt-1 border-t border-border">
          {renaming ? (
            <form onSubmit={rename} className="flex items-center gap-1 flex-1 min-w-0">
              <input
                autoFocus
                value={renaming.name}
                maxLength={40}
                aria-label={t('tag_rename')}
                onChange={e => setDraft({ ...renaming, name: e.target.value })}
                className="flex-1 min-w-0 h-11 bg-background border border-border rounded-lg px-3 text-sm text-white focus:outline-none focus:border-accent-500"
              />
              <button type="submit" disabled={!renaming.name.trim()} title={t('save')} aria-label={t('save')} className={`${ICON_BUTTON} disabled:opacity-40`}><Check size={16} /></button>
              <button type="button" title={t('cancel')} aria-label={t('cancel')} onClick={() => { setDraft(null); setError(''); }} className={ICON_BUTTON}><X size={16} /></button>
            </form>
          ) : (
            <>
              <span className="flex-1 min-w-0 truncate px-1.5 text-sm text-accent-400">{current.name}</span>
              <span className="sm:hidden text-xs text-muted whitespace-nowrap">{t('tag_net')} <span className="num font-semibold text-white">{net(current)}</span></span>
              <button type="button" title={t('tag_rename')} aria-label={t('tag_rename')} onClick={() => setDraft({ id: current.id!, name: current.name! })} className={ICON_BUTTON}><Pencil size={16} /></button>
              <button type="button" title={t('tag_delete')} aria-label={t('tag_delete')} onClick={() => setDeleting(current)} className={ICON_BUTTON}><Trash2 size={16} /></button>
            </>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-xs text-red-400 px-1.5 pt-1">{error}</p>}
      <ConfirmDialog
        open={!!deleting}
        variant="danger"
        title={t('tag_delete')}
        message={t('tag_delete_confirm', { name: deleting?.name })}
        confirmLabel={t('tag_delete')}
        onConfirm={remove}
        onCancel={() => setDeleting(null)}
      />
    </section>
  );
}
