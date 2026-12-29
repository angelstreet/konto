import { useEffect, useState } from 'react';
import { useCalendarText } from '../../calendar/useCalendarText';
import type { CalendarActions } from '../../calendar/actions';
import type { CalendarEntity, DeadlineTemplate } from '../../calendar/types';
import TemplateRow from './TemplateRow';

/** The deadlines generated each year, one line per deadline, opened one at a time. */
export default function TemplatesEditor({ actions, onSaved }: { actions: CalendarActions; onSaved: () => void }) {
  const { t, entity } = useCalendarText();
  const [data, setData] = useState<{ templates: DeadlineTemplate[]; entities: CalendarEntity[] } | null>(null);
  const [open, setOpen] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => { actions.templates().then(setData, () => setFailed(true)); }, [actions]);

  const save = (template: DeadlineTemplate) => actions.saveTemplate(template).then(() => {
    setData(d => d && {
      ...d, templates: d.templates.map(x => (x.key === template.key && x.company_id === template.company_id ? template : x)),
    });
    setOpen('');
    onSaved();
  });

  if (failed) return <p className="text-sm text-[#fca5a5]">{t('calendar_load_failed')}</p>;
  if (!data) return <p className="text-sm text-muted">{t('loading')}</p>;
  return (
    <div>
      {data.entities.map(e => {
        const companyId = e.kind === 'personal' ? 0 : Number(e.id.slice(8));
        const list = data.templates.filter(x => x.company_id === companyId);
        if (!list.length) return null;
        return (
          <section key={e.id} className="mb-3">
            <h3 className="text-xs text-muted uppercase">{entity(e)}</h3>
            {list.map(template => {
              const id = `${template.company_id}:${template.key}`;
              return <TemplateRow key={id} template={template} open={open === id}
                onToggle={() => setOpen(open === id ? '' : id)} onSave={save} />;
            })}
          </section>
        );
      })}
    </div>
  );
}
