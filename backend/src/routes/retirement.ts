import { createHmac } from 'node:crypto';
import { Hono } from 'hono';
import db from '../db.js';
import { getUserId } from '../shared.js';
import { encrypt, decrypt } from '../crypto.js';
import { parsePensionDocument, type PensionDocument } from '../services/pensionDocuments.js';

const router = new Hono();

// Retirement documents. The browser reads the PDF (most are scans, which it runs
// through character recognition) and sends the text and a picture of each page: no
// document leaves for an outside service. Both are encrypted, since they hold a social
// insurance number.

const MAX_PAGES = 20;
const MAX_TEXT = 200_000;
// The hosted app refuses requests over 4.5 MB.
const MAX_IMAGES = 4_000_000;
const IMAGE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * Tells two certificates of the same date apart (two employers, two plans). Keyed, because
 * it is stored in clear and the numbers it is made of are short enough to guess.
 */
function identityOf(document: PensionDocument): string {
  if (document.country !== 'CH') return '';
  const parts = [document.contract, document.planCode, document.insuranceNumber].map(p => (p ?? '').toUpperCase().replace(/[^0-9A-Z]/g, ''));
  return createHmac('sha256', process.env.DB_ENCRYPTION_KEY ?? '').update(parts.join('|')).digest('hex');
}

const idOf = (value: string) => { const id = Number(value); return Number.isSafeInteger(id) && id > 0 ? id : null; };

function documentRow(row: any) {
  let details: PensionDocument | null = null;
  try { details = JSON.parse(decrypt(row.extracted) ?? ''); } catch {}
  return { id: Number(row.id), country: row.country, effective_on: row.effective_on, page_count: Number(row.page_count), created_at: row.created_at, details };
}

const SELECT = `SELECT d.*, (SELECT COUNT(*) FROM pension_document_pages p WHERE p.document_id = d.id) AS page_count FROM pension_documents d`;

// Newest document first, for each country.
router.get('/api/retirement/documents', async (c) => {
  const userId = await getUserId(c);
  const rows = await db.execute({ sql: `${SELECT} WHERE d.user_id = ? ORDER BY d.effective_on DESC, d.id DESC`, args: [userId] });
  return c.json({ documents: rows.rows.map(documentRow).filter(d => d.details) });
});

router.post('/api/retirement/documents', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json().catch(() => null);
  const pages: unknown = body?.pages;
  if (!Array.isArray(pages) || !pages.length || pages.length > MAX_PAGES || pages.some(p => typeof p?.text !== 'string')) {
    return c.json({ error: 'pages is required', code: 'bad_request' }, 400);
  }
  const images: string[] = pages.map(p => p.image).filter(i => i !== undefined && i !== null);
  if (images.some(i => typeof i !== 'string')) return c.json({ error: 'Invalid page picture', code: 'bad_request' }, 400);
  if (pages.reduce((n, p) => n + p.text.length, 0) > MAX_TEXT || images.reduce((n, i) => n + i.length, 0) > MAX_IMAGES) {
    return c.json({ error: 'This file is too large.', code: 'too_large' }, 413);
  }
  if (images.some(i => !IMAGE.test(i))) return c.json({ error: 'Invalid page picture', code: 'bad_request' }, 400);

  const reading = parsePensionDocument(pages.map(p => p.text));
  if ('error' in reading) {
    const message = reading.error === 'unknown_document'
      ? 'This is not a document Konto can read: an AXA pension certificate or an Info Retraite career statement.'
      : 'The main figures of this document could not be read.';
    return c.json({ error: message, code: reading.error }, 422);
  }

  const { country, effectiveOn } = reading.document;
  // The same document imported again replaces the first copy. One batch, so a failure
  // half way never loses the copy that was there.
  const same = 'SELECT id FROM pension_documents WHERE user_id = ? AND country = ? AND effective_on = ? AND identity = ?';
  const key = [userId, country, effectiveOn, identityOf(reading.document)];
  await db.batch([
    { sql: `DELETE FROM pension_document_pages WHERE document_id IN (${same})`, args: key },
    { sql: 'DELETE FROM pension_documents WHERE user_id = ? AND country = ? AND effective_on = ? AND identity = ?', args: key },
    { sql: 'INSERT INTO pension_documents (user_id, country, effective_on, identity, extracted) VALUES (?, ?, ?, ?, ?)', args: [...key, encrypt(JSON.stringify(reading.document))] },
    ...images.map((image, i) => ({
      sql: `INSERT INTO pension_document_pages (document_id, page, image) VALUES ((${same}), ?, ?)`, args: [...key, i + 1, encrypt(image)],
    })),
  ], 'write');
  const row = await db.execute({ sql: `${SELECT} WHERE d.user_id = ? AND d.country = ? AND d.effective_on = ? AND d.identity = ?`, args: key });
  return c.json({ document: documentRow(row.rows[0]) });
});

router.get('/api/retirement/documents/:id/pages', async (c) => {
  const userId = await getUserId(c);
  const id = idOf(c.req.param('id'));
  if (!id) return c.json({ error: 'Not found' }, 404);
  const rows = await db.execute({
    sql: `SELECT p.image FROM pension_document_pages p JOIN pension_documents d ON d.id = p.document_id
          WHERE d.id = ? AND d.user_id = ? ORDER BY p.page`,
    args: [id, userId],
  });
  c.header('Cache-Control', 'no-store');
  return c.json({ pages: rows.rows.map((r: any) => decrypt(r.image)) });
});

router.delete('/api/retirement/documents/:id', async (c) => {
  const userId = await getUserId(c);
  const id = idOf(c.req.param('id'));
  if (!id) return c.json({ error: 'Not found' }, 404);
  const args = [id, userId];
  await db.batch([
    { sql: 'DELETE FROM pension_document_pages WHERE document_id IN (SELECT id FROM pension_documents WHERE id = ? AND user_id = ?)', args },
    { sql: 'DELETE FROM pension_documents WHERE id = ? AND user_id = ?', args },
  ], 'write');
  return c.json({ ok: true });
});

export default router;
