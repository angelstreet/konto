import { Hono } from 'hono';
import db from '../db.js';
import { getUserId, decryptDriveConn, getDriveAccessToken } from '../shared.js';
import { parseFiscalDocument, extractPdfText, driveFileIdFromLink, type ParsedFiscalDocument } from '../services/annualAccounts.js';
import { applyLayout, extractPdfLayout } from '../services/accountsLayout.js';
import { findCompanyFolder, listPdfsUnder, normaliseName } from '../services/driveSearch.js';
import { parsePersonalTaxPdf, isEmptyTaxResult } from '../services/personalTax.js';

const router = new Hono();

// ========== FISCAL DATA ==========

// Get all fiscal data for user, ordered by year desc then country
router.get('/api/fiscal', async (c) => {
  const userId = await getUserId(c);
  const result = await db.execute({
    sql: 'SELECT * FROM fiscal_data WHERE user_id = ? ORDER BY year DESC, fiscal_residency ASC',
    args: [userId],
  });
  return c.json({ fiscalData: result.rows });
});

// Add or update fiscal data (manual entry) — keyed by (year, fiscal_residency)
router.post('/api/fiscal', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json();

  const { year, fiscalResidency = 'FR', revenuBrutGlobal, revenuImposable, partsFiscales, tauxMarginal, tauxMoyen, breakdown, deductions, cantonalTax, federalTax, totalImposition } = body;

  if (!year) return c.json({ error: 'year is required' }, 400);

  const country = fiscalResidency || 'FR';
  const parts = partsFiscales ?? 1;
  const breakdownSalaries = breakdown?.salaries ?? null;
  const breakdownLmnp = breakdown?.lmnp ?? null;
  const breakdownDividendes = breakdown?.dividendes ?? null;
  const breakdownRevenusFonciers = breakdown?.revenusFonciers ?? null;

  await db.execute({
    sql: `INSERT INTO fiscal_data
            (user_id, year, fiscal_residency, revenu_brut_global, revenu_imposable, parts_fiscales, taux_marginal, taux_moyen, breakdown_salaries, breakdown_lmnp, breakdown_dividendes, breakdown_revenus_fonciers, deductions, cantonal_tax, federal_tax, total_imposition, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(user_id, year, fiscal_residency) DO UPDATE SET
            revenu_brut_global = excluded.revenu_brut_global,
            revenu_imposable = excluded.revenu_imposable,
            parts_fiscales = excluded.parts_fiscales,
            taux_marginal = excluded.taux_marginal,
            taux_moyen = excluded.taux_moyen,
            breakdown_salaries = excluded.breakdown_salaries,
            breakdown_lmnp = excluded.breakdown_lmnp,
            breakdown_dividendes = excluded.breakdown_dividendes,
            breakdown_revenus_fonciers = excluded.breakdown_revenus_fonciers,
            deductions = excluded.deductions,
            cantonal_tax = excluded.cantonal_tax,
            federal_tax = excluded.federal_tax,
            total_imposition = excluded.total_imposition,
            updated_at = datetime('now')`,
    args: [userId, year, country, revenuBrutGlobal ?? null, revenuImposable ?? null, parts, tauxMarginal ?? null, tauxMoyen ?? null, breakdownSalaries, breakdownLmnp, breakdownDividendes, breakdownRevenusFonciers, deductions ?? null, cantonalTax ?? null, federalTax ?? null, totalImposition ?? null],
  });

  const result = await db.execute({
    sql: 'SELECT * FROM fiscal_data WHERE user_id = ? AND year = ? AND fiscal_residency = ?',
    args: [userId, year, country],
  });
  return c.json({ fiscalData: result.rows[0] });
});

// Upload and parse avis d'imposition PDF
router.post('/api/fiscal/upload', async (c) => {
  const userId = await getUserId(c);
  const formData = await c.req.formData();
  const file = formData.get('file') as File;
  const formYear = parseInt(formData.get('year') as string);
  const formCountry = (formData.get('country') as string) || 'FR';

  if (!file) return c.json({ error: 'file is required' }, 400);

  const extracted = await extractFiscalFromPDF(file);
  // Nothing readable: say so instead of saving an empty year over real figures.
  if (!extracted.readable) return c.json({ error: 'fiscal_pdf_unreadable' }, 422);
  const year = extracted.year || formYear || new Date().getFullYear() - 1;
  // Use detected country if available, else form-supplied, else FR
  const country = extracted.country || formCountry || 'FR';

  const { revenuBrutGlobal, revenuImposable, partsFiscales, tauxMarginal, tauxMoyen, breakdown, deductions, cantonalTax, federalTax, totalImposition } = extracted;
  const breakdownSalaries = breakdown?.salaries ?? null;
  const breakdownLmnp = breakdown?.lmnp ?? null;
  const breakdownDividendes = breakdown?.dividendes ?? null;
  const breakdownRevenusFonciers = breakdown?.revenusFonciers ?? null;

  await db.execute({
    sql: `INSERT INTO fiscal_data
            (user_id, year, fiscal_residency, revenu_brut_global, revenu_imposable, parts_fiscales, taux_marginal, taux_moyen, breakdown_salaries, breakdown_lmnp, breakdown_dividendes, breakdown_revenus_fonciers, deductions, cantonal_tax, federal_tax, total_imposition, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
          -- A second document for the same year fills gaps; it never blanks a figure already read.
          ON CONFLICT(user_id, year, fiscal_residency) DO UPDATE SET
            revenu_brut_global = COALESCE(excluded.revenu_brut_global, revenu_brut_global),
            revenu_imposable = COALESCE(excluded.revenu_imposable, revenu_imposable),
            parts_fiscales = COALESCE(?, parts_fiscales),
            taux_marginal = COALESCE(excluded.taux_marginal, taux_marginal),
            taux_moyen = COALESCE(excluded.taux_moyen, taux_moyen),
            breakdown_salaries = COALESCE(excluded.breakdown_salaries, breakdown_salaries),
            breakdown_lmnp = COALESCE(excluded.breakdown_lmnp, breakdown_lmnp),
            breakdown_dividendes = COALESCE(excluded.breakdown_dividendes, breakdown_dividendes),
            breakdown_revenus_fonciers = COALESCE(excluded.breakdown_revenus_fonciers, breakdown_revenus_fonciers),
            deductions = COALESCE(excluded.deductions, deductions),
            cantonal_tax = COALESCE(excluded.cantonal_tax, cantonal_tax),
            federal_tax = COALESCE(excluded.federal_tax, federal_tax),
            total_imposition = COALESCE(excluded.total_imposition, total_imposition),
            updated_at = datetime('now')`,
    args: [userId, year, country, revenuBrutGlobal ?? null, revenuImposable ?? null, partsFiscales ?? 1, tauxMarginal ?? null, tauxMoyen ?? null, breakdownSalaries, breakdownLmnp, breakdownDividendes, breakdownRevenusFonciers, deductions ?? null, cantonalTax ?? null, federalTax ?? null, totalImposition ?? null, partsFiscales ?? null],
  });

  const result = await db.execute({
    sql: 'SELECT * FROM fiscal_data WHERE user_id = ? AND year = ? AND fiscal_residency = ?',
    args: [userId, year, country],
  });
  return c.json({ fiscalData: result.rows[0] });
});

// Update fiscal data by id
router.patch('/api/fiscal/:id', async (c) => {
  const userId = await getUserId(c);
  const id = parseInt(c.req.param('id'));
  const body = await c.req.json();

  if (!id) return c.json({ error: 'id is required' }, 400);

  const fields: string[] = [];
  const values: any[] = [];

  const updatable: Record<string, string> = {
    revenuBrutGlobal: 'revenu_brut_global',
    revenuImposable: 'revenu_imposable',
    partsFiscales: 'parts_fiscales',
    tauxMarginal: 'taux_marginal',
    tauxMoyen: 'taux_moyen',
  };

  for (const [key, col] of Object.entries(updatable)) {
    if (body[key] !== undefined) {
      fields.push(`${col} = ?`);
      values.push(body[key]);
    }
  }

  if (fields.length === 0) return c.json({ error: 'No fields to update' }, 400);

  fields.push("updated_at = datetime('now')");
  values.push(userId, id);

  await db.execute({
    sql: `UPDATE fiscal_data SET ${fields.join(', ')} WHERE user_id = ? AND id = ?`,
    args: values,
  });

  const result = await db.execute({
    sql: 'SELECT * FROM fiscal_data WHERE user_id = ? AND id = ?',
    args: [userId, id],
  });
  return c.json({ fiscalData: result.rows[0] });
});

// Delete fiscal data by id
router.delete('/api/fiscal/:id', async (c) => {
  const userId = await getUserId(c);
  const id = parseInt(c.req.param('id'));

  if (!id) return c.json({ error: 'id is required' }, 400);

  await db.execute({
    sql: 'DELETE FROM fiscal_data WHERE user_id = ? AND id = ?',
    args: [userId, id],
  });
  return c.json({ success: true });
});

// ========== ELIGIBILITY CHECKS ==========

router.get('/api/fiscal/eligibilities', async (c) => {
  const userId = await getUserId(c);
  const idParam = c.req.query('id');

  let fiscal: any;
  if (idParam) {
    const result = await db.execute({
      sql: 'SELECT * FROM fiscal_data WHERE user_id = ? AND id = ?',
      args: [userId, parseInt(idParam)],
    });
    fiscal = result.rows[0];
  } else {
    const result = await db.execute({
      sql: 'SELECT * FROM fiscal_data WHERE user_id = ? ORDER BY year DESC LIMIT 1',
      args: [userId],
    });
    fiscal = result.rows[0];
  }

  if (!fiscal) return c.json({ eligibilities: [], message: 'No fiscal data available' });

  const revenuImposable = fiscal.revenu_imposable || 0;
  const partsFiscales = fiscal.parts_fiscales || 1;
  const revenuParPart = partsFiscales > 0 ? revenuImposable / partsFiscales : revenuImposable;
  const eligibilities: any[] = [];

  const primeActiviteThreshold = 28000;
  if (revenuParPart < primeActiviteThreshold) {
    const estimated = Math.max(0, Math.min(1000, (primeActiviteThreshold - revenuParPart) / 30));
    eligibilities.push({ name: "Prime d'activité", description: 'Bonus for low-to-medium income workers', eligible: true, estimatedAmount: Math.round(estimated), frequency: 'monthly', conditions: 'Working, income below threshold, French resident' });
  }

  if (revenuParPart < 30000) {
    eligibilities.push({ name: 'MaPrimeRénov', description: 'Government grant for home energy renovation', eligible: true, estimatedAmount: null, frequency: 'one-time', conditions: 'Owner-occupied residence, energy work by certified professional' });
  }

  if (revenuParPart < 35000 && revenuImposable > 0) {
    eligibilities.push({ name: 'APL', description: 'Personalized housing allowance', eligible: true, estimatedAmount: null, frequency: 'monthly', conditions: 'Tenant in France, rent below ceiling, income below threshold' });
  }

  return c.json({ eligibilities, fiscalYear: fiscal.year, fiscalResidency: fiscal.fiscal_residency });
});

// ========== COMPANY YEAR-END DOCUMENTS ==========

const MAX_PDF_BYTES = 15 * 1024 * 1024;

function documentRow(row: any) {
  let extracted: ParsedFiscalDocument | null = null;
  try { extracted = JSON.parse(row.extracted); } catch {}
  return {
    id: Number(row.id),
    company_id: row.company_id === null ? null : Number(row.company_id),
    fiscal_year: row.fiscal_year === null ? null : Number(row.fiscal_year),
    doc_type: row.doc_type,
    source: row.source,
    drive_file_id: row.drive_file_id,
    filename: row.filename,
    created_at: row.created_at,
    extracted,
  };
}

// The company a document belongs to: the one its SIREN names, else the one the
// user is looking at. A document of another company is never filed under the
// selected one just because it was selected.
async function resolveCompany(userId: number, parsed: ParsedFiscalDocument, requested: number | null) {
  const companies = (await db.execute({ sql: 'SELECT id, name, siren FROM companies WHERE user_id = ?', args: [userId] })).rows as any[];
  const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '').slice(0, 9);
  const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

  // A company whose SIREN differs from the document's is never a candidate.
  const compatible = (c: any) => !parsed.siren || !digits(c.siren) || digits(c.siren) === parsed.siren;

  let match: any = null;
  if (parsed.siren) match = companies.find(c => digits(c.siren) === parsed.siren) ?? null;
  if (!match && parsed.companyName) {
    // The document may add the legal form in front of the name ("SCI ACME").
    const name = norm(parsed.companyName);
    const same = (c: any) => norm(c.name).length >= 4 && (norm(c.name) === name || name.endsWith(norm(c.name)));
    match = companies.find(c => compatible(c) && same(c)) ?? null;
  }
  if (match) return Number(match.id);
  // Nothing in the document settles it: trust the selection, unless the
  // document names a company (by SIREN) that the selected one is not.
  const selected = requested === null ? null : companies.find(c => Number(c.id) === requested);
  if (selected && compatible(selected) && !(parsed.siren && !digits(selected.siren))) return requested;
  return null;
}

async function storeDocument(userId: number, requested: number | null, filename: string, source: 'upload' | 'drive', driveFileId: string | null, buffer: Uint8Array) {
  let text = '';
  try {
    text = await extractPdfText(buffer);
  } catch (e: any) {
    console.error('[fiscal documents] PDF not readable:', e?.message);
    return { error: 'unreadable_pdf' as const };
  }
  if (text.replace(/\s/g, '').length < 200) return { error: 'no_text' as const };

  const parsed = parseFiscalDocument(text);
  // Older sets of accounts, short statements and tax forms only give their
  // figures when the position of each amount on the page is known.
  if (parsed.accounts.length === 0 && ['comptes_annuels', 'liasse_fiscale', 'autre'].includes(parsed.docType)) {
    try {
      applyLayout(parsed, await extractPdfLayout(buffer));
    } catch (e: any) {
      console.error('[fiscal documents] page layout not readable:', e?.message);
    }
  }
  const companyId = await resolveCompany(userId, parsed, requested);
  if (companyId === null) return { error: 'unknown_company' as const, parsed };

  // Importing the same document again replaces it: the same Drive file, or the
  // same file name for the same company, type and year. Both steps or neither.
  const [, ins] = await db.batch([
    driveFileId
      ? { sql: 'DELETE FROM fiscal_documents WHERE user_id = ? AND drive_file_id = ?', args: [userId, driveFileId] }
      : {
          // An earlier import of the same file may have found no type or no year.
          sql: `DELETE FROM fiscal_documents WHERE user_id = ? AND company_id = ? AND COALESCE(filename, '') = ? AND drive_file_id IS NULL
                AND (doc_type = ? OR doc_type = 'autre') AND (COALESCE(fiscal_year, 0) = ? OR fiscal_year IS NULL)`,
          args: [userId, companyId, filename, parsed.docType, parsed.fiscalYear ?? 0],
        },
    {
      sql: `INSERT INTO fiscal_documents (user_id, company_id, fiscal_year, doc_type, source, drive_file_id, filename, extracted)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [userId, companyId, parsed.fiscalYear, parsed.docType, source, driveFileId, filename, JSON.stringify(parsed)],
    },
  ], 'write');
  const row = await db.execute({ sql: 'SELECT * FROM fiscal_documents WHERE id = ?', args: [Number(ins.lastInsertRowid)] });
  return { document: documentRow(row.rows[0]) };
}

const IMPORT_ERRORS: Record<string, [string, number]> = {
  unreadable_pdf: ['This file could not be read as a PDF.', 400],
  no_text: ['This PDF holds no text (a scan). Export it from the accounting software instead.', 422],
  unknown_company: ['No company matches this document. Select the company first, or add it under Companies.', 422],
};

function importFailure(c: any, result: { error: string; parsed?: ParsedFiscalDocument }) {
  const [message, status] = IMPORT_ERRORS[result.error];
  return c.json({ error: message, code: result.error, companyName: result.parsed?.companyName ?? null, siren: result.parsed?.siren ?? null }, status);
}

router.get('/api/fiscal/documents', async (c) => {
  const userId = await getUserId(c);
  const companyId = c.req.query('company_id');
  const rows = companyId
    ? await db.execute({ sql: 'SELECT * FROM fiscal_documents WHERE user_id = ? AND company_id = ? ORDER BY fiscal_year DESC, id DESC', args: [userId, Number(companyId)] })
    : await db.execute({ sql: 'SELECT * FROM fiscal_documents WHERE user_id = ? ORDER BY fiscal_year DESC, id DESC', args: [userId] });
  return c.json({ documents: rows.rows.map(documentRow) });
});

router.post('/api/fiscal/documents/upload', async (c) => {
  const userId = await getUserId(c);
  const form = await c.req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) return c.json({ error: 'file is required' }, 400);
  if (file.size > MAX_PDF_BYTES) return c.json({ error: 'This file is too large (15 MB at most).', code: 'too_large' }, 413);
  const requested = Number(form.get('company_id')) || null;

  const result = await storeDocument(userId, requested, file.name, 'upload', null, new Uint8Array(await file.arrayBuffer()));
  if ('error' in result) return importFailure(c, result as any);
  return c.json(result);
});

router.post('/api/fiscal/documents/link', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json().catch(() => ({}));
  const fileId = driveFileIdFromLink(String(body.url ?? ''));
  if (!fileId) return c.json({ error: 'This is not a Google Drive file link.', code: 'invalid_link' }, 400);
  const requested = Number(body.company_id) || null;

  // The company's own Drive connection first, then the user's general one.
  const conns = await db.execute({
    sql: `SELECT * FROM drive_connections WHERE user_id = ? AND status = 'active'
          ORDER BY CASE WHEN company_id = ? THEN 0 WHEN company_id IS NULL THEN 1 ELSE 2 END`,
    args: [userId, requested],
  });
  if (conns.rows.length === 0) {
    const dead = await db.execute({ sql: "SELECT 1 FROM drive_connections WHERE user_id = ? AND status = 'expired' LIMIT 1", args: [userId] });
    if (dead.rows.length > 0) return c.json({ error: 'Google Drive needs to be connected again.', code: 'drive_expired' }, 409);
    return c.json({ error: 'Connect Google Drive first, or import the PDF directly.', code: 'no_drive' }, 400);
  }

  let lastStatus = 0;
  let refused = 0;
  for (const raw of conns.rows) {
    const conn = decryptDriveConn(raw);
    const token = await getDriveAccessToken(conn);
    if (conn.status === 'expired') { refused++; continue; }
    const headers = { Authorization: `Bearer ${token}` };
    const meta = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=name,mimeType,size&supportsAllDrives=true`, { headers });
    if (!meta.ok) { lastStatus = meta.status; continue; }
    const info: any = await meta.json();
    if (info.mimeType !== 'application/pdf') return c.json({ error: 'This Drive file is not a PDF.', code: 'not_pdf' }, 400);
    if (Number(info.size) > MAX_PDF_BYTES) return c.json({ error: 'This file is too large (15 MB at most).', code: 'too_large' }, 413);
    const dl = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, { headers });
    if (!dl.ok) { lastStatus = dl.status; continue; }

    const result = await storeDocument(userId, requested, info.name || `${fileId}.pdf`, 'drive', fileId, new Uint8Array(await dl.arrayBuffer()));
    if ('error' in result) return importFailure(c, result as any);
    return c.json(result);
  }
  if (refused === conns.rows.length || lastStatus === 401) {
    return c.json({ error: 'Google Drive needs to be connected again.', code: 'drive_expired' }, 409);
  }
  // 403 or a server error is Google refusing or failing, not a missing file.
  if (lastStatus === 403 || lastStatus === 429 || lastStatus >= 500) {
    return c.json({ error: 'Google Drive did not answer. Try again.', code: 'drive_error', status: lastStatus }, 502);
  }
  return c.json({ error: 'This file was not found in the connected Drive.', code: 'drive_not_found', status: lastStatus }, 404);
});

// The original PDF of a document imported from Drive, fetched again from the
// owner's Drive. Nothing is kept on our side but what was read from it.
router.get('/api/fiscal/documents/:id/source', async (c) => {
  const userId = await getUserId(c);
  const row = await db.execute({
    sql: 'SELECT company_id, drive_file_id, filename FROM fiscal_documents WHERE id = ? AND user_id = ?',
    args: [Number(c.req.param('id')), userId],
  });
  const doc: any = row.rows[0];
  if (!doc) return c.json({ error: 'Not found' }, 404);
  if (!doc.drive_file_id) return c.json({ error: 'This document was imported from a file, not from Drive.', code: 'no_source' }, 409);
  const conns = await db.execute({
    sql: `SELECT * FROM drive_connections WHERE user_id = ? AND status = 'active'
          ORDER BY CASE WHEN company_id = ? THEN 0 WHEN company_id IS NULL THEN 1 ELSE 2 END`,
    args: [userId, doc.company_id],
  });
  for (const raw of conns.rows) {
    const conn = decryptDriveConn(raw);
    const token = await getDriveAccessToken(conn);
    if (conn.status === 'expired' || !token) continue;
    const dl = await fetch(`https://www.googleapis.com/drive/v3/files/${doc.drive_file_id}?alt=media&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (!dl || !dl.ok) continue;
    const bytes = await dl.arrayBuffer();
    if (bytes.byteLength > MAX_PDF_BYTES) return c.json({ error: 'This file is too large (15 MB at most).', code: 'too_large' }, 413);
    return new Response(bytes, { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  return c.json({ error: 'This file was not found in the connected Drive.', code: 'drive_not_found' }, 404);
});

// The company's PDFs found in the connected Drive, likely year-end documents first.
// Nothing is imported here: each file is then read through /documents/link.
router.get('/api/fiscal/documents/drive-search', async (c) => {
  const userId = await getUserId(c);
  const companyId = Number(c.req.query('company_id')) || null;
  if (!companyId) return c.json({ error: 'Choose a company first.', code: 'no_company' }, 400);
  const company = await db.execute({ sql: 'SELECT name FROM companies WHERE id = ? AND user_id = ?', args: [companyId, userId] });
  if (company.rows.length === 0) return c.json({ error: 'Company not found.', code: 'no_company' }, 404);
  const companyName = String((company.rows[0] as any).name);

  const conns = await db.execute({
    sql: `SELECT * FROM drive_connections WHERE user_id = ? AND status = 'active' AND (company_id = ? OR company_id IS NULL)
          ORDER BY CASE WHEN company_id = ? THEN 0 ELSE 1 END`,
    args: [userId, companyId, companyId],
  });
  if (conns.rows.length === 0) {
    const dead = await db.execute({ sql: "SELECT 1 FROM drive_connections WHERE user_id = ? AND status = 'expired' LIMIT 1", args: [userId] });
    if (dead.rows.length > 0) return c.json({ error: 'Google Drive needs to be connected again.', code: 'drive_expired' }, 409);
    return c.json({ error: 'Connect Google Drive first, or import the PDF directly.', code: 'no_drive' }, 400);
  }

  const known = await db.execute({
    sql: 'SELECT drive_file_id, filename FROM fiscal_documents WHERE user_id = ? AND company_id = ?',
    args: [userId, companyId],
  });
  // A Drive file is known by its id. A name only counts against a document
  // imported by hand, which has no id: two years can hold the same file name.
  const knownIds = new Set(known.rows.map((r: any) => r.drive_file_id).filter(Boolean));
  // An uploaded file name loses its spaces and accents on the way in, so names are compared without them.
  const bare = (name: unknown) => normaliseName(String(name || '').replace(/\.pdf$/i, ''));
  const uploadedNames = new Set(known.rows.filter((r: any) => !r.drive_file_id).map((r: any) => bare(r.filename)));

  // One time budget for the whole search, under the serverless limit.
  const deadline = Date.now() + 8_000;
  let noFolder = false;
  let driveFailed = false;
  for (const raw of conns.rows) {
    const conn = decryptDriveConn(raw);
    const token = await getDriveAccessToken(conn);
    if (conn.status === 'expired' || !token) continue;
    // The folder chosen for this company, else a top-level folder with its name.
    const chosen = conn.company_id === companyId && /^[\w-]+$/.test(String(conn.folder_id || ''));
    const folder = chosen
      ? { id: String(conn.folder_id), name: String(conn.folder_path || companyName) }
      : await findCompanyFolder(token, companyName, deadline);
    if (folder === 'error') { driveFailed = true; continue; }
    if (!folder) { noFolder = true; continue; }
    const listing = await listPdfsUnder(token, folder.id, folder.name, deadline);
    if (listing === null) { driveFailed = true; continue; }
    return c.json({
      folder: folder.name,
      // Likely documents come first, so the 500 limit only ever drops other PDFs.
      partial: listing.partial,
      total: listing.files.length,
      files: listing.files.slice(0, 500).map(f => ({ ...f, imported: knownIds.has(f.id), same_name: uploadedNames.has(bare(f.name)) })),
    });
  }
  if (noFolder) return c.json({ error: 'No Drive folder is named like this company.', code: 'no_folder' }, 404);
  if (driveFailed) return c.json({ error: 'Google Drive did not answer. Try again.', code: 'drive_error' }, 502);
  return c.json({ error: 'Google Drive needs to be connected again.', code: 'drive_expired' }, 409);
});

router.delete('/api/fiscal/documents/:id', async (c) => {
  const userId = await getUserId(c);
  await db.execute({ sql: 'DELETE FROM fiscal_documents WHERE id = ? AND user_id = ?', args: [Number(c.req.param('id')), userId] });
  return c.json({ ok: true });
});

// ========== PDF PARSING HELPER ==========

async function extractFiscalFromPDF(file: File): Promise<{
  readable: boolean;
  year: number | null;
  country: string | null;
  revenuBrutGlobal: number | null;
  revenuImposable: number | null;
  partsFiscales: number | null;
  tauxMarginal: number | null;
  tauxMoyen: number | null;
  breakdown: { salaries: number | null; lmnp: number | null; dividendes: number | null; revenusFonciers: number | null } | null;
  deductions: number | null;
  cantonalTax: number | null;
  federalTax: number | null;
  totalImposition: number | null;
}> {
  const nullResult = { readable: false, year: null, country: null, revenuBrutGlobal: null, revenuImposable: null, partsFiscales: null, tauxMarginal: null, tauxMoyen: null, breakdown: null, deductions: null, cantonalTax: null, federalTax: null, totalImposition: null };
  try {
    const parsed = await parsePersonalTaxPdf(new Uint8Array(await file.arrayBuffer()));
    if (isEmptyTaxResult(parsed)) return nullResult;
    return {
      readable: true,
      year: parsed.year || null,
      country: parsed.pays === 'CH' ? 'CH' : 'FR',
      revenuBrutGlobal: parsed.revenuBrutGlobal ?? null,
      revenuImposable: parsed.revenuImposable ?? null,
      partsFiscales: parsed.partsFiscales ?? null,
      tauxMarginal: parsed.tauxMarginal ?? null,
      tauxMoyen: parsed.tauxMoyen ?? null,
      breakdown: (parsed.salaries || parsed.lmnp || parsed.revenusFonciers) ? {
        salaries: parsed.salaries ?? null,
        lmnp: parsed.lmnp ?? null,
        dividendes: null,
        revenusFonciers: parsed.revenusFonciers ?? null,
      } : null,
      deductions: parsed.deductions ?? null,
      cantonalTax: parsed.cantonalTax ?? null,
      federalTax: parsed.federalTax ?? null,
      totalImposition: parsed.totalImposition ?? null,
    };
  } catch (e: any) {
    console.error('Personal tax PDF could not be read:', e?.message);
    return nullResult;
  }
}

export default router;
