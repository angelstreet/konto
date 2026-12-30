import { useState } from 'react';
import { CalendarDays, ChartNoAxesCombined, ChevronLeft, ChevronRight, HeartPulse, IdCard, Umbrella, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ageOn, yearlyPayments, type SwissCertificate } from '../../lib/pension';
import { Card, Grid, Line, Notes, Private, Section, useFormats, type GridRow } from './parts';

export type Interest = 'with' | 'without';

/** Yearly pension and capital for the chosen interest. */
function benefit(cert: SwissCertificate, interest: Interest) {
  if (interest === 'with') return cert.withInterest && { pension: cert.withInterest.pension, capital: cert.withInterest.capital.total };
  return cert.withoutInterest && { pension: cert.withoutInterest.pension.total, capital: cert.withoutInterest.capital.total };
}

/** The interest to show: the wanted one, or the only one the document gives. */
export function availableInterest(cert: SwissCertificate, wanted: Interest): Interest {
  if (benefit(cert, wanted)) return wanted;
  return wanted === 'with' ? 'without' : 'with';
}

function Figure({ label, value, accent }: { label: string; value: React.ReactNode; accent?: boolean }) {
  return (
    <div className="flex-1 min-w-0 text-center">
      <p className="text-[13px] text-muted mb-1">{label}</p>
      <strong className={`text-lg sm:text-xl font-semibold tabular-nums whitespace-nowrap ${accent ? 'text-accent-400' : ''}`}>{value}</strong>
    </div>
  );
}

export function SwissSummary({ cert, interest, onInterest }: { cert: SwissCertificate; interest: Interest; onInterest: (i: Interest) => void }) {
  const { t } = useTranslation();
  const f = useFormats();
  const amounts = benefit(cert, interest);
  const paid = cert.contributions;
  const both = (key: 'savings' | 'risk' | 'statutory') => paid!.employer[key] + paid!.employee[key];
  const age = cert.bornOn ? ageOn(cert.bornOn, cert.retirementOn) : null;
  const facts: [string, React.ReactNode][] = [
    [t('retirement_salary'), cert.salary !== null && f.chf(cert.salary)],
    [t('retirement_insured_salary'), cert.insuredSalary !== null && f.chf(cert.insuredSalary)],
    [t('retirement_insured_since'), cert.insuredSince && f.date(cert.insuredSince)],
    [t('retirement_conversion_rate'), cert.conversionRate !== null && f.percent(cert.conversionRate)],
  ];
  const known = facts.filter(([, value]) => value);
  return (
    <>
      <div className="grid md:grid-cols-2 gap-3">
        {amounts && (
          <Card icon={CalendarDays} title={age ? t('retirement_at_age', { age }) : t('nav_retirement')} aside={f.month(cert.retirementOn)}>
            <div className="flex items-center gap-2 py-3" aria-live="polite">
              <Figure accent label={t('retirement_monthly_pension')} value={f.chf(amounts.pension / 12)} />
              <span className="text-[13px] text-muted">{t('retirement_or')}</span>
              <Figure accent label={t('retirement_one_time_capital')} value={f.chf(amounts.capital)} />
            </div>
            <div className="border-t border-border pt-2">
              <Line label={t('retirement_yearly_pension')} value={f.chf(amounts.pension)} />
              {cert.withInterest && cert.withoutInterest && (
                <div className="flex items-center justify-between gap-4 text-sm">
                  <span className="text-muted">{t('retirement_projected_interest')}</span>
                  <div role="group" aria-label={t('retirement_projected_interest')} className="flex rounded-lg border border-border overflow-hidden">
                    {(['without', 'with'] as const).map(option => (
                      <button key={option} type="button" aria-pressed={interest === option} onClick={() => onInterest(option)}
                        className={`min-w-[56px] min-h-[44px] tabular-nums transition-colors ${interest === option ? 'bg-accent-500/15 text-accent-400 font-semibold' : 'text-muted hover:bg-surface-hover'}`}>
                        {f.percent(option === 'with' ? cert.withInterest!.rate : 0)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </Card>
        )}
        {paid && (
          <Card icon={Wallet} title={t('retirement_monthly_contributions')}>
            <div className="flex items-center gap-2 py-3">
              <Figure label={t('retirement_you')} value={f.chf(paid.employee.monthly)} />
              <span className="self-stretch border-l border-border" />
              <Figure label={t('retirement_employer')} value={f.chf(paid.employer.monthly)} />
            </div>
            <div className="border-t border-border pt-2">
              <Line label={t('retirement_savings_both')} value={f.chf(both('savings'))} />
              <Line label={t('retirement_charges_both')} value={f.chf(both('risk') + both('statutory'))} />
            </div>
          </Card>
        )}
      </div>
      {known.length > 0 && (
        <dl className="bg-surface rounded-xl border border-border p-4 grid grid-cols-2 md:grid-cols-4 gap-3">
          {known.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[13px] text-muted">{label}</dt>
              <dd className="text-sm font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

const PAGE = 5;
const LAST_STEP = 7;

function Payments({ cert, interest }: { cert: SwissCertificate; interest: Interest }) {
  const { t } = useTranslation();
  const f = useFormats();
  const [step, setStep] = useState(0);
  const amounts = benefit(cert, interest);
  if (!amounts) return null;
  const rate = interest === 'with' ? cert.withInterest!.rate : 0;
  const turn = 'w-11 h-11 grid place-items-center text-muted hover:text-white disabled:opacity-30';
  return (
    <Section id="payments" icon={ChartNoAxesCombined} title={t('retirement_payments')} value={t('retirement_from_year', { year: cert.retirementOn.slice(0, 4) })}>
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">{t('retirement_gross_pension')} · CHF · {f.percent(rate)}</h4>
        <div className="flex">
          <button type="button" className={turn} disabled={step === 0} aria-label={t('retirement_previous_years')} onClick={() => setStep(step - 1)}><ChevronLeft size={18} /></button>
          <button type="button" className={turn} disabled={step === LAST_STEP} aria-label={t('retirement_next_years')} onClick={() => setStep(step + 1)}><ChevronRight size={18} /></button>
        </div>
      </div>
      <Grid label={t('retirement_payments')} head={[t('retirement_year'), t('retirement_pension'), t('retirement_cumulative')]}
        rows={yearlyPayments(amounts.pension, cert.retirementOn, step * PAGE, PAGE).map(r => ({ cells: [r.year, f.number(r.paid), f.number(r.total)] }))} />
      <Notes items={[t('retirement_payments_note')]} />
    </Section>
  );
}

function Out({ to }: { to: string }) {
  return <a href={`https://www.${to}`} target="_blank" rel="noreferrer" className="text-accent-400 underline underline-offset-2">{to}</a>;
}

/** Everything else the certificate says, one section per part of the document. */
export function SwissDetails({ cert, interest }: { cert: SwissCertificate; interest: Interest }) {
  const { t } = useTranslation();
  const f = useFormats();
  const star = (node: React.ReactNode) => <>{node}{'\u00a0*'}</>;
  const perYear = (n: number | null) => (n === null ? undefined : <>{f.chf(n)} {t('retirement_per_year')}</>);
  const date = (iso: string | null) => (iso ? f.date(iso) : null);
  const secret = (value: string | null) => (value ? <Private>{value}</Private> : null);
  const months = (n: number) => t('retirement_months', { count: n });

  const { withInterest: two, withoutInterest: zero, contributions: paid, disability, death, contacts } = cert;
  const benefits: GridRow[] = [];
  if (two) {
    benefits.push(
      { group: t('retirement_with_interest', { rate: f.percent(two.rate) }) },
      { cells: [t('retirement_yearly_pension'), '', '', cert.raisedToMinimum ? star(f.number(two.pension)) : f.number(two.pension)] },
      { cells: [t('retirement_or_capital'), f.number(two.capital.mandatory), f.number(two.capital.extra), f.number(two.capital.total)] },
    );
  }
  if (zero) {
    benefits.push(
      { group: t('retirement_without_interest') },
      { cells: [t('retirement_yearly_pension'), f.number(zero.pension.mandatory), f.number(zero.pension.extra), f.number(zero.pension.total)] },
      { cells: [t('retirement_or_capital'), f.number(zero.capital.mandatory), f.number(zero.capital.extra), f.number(zero.capital.total)] },
    );
  }
  const paidRow = (label: string, key: 'savings' | 'risk' | 'statutory' | 'yearly' | 'monthly', strong = false): GridRow => ({
    strong, cells: [label, f.number(paid!.employer[key]), f.number(paid!.employee[key]), f.number(paid!.employer[key] + paid!.employee[key])],
  });
  const afterMonths = (label: string) => (disability.waitMonths === null ? label : `${label}, ${t('retirement_after_months', { months: months(disability.waitMonths) })}`);
  const hasDisability = disability.pension !== null || disability.child !== null;
  const hasDeath = Object.values(death).some(v => v !== null);

  return (
    <>
      {benefits.length > 0 && (
        <Section id="benefits" icon={CalendarDays} title={t('nav_retirement')} value={perYear(benefit(cert, interest)?.pension ?? null)}>
          <Grid label={t('nav_retirement')} head={['', t('retirement_mandatory'), t('retirement_extra'), t('retirement_total')]} rows={benefits} />
          {cert.conversionRate !== null && <Line label={t('retirement_conversion_rate_both')} value={f.percent(cert.conversionRate)} />}
          <Notes items={[two && cert.raisedToMinimum && `* ${t('retirement_raised')}`, <Out to="AXA.ch/vorsorgeportal" />]} />
        </Section>
      )}
      <Payments cert={cert} interest={interest} />
      {paid && (
        <Section id="contributions" icon={Wallet} title={t('retirement_contributions')} value={perYear(paid.employer.yearly + paid.employee.yearly)}>
          <Grid label={t('retirement_contributions')} head={['', t('retirement_employer'), t('retirement_you'), t('retirement_total')]} rows={[
            paidRow(t('retirement_savings'), 'savings'), paidRow(t('retirement_risk'), 'risk'), paidRow(t('retirement_statutory'), 'statutory'),
            paidRow(t('retirement_yearly'), 'yearly', true), paidRow(t('retirement_monthly'), 'monthly', true),
          ]} />
        </Section>
      )}
      {hasDisability && (
        <Section id="disability" icon={HeartPulse} title={t('retirement_disability')} value={perYear(disability.pension)}>
          <Line label={afterMonths(t('retirement_yearly_pension'))} value={disability.pension === null ? null : star(f.chf(disability.pension))} />
          <Line label={afterMonths(t('retirement_child_pension'))} value={disability.child === null ? null : star(f.chf(disability.child))} />
          <Line label={t('retirement_waiver')} value={disability.waiverMonths === null ? null : t('retirement_after_months', { months: months(disability.waiverMonths) })} />
          <Notes items={[`* ${t('retirement_accident')}`, t('retirement_limits')]} />
        </Section>
      )}
      {hasDeath && (
        <Section id="death" icon={Umbrella} title={t('retirement_death')} value={perYear(death.partner)}>
          <Line label={t('retirement_partner')} value={death.partner === null ? null : star(f.chf(death.partner))} />
          <Line label={t('retirement_orphan')} value={death.orphan === null ? null : star(f.chf(death.orphan))} />
          <Line label={`${t('retirement_lump_with')}\u00a0**`} value={death.lumpWithPartner === null ? null : death.lumpWithPartner ? f.chf(death.lumpWithPartner) : '–'} />
          <Line label={`${t('retirement_lump_without')}\u00a0**`} value={death.lumpWithoutPartner === null ? null : f.chf(death.lumpWithoutPartner)} />
          <Notes items={[
            `* ${t('retirement_accident')} ${t('retirement_limits')}`, `** ${t('retirement_lump_note')}`, t('retirement_death_date'),
            <>{t('retirement_beneficiaries')} <Out to="AXA.ch/beguenstigungsordnung-anpassen" /></>,
          ]} />
        </Section>
      )}
      <Section id="contract" icon={IdCard} title={t('retirement_contract')} value={secret(cert.contract)}>
        <div className="grid md:grid-cols-2 md:gap-x-10">
          <div>
            <Line label={t('retirement_name')} value={secret(cert.name)} />
            <Line label={t('retirement_born')} value={secret(date(cert.bornOn))} />
            <Line label={t('retirement_sex')} value={cert.sex && secret(t(`retirement_${cert.sex}`))} />
            <Line label={t('retirement_marital')} value={cert.maritalStatus && secret(t(`retirement_marital_${cert.maritalStatus}`, cert.maritalStatus))} />
            <Line label={t('retirement_insurance_number')} value={secret(cert.insuranceNumber)} />
            <Line label={t('retirement_insured_since')} value={date(cert.insuredSince)} />
            <Line label={t('retirement_date')} value={date(cert.retirementOn)} />
          </div>
          <div>
            <Line label={t('retirement_employer')} value={secret(cert.employer)} />
            <Line label={t('retirement_employer_address')} value={secret(cert.employerAddress)} />
            <Line label={t('retirement_foundation')} value={cert.foundation} />
            <Line label={t('retirement_contract')} value={secret(cert.contract)} />
            <Line label={t('retirement_plan')} value={[cert.planName, cert.planCode].filter(Boolean).join(' · ') || null} />
            <Line label={t('retirement_valid_from')} value={date(cert.effectiveOn)} />
            <Line label={t('retirement_issued')} value={date(cert.issuedOn)} />
          </div>
        </div>
        {Object.values(contacts).some(Boolean) && <h4 className="text-sm font-semibold mt-3">{t('retirement_contacts')}</h4>}
        <Line label={t('retirement_phone')} value={contacts.phone} />
        <Line label="E-mail" value={contacts.email && <a className="text-accent-400 underline underline-offset-2" href={`mailto:${contacts.email}`}>{contacts.email}</a>} />
        <Line label={t('retirement_agency')} value={[contacts.agency, contacts.agencyPhone].filter(Boolean).join(' · ') || null} />
        <Line label="AXA" value={contacts.insurerAddress} />
        <Notes items={[t('retirement_replaces')]} />
      </Section>
    </>
  );
}
