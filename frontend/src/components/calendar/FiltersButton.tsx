import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { CATEGORIES, CATEGORY_COLORS, NO_FILTERS } from '../../calendar/constants';
import { useCalendarText } from '../../calendar/useCalendarText';
import type { CalendarEntity, CalendarFilters } from '../../calendar/types';
import Sheet from './Sheet';

interface Props {
  entities: CalendarEntity[];
  filters: CalendarFilters;
  onChange: (filters: CalendarFilters) => void;
}

const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter(x => x !== id) : [...list, id]);

export default function FiltersButton({ entities, filters, onChange }: Props) {
  const { t, entity } = useCalendarText();
  const [open, setOpen] = useState(false);
  const active = filters.entities.length + filters.categories.length;
  const row = (key: string, label: string, checked: boolean, onToggle: () => void, color?: string) => (
    <label key={key} className="flex items-center gap-3 py-1.5 text-sm cursor-pointer">
      <input type="checkbox" checked={checked} onChange={onToggle} className="accent-accent-500 w-4 h-4" />
      {color && <span className="w-2 h-2 rounded-full" style={{ background: color }} />}
      {label}
    </label>
  );

  return (
    <>
      <button onClick={() => setOpen(true)} className="pill">
        <SlidersHorizontal size={16} />
        <span className="max-sm:sr-only">{t('calendar_filters')}</span>
        {active > 0 && <span className="min-w-[18px] h-[18px] rounded-full bg-accent-500 text-black text-[11px] grid place-items-center">{active}</span>}
      </button>
      {open && (
        <Sheet title={t('calendar_filters')} onClose={() => setOpen(false)}>
          <p className="text-xs text-muted uppercase mb-1">{t('calendar_entities')}</p>
          {entities.map(e => row(e.id, entity(e), !filters.entities.includes(e.id),
            () => onChange({ ...filters, entities: toggle(filters.entities, e.id) })))}
          <p className="text-xs text-muted uppercase mt-4 mb-1">{t('calendar_categories')}</p>
          <div className="grid grid-cols-2 gap-x-3">
            {CATEGORIES.map(c => row(c, t(`calendar_cat_${c}`), !filters.categories.includes(c),
              () => onChange({ ...filters, categories: toggle(filters.categories, c) }), CATEGORY_COLORS[c]))}
          </div>
          {active > 0 && <button onClick={() => onChange(NO_FILTERS)} className="pill mt-4">{t('calendar_show_all')}</button>}
        </Sheet>
      )}
    </>
  );
}
