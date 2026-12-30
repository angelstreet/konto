import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { parsePensionDocument, type FrenchStatement, swissAmounts, type SwissCertificate } from '../../backend/src/services/pensionDocuments';
import { ageOn, yearlyPayments } from '../../frontend/src/lib/pension';
import { rowsOf } from '../../frontend/src/lib/textRows';
import { generateDemoData } from '../../frontend/src/demo/data';
import { routeDemoRequest } from '../../frontend/src/demo/routes';
import en from '../../frontend/src/i18n/en.json';
import fr from '../../frontend/src/i18n/fr.json';

process.env.TURSO_DATABASE_URL = ':memory:';
process.env.DB_ENCRYPTION_KEY = 'ef'.repeat(32);
delete process.env.CLERK_SECRET_KEY;

// Invented person, employer and figures, laid out like the real documents.
const SWISS = `AXA
Basisvorsorge Angestellte
Pensionskassenausweis
Gültig ab 01.01.2031      Vertrag Nr. 1/00000/AA      T1
AXA Stiftung Test, Winterthur      Beispiel AG
Beispielweg 1
8000 Zürich
Ihre Personalien
Name / Vorname   Muster Kim    Versicherungsbeginn 01.03.2028
Geburtsdatum 14.05.1990    Erreichen Pensionierung 01.06.2055
Geschlecht  weiblich
Zivilstand  ledig
Versicherten-Nr. 756.0000.0000.00
Voraussichtliche Leistungen im Alter
Umwandlungssatz bei Pensionierung   5.0%
mit 2% Zins
Jährliche Altersrente   18'000.00
oder Alterskapital   300'000.00   60'000.00   360'000.00
Werte ohne Zins
Jährliche Altersrente   12'500.00   2'500.00   15'000.00
oder Alterskapital   250'000.00   50'000.00   300'000.00
Leistungen bei Invalidität
Jährliche Invalidenrente nach 24 Monaten   28'000.00
Jährliche Invaliden-Kinderrente nach 24 Monaten   5'600.00
Leistungen im Todesfall
Jährliche Partnerrente   16'800.00
Jährliche Waisenrente   5'600.00
Sparbeitrag   4'200.00   4'200.00
Risikobeitrag   900.00   900.00
Gesetzliche Beiträge   60.00   60.00
Gesamtbeitrag   5'160.00   5'160.00
Monatsbeitrag   430.00   430.00
Erstellt am 15.12.2030`;

const FRENCH = `Info Retraite
Relevé de carrière
Informations au 31/12/2030
172 trimestres sont requis. Au 31/12/2030 vous en avez enregistré 10. Il vous reste 162 trimestres.
Total des points
Agirc-Arrco 250,50   Ircantec 40
Détail par année
2028   2 trim.
Ircantec 40 pts
2029   4 trim.
Agirc-Arrco 120,25 pts
2030   4 trim.
Agirc-Arrco 130,25 pts
Détail de votre carrière`;

const swiss = (text = SWISS) => {
  const r = parsePensionDocument([text]);
  if ('error' in r) throw new Error(r.error);
  return r.document as SwissCertificate;
};
const french = (text = FRENCH) => {
  const r = parsePensionDocument([text]);
  if ('error' in r) throw new Error(r.error);
  return r.document as FrenchStatement;
};

describe('reading a pension certificate', () => {
  it('reads each part, and keeps the birth and retirement dates apart', () => {
    const cert = swiss();
    expect(cert).toMatchObject({ effectiveOn: '2031-01-01', bornOn: '1990-05-14', retirementOn: '2055-06-01', insuredSince: '2028-03-01', sex: 'female', conversionRate: 5, unread: [] });
    expect(cert.withInterest).toMatchObject({ rate: 2, pension: 18000 });
    expect(cert.withoutInterest!.capital.mandatory + cert.withoutInterest!.capital.extra).toBe(cert.withoutInterest!.capital.total);
    expect(cert.contributions!.employee.yearly).toBeCloseTo(cert.contributions!.employee.monthly * 12);
    expect(cert.disability).toMatchObject({ pension: 28000, child: 5600, waitMonths: 24 });
    expect(cert.death).toMatchObject({ partner: 16800, orphan: 5600 });
  });

  it('leaves out a block with a misread digit instead of showing it', () => {
    const capital = swiss(SWISS.replace("360'000.00", "860'000.00"));
    expect(capital.withInterest).toBeNull();
    expect(capital.unread).toContain('with_interest');
    const paid = swiss(SWISS.replace("Risikobeitrag   900.00", "Risikobeitrag   300.00"));
    expect(paid.contributions).toBeNull();
    expect(paid.unread).toContain('contributions');
  });

  it('never drops the thousands of a misread amount', () => {
    for (const ok of ["12'345.00", '12"345.00', '12′345.00', "12'’345.00", '12 345.00', "nach 24 Monaten 12'345.00 *"]) expect(swissAmounts(ok), ok).toEqual([12345]);
    for (const cut of ['12*345.00', '12-345.00', '12° 345.00', "12'3 45.00", "l2'345.00", "1 2'345.00", "1.00   12*345.00"]) expect(swissAmounts(cut), cut).toEqual([]);
    expect(swissAmounts("0.00 200'100.00")).toEqual([0, 200100]);
    const cert = swiss(SWISS.replace("16'800.00", '16*800.00'));
    expect(cert.death.partner).toBeNull();
    expect(cert.unread).toContain('death');
  });

  it('names the figures that nothing in the document confirms', () => {
    expect(swiss().unchecked).toEqual([]);
    expect(swiss(SWISS.replace("16'800.00", "76'800.00")).unchecked).toEqual(['death']);
    const pay = (insured: string) => swiss(SWISS.replace('Zivilstand', `Jahreslohn   99'000.00\nVersicherter Lohn   ${insured}\nZivilstand`)).unchecked;
    expect(pay("84'000.00")).toEqual(['salary']);
    expect(pay("34'000.00")).toEqual(['salary', 'insured_salary']);
  });

  it('keeps the letters of the contract number', () => {
    expect(swiss().contract).toBe('1/00000/AA');
  });

  it('reads an endless line in no time', () => {
    const started = Date.now();
    parsePensionDocument([`${SWISS}\n${'a'.repeat(190_000)}`]);
    for (const junk of ['1'.repeat(150_000), '1 '.repeat(75_000)]) parsePensionDocument([FRENCH.replace('Agirc-Arrco 120', `${junk}\nAgirc-Arrco 120`)]);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('refuses other documents and unreadable ones', () => {
    expect(parsePensionDocument(['Facture 12'])).toEqual({ error: 'unknown_document' });
    expect(parsePensionDocument([SWISS.replace(/Erreichen Pensionierung \S+/, '')])).toEqual({ error: 'incomplete' });
  });
});

describe('reading a career statement', () => {
  it('reads years that add up to the printed totals', () => {
    const s = french();
    expect(s).toMatchObject({ effectiveOn: '2030-12-31', quartersRequired: 172, quartersRecorded: 10, unread: [] });
    expect(s.years.reduce((n, y) => n + y.quarters, 0)).toBe(s.quartersRecorded);
    for (const [scheme, total] of Object.entries(s.points)) expect(s.years.reduce((n, y) => n + (y.points[scheme] ?? 0), 0)).toBeCloseTo(total);
    expect(Object.keys(s.points)).toEqual(['Agirc-Arrco', 'Ircantec']);
  });

  it('drops the years or the scheme that do not add up', () => {
    expect(french(FRENCH.replace('2029   4', '2029   1'))).toMatchObject({ years: [], quartersRecorded: 10 });
    const s = french(FRENCH.replace('120,25', '720,25'));
    expect(s.points).not.toHaveProperty('Agirc-Arrco');
    expect(s.unread).toContain('Agirc-Arrco');
  });
});

describe('a scheme Konto does not know', () => {
  it('is reported, so the points do not look complete', () => {
    expect(french(FRENCH.replace('2030   4 trim.', '2030   4 trim.\nCNAVPL 512 pts')).unread).toEqual(['other_scheme']);
  });
});

describe('retirement figures', () => {
  it('pays only the remaining months of the first year', () => {
    const [first, second] = yearlyPayments(1200, '2055-06-01', 0, 2);
    expect(first).toEqual({ year: 2055, paid: 700, total: 700 });
    expect(second).toEqual({ year: 2056, paid: 1200, total: 1900 });
    expect(yearlyPayments(1200, '2055-06-01', 1, 1)[0]).toEqual(second);
    expect(ageOn('1990-05-14', '2055-06-01')).toBe(65);
    expect(ageOn('1990-06-14', '2055-06-01')).toBe(64);
  });

  it('puts the text of a digital PDF back into rows and columns', () => {
    expect(rowsOf([
      { text: '20.00', x: 200, y: 700, width: 30 }, { text: 'Total', x: 50, y: 701, width: 30 },
      { text: 'Title', x: 50, y: 800, width: 30 }, { text: 'due', x: 83, y: 700, width: 20 },
    ])).toBe('Title\nTotal due    20.00');
  });
});

describe('retirement documents API', () => {
  let db: any, app: Hono, other = 0;
  const image = 'data:image/jpeg;base64,AAAA';
  const call = (method: string, path = '', body?: unknown) => app.request(`/api/retirement/documents${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const list = async () => (await (await call('GET')).json()).documents;

  beforeAll(async () => {
    const database = await import('../../backend/src/db');
    db = database.default;
    await database.initDatabase();
    await database.migrateDatabase();
    app = new Hono();
    app.route('', (await import('../../backend/src/routes/retirement')).default);
    app.route('', (await import('../../backend/src/routes/users')).default);
    await list();
    other = Number((await db.execute("INSERT INTO users (email, name) VALUES ('other@example.test', 'Other')")).lastInsertRowid);
  }, 60_000);

  it('stores a document encrypted, and a second import replaces it', async () => {
    for (let i = 0; i < 2; i++) expect((await call('POST', '', { pages: [{ text: SWISS, image }, { text: '', image }] })).status).toBe(200);
    const documents = await list();
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ country: 'CH', effective_on: '2031-01-01', page_count: 2, details: { name: 'Muster Kim' } });
    expect((await (await call('GET', `/${documents[0].id}/pages`)).json()).pages).toEqual([image, image]);
    const raw = JSON.stringify([(await db.execute('SELECT * FROM pension_documents')).rows, (await db.execute('SELECT * FROM pension_document_pages')).rows]);
    expect(raw).not.toContain('756.0000');
    expect(raw).not.toContain('Muster');
    expect(raw).not.toContain(image);
    expect((await db.execute('SELECT COUNT(*) AS n FROM pension_document_pages')).rows[0].n).toBe(2);
  });

  it('refuses what is not a retirement document, and keeps the stored one', async () => {
    const refused = await call('POST', '', { pages: [{ text: 'Facture', image }] });
    expect([refused.status, (await refused.json()).code]).toEqual([422, 'unknown_document']);
    expect((await call('POST', '', { pages: [] })).status).toBe(400);
    expect((await call('POST', '', { pages: [{ text: SWISS, image: 'javascript:alert(1)' }] })).status).toBe(400);
    expect((await call('POST', '', { pages: [{ text: SWISS, image: `data:image/jpeg;base64,${'A'.repeat(4_000_001)}` }] })).status).toBe(413);
    expect(await list()).toHaveLength(1);
  });

  it("never shows or deletes another user's document", async () => {
    const id = Number((await db.execute({ sql: "INSERT INTO pension_documents (user_id, country, effective_on, extracted) VALUES (?, 'CH', '2031-01-01', 'x')", args: [other] })).lastInsertRowid);
    await db.execute({ sql: "INSERT INTO pension_document_pages VALUES (?, 1, 'x')", args: [id] });
    expect((await list()).map((d: any) => d.id)).not.toContain(id);
    expect((await (await call('GET', `/${id}/pages`)).json()).pages).toEqual([]);
    await call('DELETE', `/${id}`);
    expect((await db.execute({ sql: 'SELECT * FROM pension_document_pages WHERE document_id = ?', args: [id] })).rows).toHaveLength(1);
  });

  it('keeps two certificates of the same date apart', async () => {
    const res = await call('POST', '', { pages: [{ text: SWISS.replace('1/00000/AA', '2/00000/BB'), image }] });
    expect(await list()).toHaveLength(2);
    await call('DELETE', `/${(await res.json()).document.id}`);
    expect(await list()).toHaveLength(1);
    expect((await call('GET', '/abc/pages')).status).toBe(404);
    expect((await call('DELETE', '/abc')).status).toBe(404);
  });

  it('deletes a document with its pages', async () => {
    const [{ id }] = await list();
    expect((await call('DELETE', `/${id}`)).status).toBe(200);
    expect(await list()).toEqual([]);
    expect((await db.execute({ sql: 'SELECT * FROM pension_document_pages WHERE document_id = ?', args: [id] })).rows).toHaveLength(0);
  });
});

describe('retirement in the demo', () => {
  const now = new Date(2026, 11, 29);
  const data = generateDemoData(now);
  const call = (route: string, method = 'GET') => routeDemoRequest(route, '', method, {}, undefined, data, now);

  it('shows documents whose totals agree, and lets the visitor delete one', () => {
    const { documents } = call('/retirement/documents');
    expect(documents.map((d: any) => d.country).sort()).toEqual(['CH', 'FR']);
    const cert = documents.find((d: any) => d.country === 'CH').details as SwissCertificate;
    for (const side of [cert.contributions!.employer, cert.contributions!.employee]) {
      expect(side.savings + side.risk + side.statutory).toBe(side.yearly);
      expect(side.monthly * 12).toBe(side.yearly);
    }
    expect(cert.withInterest!.pension).toBeCloseTo(cert.withInterest!.capital.total * cert.conversionRate! / 100);
    call('/retirement/documents/2', 'DELETE');
    expect(call('/retirement/documents').documents).toHaveLength(1);
  });
});

describe('retirement texts', () => {
  it('are all present in both languages', () => {
    const texts = [en, fr] as Record<string, string>[];
    const files = ['pages/Retirement', 'components/retirement/SwissPension', 'components/retirement/FrenchPension', 'components/retirement/OriginalPages'];
    const used = files.flatMap(f => [...readFileSync(`frontend/src/${f}.tsx`, 'utf8').matchAll(/'(retirement_\w+)'/g)].map(m => m[1]));
    const route = readFileSync('backend/src/routes/retirement.ts', 'utf8');
    const codes = [...route.matchAll(/code: '(\w+)'/g)].map(m => m[1]);
    for (const key of [...used, ...[...codes, 'unknown_document', 'incomplete', 'not_pdf', 'too_many_pages', 'failed', 'demo', 'delete'].map(c => `retirement_error_${c}`), ...['salary', 'insured_salary', 'disability', 'death'].map(c => `retirement_unchecked_${c}`)]) {
      for (const text of texts) expect(text[key] ?? text[`${key}_other`], key).toBeTruthy();
    }
  });
});
