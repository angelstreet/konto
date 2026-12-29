/** Tax and company deadlines generated from the built-in templates and the user's edits. */
import { DEADLINE_TEMPLATES, PROPERTY_TAX_COST_RE, WINDOWS, type TemplateDefinition } from '../constants.js';
import { dayInMonth, monthsBetween } from '../dates.js';
import { entityOf, type CalendarContext } from '../context.js';
import { eventStatus } from '../status.js';
import { isHolding, isSci } from '../entities.js';
import type { CalendarEvent, CalendarInput, DeadlineTemplate } from '../types.js';

export interface ActiveTemplate extends DeadlineTemplate {
  definition: TemplateDefinition;
}

/** One template per deadline and entity it can apply to, with the user's edits on top. */
export function resolveTemplates(
  input: Pick<CalendarInput, 'companies' | 'assets' | 'costs' | 'templates'>,
): ActiveTemplate[] {
  const entities = [null, ...input.companies.filter(c => !c.ceased_at)];
  return entities.flatMap(company => {
    const companyId = company?.id ?? 0;
    const owned = input.assets.filter(a => a.type === 'real_estate' && (a.company_id ?? 0) === companyId);
    return DEADLINE_TEMPLATES
      .filter(d => d.scope === (company ? 'company' : 'personal') && (!d.needsProperty || owned.length > 0))
      .map(definition => {
        const stored = input.templates.find(t => t.key === definition.key && t.company_id === companyId);
        const yearlyTax = definition.key === 'taxe_fonciere'
          ? input.costs.filter(c => c.frequency === 'yearly' && PROPERTY_TAX_COST_RE.test(c.label) && owned.some(a => a.id === c.asset_id))
            .reduce((sum, c) => sum + c.amount, 0)
          : 0;
        const off = definition.offForSci && company && isSci(company) && !isHolding(company);
        return {
          definition, key: definition.key, company_id: companyId,
          label: stored?.label ?? '', months: stored?.months ?? definition.months, day: stored?.day ?? definition.day,
          amount: stored ? stored.amount : yearlyTax || null,
          enabled: stored ? stored.enabled : !off,
        };
      });
  });
}

export function deadlineEvents(ctx: CalendarContext, templates: ActiveTemplate[], from: string, to: string): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const template of templates) {
    if (!template.enabled) continue;
    const entity = entityOf(template.company_id);
    for (const month of monthsBetween(from, to)) {
      if (!template.months.includes(Number(month.slice(5)))) continue;
      const due = dayInMonth(Number(month.slice(0, 4)), Number(month.slice(5)), template.day);
      const key = `tax:${template.key}:${template.company_id}:${month}`;
      const mark = ctx.marks.get(key);
      const date = mark?.date ?? due;
      const tx = ctx.claim({
        date, window: WINDOWS.deadline,
        match: t => t.amount < 0 && ctx.entityOfTx(t) === entity && template.definition.pattern.test(t.label),
      });
      const planned = mark?.amount ?? template.amount;
      const amount = tx ? tx.amount : planned == null ? null : -Math.abs(planned);
      const done = mark?.done === true;
      events.push({
        key, date, title: template.label, templateKey: template.key, amount, category: 'tax', entity, done,
        detail: null, link: '/fiscal',
        status: eventStatus({
          date, today: ctx.input.today, amount, settled: !!tx || done,
          estimated: mark?.amount == null, graceDays: 0,
        }),
      });
    }
  }
  return events;
}

