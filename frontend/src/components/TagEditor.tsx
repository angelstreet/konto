import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Pencil, Plus, Tag as TagIcon, X } from 'lucide-react';
import type { Tag, TagScope } from '../../../backend/src/transactions/tags.types';
import { tagMatchKey } from '../../../backend/src/transactions/tags';
import { API } from '../config';

interface Props {
  transactionId: number;
  label: string | null;
  tags: Tag[];
  /** Every tag of the user, to pick from. */
  allTags: Tag[];
  onSaved: (tags: Tag[]) => void;
  apiFetch: (url: string, opts?: RequestInit) => Promise<Response>;
}

const SCOPES: TagScope[] = ['one', 'similar', 'same_amount'];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const FIELD = 'bg-background border border-border rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent-500';

/** Tags of one transaction, with the choice to give them to similar ones. */
export default function TagEditor({ transactionId, label, tags, allTags, onSaved, apiFetch }: Props) {
  const { t } = useTranslation();
  // Names picked while editing; null when not editing.
  const [picked, setPicked] = useState<string[] | null>(null);
  const [typed, setTyped] = useState('');
  const [scope, setScope] = useState<TagScope>('one');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const start = () => {
    setPicked(tags.map(tag => tag.name));
    setTyped('');
    setScope('one');
    setFailed(false);
  };

  if (!picked) {
    return (
      <div className="flex flex-wrap items-center gap-2 mt-0.5">
        {tags.map(tag => (
          <span key={tag.id} className="inline-flex items-center gap-1 max-w-[200px] px-1.5 py-0.5 rounded bg-accent-500/15 text-accent-400">
            <TagIcon size={12} className="flex-shrink-0" aria-hidden /><span className="truncate">{tag.name}</span>
          </span>
        ))}
        <button
          type="button"
          onClick={start}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-border text-muted hover:text-accent-400 hover:border-accent-500/50"
        >
          {tags.length ? <Pencil size={10} /> : <Plus size={10} />}
          {tags.length ? t('change_category') : t('tag_add')}
        </button>
      </div>
    );
  }

  const withTyped = () => {
    const name = typed.replace(/\s+/g, ' ').trim();
    if (!name || picked.some(other => same(other, name))) return picked;
    return [...picked, allTags.find(tag => same(tag.name, name))?.name ?? name];
  };
  const add = () => { setPicked(withTyped()); setTyped(''); };
  const toggle = (name: string) =>
    setPicked(picked.includes(name) ? picked.filter(other => other !== name) : [...picked, name]);
  const save = async () => {
    setSaving(true);
    setFailed(false);
    try {
      const res = await apiFetch(`${API}/transactions/${transactionId}/tags`, {
        method: 'PATCH',
        body: JSON.stringify({ tags: withTyped(), scope }),
      });
      if (!res.ok) throw new Error(`API ${res.status}`);
      onSaved((await res.json()).tags);
      setPicked(null);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  const choices = [...allTags.map(tag => tag.name), ...picked.filter(name => !allTags.some(tag => tag.name === name))];

  return (
    <div className="mt-1 space-y-2 max-w-md">
      {choices.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {choices.map(name => {
            const on = picked.includes(name);
            return (
              <button
                key={name}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(name)}
                className={`inline-flex items-center gap-1 max-w-full min-h-[36px] px-2.5 rounded-full border transition-colors ${
                  on ? 'border-accent-500/50 bg-accent-500/15 text-accent-400' : 'border-border text-muted hover:text-white'
                }`}
              >
                {on ? <Check size={12} className="flex-shrink-0" aria-hidden /> : <TagIcon size={12} className="flex-shrink-0" aria-hidden />}
                <span className="truncate">{name}</span>
              </button>
            );
          })}
        </div>
      )}
      <form onSubmit={e => { e.preventDefault(); add(); }} className="flex gap-2">
        <input
          value={typed}
          maxLength={40}
          onChange={e => setTyped(e.target.value)}
          placeholder={t('tag_new')}
          aria-label={t('tag_new')}
          className={`flex-1 min-w-0 ${FIELD}`}
        />
        <button type="submit" disabled={!typed.trim()} title={t('tag_add')} aria-label={t('tag_add')}
          className="w-9 grid place-items-center rounded-lg border border-border text-muted hover:text-white disabled:opacity-40">
          <Plus size={14} />
        </button>
      </form>
      {/* A cheque or an empty label does not say who is paid, so nothing is similar */}
      {tagMatchKey(label) && <label className="block">
        <span className="text-muted">{t('tag_apply_to')}</span>
        <select value={scope} onChange={e => setScope(e.target.value as TagScope)} className={`w-full mt-1 ${FIELD}`}>
          {SCOPES.map(id => <option key={id} value={id}>{t(`tag_scope_${id}`)}</option>)}
        </select>
      </label>}
      {failed && <p role="alert" className="text-red-400">{t('tag_save_error')}</p>}
      <div className="flex items-center gap-2">
        <button type="button" onClick={save} disabled={saving}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-accent-500 text-black text-xs font-medium disabled:opacity-40">
          <Check size={12} />{t('recurring_save')}
        </button>
        <button type="button" onClick={() => setPicked(null)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border text-xs text-muted hover:text-white">
          <X size={12} />{t('recurring_cancel')}
        </button>
      </div>
    </div>
  );
}
