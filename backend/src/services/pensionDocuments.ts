// Reads the text of a retirement document: an AXA pension fund certificate (Swiss
// pillar 2, in German) or an Info Retraite career statement (France). Most copies are
// scans, so the text comes from character recognition and can hold a wrong digit.
// Whatever the document lets us cross-check (columns, totals, yearly against monthly)
// is checked, and a block that does not add up is left out rather than shown wrong.

export interface CapitalSplit { mandatory: number; extra: number; total: number }

export interface ContributionSide { savings: number; risk: number; statutory: number; yearly: number; monthly: number }

export interface SwissCertificate {
  country: 'CH';
  provider: 'AXA';
  /** The date the figures are valid from. */
  effectiveOn: string;
  issuedOn: string | null;
  contract: string | null;
  planName: string | null;
  planCode: string | null;
  foundation: string | null;
  employer: string | null;
  employerAddress: string | null;
  name: string | null;
  bornOn: string | null;
  sex: 'male' | 'female' | null;
  maritalStatus: string | null;
  insuranceNumber: string | null;
  insuredSince: string | null;
  retirementOn: string;
  salary: number | null;
  insuredSalary: number | null;
  /** Percent, for example 5.2 */
  conversionRate: number | null;
  withInterest: { rate: number; pension: number; capital: CapitalSplit } | null;
  withoutInterest: { pension: CapitalSplit; capital: CapitalSplit } | null;
  /** The pension with interest was raised to the legal minimum. */
  raisedToMinimum: boolean;
  contributions: { employer: ContributionSide; employee: ContributionSide } | null;
  disability: { pension: number | null; child: number | null; waitMonths: number | null; waiverMonths: number | null };
  /** `lumpWithPartner` is 0 when the document prints a dash: nothing is due. */
  death: { partner: number | null; orphan: number | null; lumpWithPartner: number | null; lumpWithoutPartner: number | null };
  contacts: { phone: string | null; email: string | null; agency: string | null; agencyPhone: string | null; insurerAddress: string | null };
  /** Blocks present in the document but left out because they could not be read safely. */
  unread: string[];
  /** Figures shown that nothing else in the document confirms. */
  unchecked: UncheckedFigure[];
}

export type UncheckedFigure = 'salary' | 'insured_salary' | 'disability' | 'death';

export interface CareerYear { year: number; quarters: number; points: Record<string, number> }

export interface FrenchStatement {
  country: 'FR';
  provider: 'Info Retraite';
  /** The date the rights are counted at. */
  effectiveOn: string;
  issuedOn: string | null;
  quartersRequired: number;
  quartersRecorded: number;
  /** Total points of each complementary scheme. */
  points: Record<string, number>;
  years: CareerYear[];
  unread: string[];
}

export type PensionDocument = SwissCertificate | FrenchStatement;
export type PensionReading = { document: PensionDocument } | { error: 'unknown_document' | 'incomplete' };

/** Lower case without accents. Same length as its input, so positions carry over. */
const plain = (s: string) => Array.from(s.normalize('NFC'), ch => ch.normalize('NFD')[0].toLowerCase()).join('');
const MAX_LINE = 500;
const near = (a: number, b: number, tolerance = 0.02) => Math.abs(a - b) <= tolerance + 1e-9;

function isoDate(day: string, month: string, year: string): string | null {
  const iso = `${year}-${month}-${day}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}
const swissDate = (text: string | undefined) => {
  const m = text?.match(/(\d{2})\.(\d{2})\.(\d{4})/);
  return m ? isoDate(m[1], m[2], m[3]) : null;
};
const frenchDate = (text: string | undefined) => {
  const m = text?.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? isoDate(m[1], m[2], m[3]) : null;
};

// Recognition may double or bend the apostrophe of 12'345.00, or read it as a quote.
const SWISS_AMOUNT = /(?<![^\s|])\d{1,3}(?:(?:['’‘`´′"“”„]{1,2} ?| )\d{3})*[.,]\d{2}(?!\d)/g;
/** Digits just before an amount that are not an amount themselves: its thousands, misread. */
const LOST_THOUSANDS = /\d ?[^\s\d]{0,2} ?$/;

/** Swiss amounts of a line, left to right. None at all when one of them is cut, as in 12*345.00. */
export function swissAmounts(line: string): number[] {
  const text = line.replace(/\d{2}\.\d{2}\.\d{4}/g, '|');
  const found = [...text.matchAll(SWISS_AMOUNT)];
  let end = 0;
  for (const m of found) {
    if (LOST_THOUSANDS.test(text.slice(end, m.index))) return [];
    end = m.index! + m[0].length;
  }
  // Every "345.00" on the line must belong to an amount that was read whole.
  if ((text.match(/\d[.,]\d{2}(?!\d)/g) ?? []).length !== found.length) return [];
  return found.map(m => Number(m[0].replace(/[^\d.,]/g, '').replace(',', '.')));
}

const lastAmount = (line: string): number | undefined => swissAmounts(line).slice(-1)[0];

function split(amounts: number[]): CapitalSplit | null {
  if (amounts.length !== 3) return null;
  const [mandatory, extra, total] = amounts;
  return near(mandatory + extra, total, 1) ? { mandatory, extra, total } : null;
}

function readSwiss(pages: string[]): PensionReading {
  const lines = pages.join('\n').normalize('NFC').split('\n').map(l => l.trimEnd()).filter(l => l.trim());
  const keys = lines.map(plain);
  const all = lines.join('\n');
  const find = (label: RegExp, from = 0, to = lines.length) => {
    for (let i = from; i < to; i++) if (label.test(keys[i])) return i;
    return -1;
  };
  const lineOf = (label: RegExp, from?: number, to?: number) => {
    const i = find(label, from, to);
    return i < 0 ? undefined : lines[i];
  };
  /** What follows a label on its line, up to the next column. */
  const after = (label: RegExp, value = /\S+(?: \S+)*/) => {
    const i = find(label);
    if (i < 0) return null;
    const m = keys[i].match(label)!;
    return lines[i].slice(m.index! + m[0].length).match(value)?.[0].trim() ?? null;
  };
  const unread: string[] = [];
  /** The amount after a label, 0 for a printed dash. `block` is reported when it cannot be read. */
  const amount = (label: RegExp, block: string) => {
    const i = find(label);
    if (i < 0) return null;
    const m = keys[i].match(label)!;
    const rest = lines[i].slice(m.index! + m[0].length);
    const value = lastAmount(rest) ?? (/\s[-–—]\s*\**\s*$/.test(rest) ? 0 : null);
    if (value === null && !unread.includes(block)) unread.push(block);
    return value;
  };

  const effectiveOn = swissDate(after(/gultig ab\s*/) ?? undefined);
  const retirementOn = swissDate(after(/erreichen pensionierung\s*/) ?? after(/altersrente bei pensionierung am\s*/) ?? undefined);
  if (!effectiveOn || !retirementOn || retirementOn <= effectiveOn) return { error: 'incomplete' };

  // Retirement. The block without interest repeats the same two labels.
  const flat = find(/werte ohne zins/);
  const benefits = find(/voraussichtliche leistungen im alter/);
  const end = find(/leistungen bei invaliditat/);
  const top = [Math.max(benefits, 0), flat < 0 ? (end < 0 ? lines.length : end) : flat] as const;
  const bottom = [flat < 0 ? lines.length : flat, end < 0 ? lines.length : end] as const;
  const rateLine = lineOf(/umwandlungssatz bei pensionierung/) ?? '';
  const conversionRate = Number(rateLine.match(/(\d{1,2}(?:[.,]\d{1,3})?)\s*%/)?.[1].replace(',', '.') ?? NaN);
  const rateOk = conversionRate >= 2 && conversionRate <= 10;
  if (!rateOk) unread.push('conversion');

  let withoutInterest: SwissCertificate['withoutInterest'] = null;
  if (flat >= 0) {
    const pension = split(swissAmounts(lineOf(/jahrliche altersrente/, ...bottom) ?? ''));
    const capital = split(swissAmounts(lineOf(/oder alterskapital/, ...bottom) ?? ''));
    if (pension && capital && pension.total < capital.total) withoutInterest = { pension, capital };
    else unread.push('without_interest');
  }

  let withInterest: SwissCertificate['withInterest'] = null;
  let raisedToMinimum = false;
  const interest = Number(lineOf(/mit \d+(?:[.,]\d+)?\s*% zins/)?.match(/(\d+(?:[.,]\d+)?)\s*%/)?.[1].replace(',', '.') ?? NaN);
  {
    const pensionLine = lineOf(/jahrliche altersrente/, ...top) ?? '';
    const pension = lastAmount(pensionLine);
    const capital = split(swissAmounts(lineOf(/oder alterskapital/, ...top) ?? ''));
    raisedToMinimum = /\*\s*$/.test(pensionLine) && find(/auf das minimum gemass bvg angehoben/) >= 0;
    // The pension is at least capital × rate, and the legal minimum lifts it by a limited amount.
    const base = capital && rateOk ? capital.total * conversionRate / 100 : null;
    const plausible = pension !== undefined && capital !== null
      && (base === null ? pension < capital.total / 10 : pension >= base - 1 && pension <= base * (raisedToMinimum ? 1.6 : 1.02) + 1)
      && (!withoutInterest || (capital.total >= withoutInterest.capital.total && pension >= withoutInterest.pension.total));
    if (plausible && interest >= 0 && interest <= 10) withInterest = { rate: interest, pension: pension!, capital: capital! };
    else unread.push('with_interest');
  }
  if (!withInterest && !withoutInterest) return { error: 'incomplete' };

  // Contributions: employer then employee, and both columns must add up.
  let contributions: SwissCertificate['contributions'] = null;
  {
    const rows = [/^\W*sparbeitrag/, /^\W*risikobeitrag/, /^\W*gesetzliche beitrage/, /^\W*gesamtbeitrag/, /^\W*monatsbeitrag/]
      .map(label => swissAmounts(lineOf(label) ?? ''));
    // Some plans charge nothing on a row, and print nothing for it.
    const side = (i: number): ContributionSide | null => {
      if (rows.some(r => r.length !== 2)) return null;
      const [savings, risk, statutory, yearly, monthly] = rows.map(r => r[i]);
      return near(savings + risk + statutory, yearly, 0.05) && near(yearly / 12, monthly, 0.06)
        ? { savings, risk, statutory, yearly, monthly } : null;
    };
    const employer = side(0), employee = side(1);
    if (employer && employee) contributions = { employer, employee };
    else unread.push('contributions');
  }

  const salary = amount(/jahreslohn/, 'salary');
  let insuredSalary = amount(/versicherter lohn/, 'insured_salary');
  if (insuredSalary !== null && salary !== null && insuredSalary > salary) { insuredSalary = null; unread.push('insured_salary'); }
  const disability = { pension: amount(/jahrliche invalidenrente/, 'disability'), child: amount(/jahrliche invaliden-? ?kinderrente/, 'disability') };
  const death = {
    partner: amount(/jahrliche partnerrente/, 'death'), orphan: amount(/jahrliche waisenrente/, 'death'),
    lumpWithPartner: amount(/todesfallkapital.*zusatzlich zur partnerrente/, 'death'),
    lumpWithoutPartner: amount(/todesfallkapital.*wenn keine partnerrente/, 'death'),
  };

  // These stand alone in the document. Some still confirm each other: savings are a round
  // share of the insured salary, and most plans pay a child 20% and a partner 60% of the
  // disability pension. What nothing confirms is reported, so the page can say so.
  const unchecked: UncheckedFigure[] = [];
  if (salary !== null) unchecked.push('salary');
  if (insuredSalary !== null) {
    const share = contributions ? (contributions.employer.savings + contributions.employee.savings) / insuredSalary * 100 : NaN;
    if (!(share >= 1 && share <= 40 && near(share * 2, Math.round(share * 2), 0.01))) unchecked.push('insured_salary');
  }
  const partOf = (part: number | null, share: number) => part !== null && !!disability.pension && near(part, disability.pension * share, 1.01);
  if ((disability.pension !== null || disability.child !== null) && !partOf(disability.child, 0.2)) unchecked.push('disability');
  if (death.lumpWithPartner || death.lumpWithoutPartner
    || (death.partner !== null && !partOf(death.partner, 0.6)) || (death.orphan !== null && !partOf(death.orphan, 0.2))) unchecked.push('death');
  const months = (label: RegExp) => {
    const i = find(label);
    return i < 0 ? null : Number(keys[i].match(/nach (\d{1,2}) monaten/)?.[1]) || null;
  };

  // The letterhead: foundation on the left, employer on the right.
  const head = lines.slice(Math.max(find(/gultig ab/), 0) + 1, Math.max(find(/ihre personalien/), 0)).slice(0, 6)
    .map(l => l.trim().split(/ {3,}/));
  const left = head.map(c => c[0]).filter(Boolean), right = head.map(c => c[1]).filter(Boolean);
  const plan = find(/pensionskassenausweis/);

  const sexKey = after(/geschlecht\s+/, /\S+/);
  const mail = all.match(/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,4}/)?.[0] ?? null;
  const agency = all.match(/Generalagentur\s+([^,\n]+(?:,\s*\d{4}\s[^,\n]+)?),\s*Tel\.?\s*(\+?[\d ]{8,}\d)/);
  const insurerStreet = find(/^\W*axa leben ag/);
  const insurer = insurerStreet < 0 ? [] : lines.slice(insurerStreet + 1, insurerStreet + 3).map(l => l.trim().split(/ {3,}/)[0]);

  return {
    document: {
      country: 'CH', provider: 'AXA', effectiveOn, issuedOn: swissDate(after(/erstellt am\s*/) ?? undefined),
      contract: after(/vertrag nr\.?\s*/, /[\dA-Z/.-]+/i),
      planName: plan > 0 && !/\d/.test(lines[plan - 1]) && lines[plan - 1].trim().length > 5 ? lines[plan - 1].trim() : null,
      planCode: lineOf(/gultig ab.*vertrag nr/)?.match(/ {3,}([A-Z0-9]{2,8})\s*$/)?.[1] ?? null,
      foundation: left.length ? left.join(', ') : null,
      employer: right[0] ?? null, employerAddress: right.length > 1 ? right.slice(1).join(', ') : null,
      name: after(/name ?\/ ?vorname\s*/, /\S+(?: \S+)*?(?=\s+Versicherungsbeginn|\s{2,}|$)/),
      bornOn: swissDate(after(/geburtsdatum\s*/) ?? undefined),
      sex: sexKey ? (/^mannlich/.test(plain(sexKey)) ? 'male' : /^weiblich/.test(plain(sexKey)) ? 'female' : null) : null,
      maritalStatus: after(/zivilstand\s+/, /\S+(?: \S+)*/),
      insuranceNumber: all.match(/\b756\.\d{4}\.\d{4}\.\d{2}\b/)?.[0] ?? null,
      insuredSince: swissDate(after(/versicherungsbeginn\s*/) ?? undefined),
      retirementOn,
      salary, insuredSalary,
      conversionRate: rateOk ? conversionRate : null,
      withInterest, withoutInterest, raisedToMinimum: raisedToMinimum && !!withInterest, contributions,
      disability: {
        ...disability,
        waitMonths: months(/jahrliche invalidenrente/), waiverMonths: months(/beitragsbefreiung/),
      },
      death,
      contacts: {
        phone: all.match(/Team BVG[^\n]*?Tel\.?\s*(\+?[\d ]{8,}\d)/)?.[1] ?? null, email: mail,
        agency: agency?.[1].trim() ?? null, agencyPhone: agency?.[2] ?? null,
        insurerAddress: insurer.length === 2 && /^\d{4} /.test(insurer[1]) ? insurer.join(', ') : null,
      },
      unread, unchecked,
    },
  };
}

const SCHEMES: [string, RegExp][] = [
  ['Agirc-Arrco', /agirc-? ?arrco/], ['Ircantec', /ircantec/], ['RCI', /\brci\b/],
];
const frenchNumber = (s: string) => Number(s.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'));
const FRENCH_NUMBER = /(?<![\d,.])\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?(?![\d,.])|(?<![\d,.])\d+(?:[.,]\d{1,2})?(?![\d,.])/g;

function readFrench(pages: string[]): PensionReading {
  const lines = pages.join('\n').normalize('NFC').split('\n').filter(l => l.trim());
  const keys = lines.map(plain), text = keys.join('\n');
  const effectiveOn = frenchDate(text.match(/informations au (\d{2}\/\d{2}\/\d{4})/)?.[1])
    ?? frenchDate(text.match(/au (\d{2}\/\d{2}\/\d{4}) vous en avez enregistre/)?.[1]);
  const quartersRequired = Number(text.match(/(\d{2,3}) trimestres sont requis/)?.[1]);
  const quartersRecorded = Number(text.match(/vous en avez enregistre (\d{1,3})/)?.[1]);
  if (!effectiveOn || !(quartersRequired >= 100 && quartersRequired <= 250) || !(quartersRecorded >= 0)) return { error: 'incomplete' };
  const unread: string[] = [];
  // The document prints what is left too: the three figures must agree.
  const left = text.match(/reste (\d{1,3}) trimestres/)?.[1] ?? text.match(/(\d{1,3}) trimestres a obtenir/)?.[1];
  if (left !== undefined && Math.max(quartersRequired - quartersRecorded, 0) !== Number(left)) return { error: 'incomplete' };

  let years: CareerYear[] = [];
  let inside = false;
  for (const key of keys) {
    if (/detail par annee/.test(key)) { inside = true; continue; }
    if (/detail de votre carriere/.test(key)) inside = false;
    if (!inside) continue;
    const start = key.match(/(?:^|\s)((?:19|20)\d{2})\s+(\d)\s*trim/);
    if (start) years.push({ year: Number(start[1]), quarters: Number(start[2]), points: {} });
    const row = years[years.length - 1];
    // Recognition reads "0 pts" as "Opts".
    const found = key.match(/(\d[\d ]{0,12}(?:[.,]\d{1,2})?|\bo) ?pts/);
    if (!row || !found) continue;
    const points = found[1], before = key.slice(0, found.index);
    const scheme = SCHEMES.find(([, re]) => re.test(before))?.[0];
    // A scheme Konto does not know: say that the points shown are not all of them.
    if (!scheme && points !== 'o' && frenchNumber(points) && !unread.includes('other_scheme')) unread.push('other_scheme');
    if (scheme) row.points[scheme] = Math.round(((row.points[scheme] ?? 0) + (points === 'o' ? 0 : frenchNumber(points))) * 100) / 100;
  }

  const ordered = years.every((y, i) => i === 0 || y.year > years[i - 1].year);
  const sum = years.reduce((n, y) => n + y.quarters, 0);
  if (years.length && (!ordered || years.some(y => y.quarters > 4) || sum !== quartersRecorded)) years = [];
  if (!years.length && quartersRecorded > 0) unread.push('career');

  // A scheme counts when its years add up to a total the summary prints.
  const printed = new Set<number>();
  keys.forEach((key, i) => {
    if (!/total des points/.test(key)) return;
    for (const near of keys.slice(i, i + 3)) for (const m of near.matchAll(FRENCH_NUMBER)) printed.add(frenchNumber(m[0]));
  });
  const points: Record<string, number> = {};
  for (const [scheme] of SCHEMES) {
    const total = Math.round(years.reduce((n, y) => n + (y.points[scheme] ?? 0), 0) * 100) / 100;
    if (!total) { for (const y of years) delete y.points[scheme]; continue; }
    if ([...printed].some(p => near(p, total, 0.05))) points[scheme] = total;
    else { unread.push(scheme); for (const y of years) delete y.points[scheme]; }
  }
  if (!years.length && printed.size) unread.push('points');

  return {
    document: {
      country: 'FR', provider: 'Info Retraite', effectiveOn,
      issuedOn: frenchDate(text.match(/edite le (\d{2}\/\d{2}\/\d{4})/)?.[1]),
      quartersRequired, quartersRecorded, points, years, unread,
    },
  };
}

/** `pages` is the text of each page, one line per row, columns set apart by several spaces. */
export function parsePensionDocument(raw: string[]): PensionReading {
  // No row of these documents is near this long. Cutting it bounds the time any pattern takes.
  const pages = raw.map(page => page.split('\n').map(line => line.slice(0, MAX_LINE)).join('\n'));
  const text = plain(pages.join('\n'));
  if (/pensionskassenausweis/.test(text) && /\baxa\b/.test(text)) return readSwiss(pages);
  if (/releve de carriere/.test(text) && /info[- ]?retraite/.test(text)) return readFrench(pages);
  return { error: 'unknown_document' };
}
