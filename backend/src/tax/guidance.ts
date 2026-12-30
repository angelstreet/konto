/**
 * The tax office's own explanations (BOFiP-Impôts), read live from the open data
 * API of the French finance ministry. No key. Only the search words leave Konto.
 */
const API = 'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/bofip-vigueur/records';
const SOURCE = 'BOFiP-Impôts, DGFiP, Licence Ouverte 2.0';
const PAGE_CHARS = 20_000;
const TIMEOUT_MS = 8_000;

async function records(params: Record<string, string>): Promise<any[]> {
  const res = await fetch(`${API}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`BOFiP answered ${res.status}`);
  const body = await res.json() as any;
  return Array.isArray(body?.results) ? body.results : [];
}

export async function searchGuidance(query: string) {
  // Letters, digits and hyphens only, so the words cannot change the filter.
  const text = query.replace(/[^\p{L}\p{N}-]+/gu, ' ').trim().slice(0, 100);
  if (!text) return { source: SOURCE, results: [] };
  const rows = await records({
    where: `type="Contenu" and search("${text}")`,
    select: 'titre,identifiant_juridique,debut_de_validite',
    limit: '8',
  });
  return { source: SOURCE, results: rows.map((r) => ({ reference: r.identifiant_juridique, title: r.titre, published: r.debut_de_validite })) };
}

export async function getGuidance(reference: string, part = 1) {
  if (!/^BOI-[A-Z0-9-]{3,80}$/.test(reference)) return null;
  const [row] = await records({ where: `identifiant_juridique="${reference}"`, select: 'titre,identifiant_juridique,debut_de_validite,permalien,contenu', limit: '1' });
  if (!row) return null;
  const text = String(row.contenu || '');
  const parts = Math.max(1, Math.ceil(text.length / PAGE_CHARS));
  const page = Math.min(Math.max(1, part), parts);
  return {
    source: SOURCE, reference: row.identifiant_juridique, title: row.titre, published: row.debut_de_validite,
    text: text.slice((page - 1) * PAGE_CHARS, page * PAGE_CHARS), ...(parts > 1 ? { part: page, parts } : {}), link: row.permalien,
  };
}
