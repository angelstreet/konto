// Finds a company's accounting PDFs in a connected Google Drive: its folder
// (the one chosen on the connection, or a top-level folder named like the
// company) and every folder below it.

export interface DrivePdf {
  id: string;
  name: string;
  folder: string;
  modifiedTime: string | null;
  likely: boolean;
}

const MAX_FOLDERS = 300;
const MAX_DEPTH = 5;

/** Same name whatever the case, accents, spaces or punctuation. */
export function normaliseName(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** File names an accountant gives to year-end documents. */
export function looksLikeFiscalDocument(name: string): boolean {
  const n = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_.\-]+/g, ' ');
  return /bilan|(?<![a-z])comptes?\s*(annuels?|sociaux|de\s*resultat|resultat|20\d\d)|liasse|plaquette|(?<!\d)20(31|33|50|58|65|72)(?!\d)|fec(?![a-z])|proces\s*verbal|(?<![a-z])pv(?![a-z])|assemblee|(?<![a-z])ag[oe]?(?![a-z])|rapport\s*(de\s*|sur\s*les\s*)?(gestion|special|conventions)|affectation|approbation|etats?\s*financiers?/.test(n);
}

/** One Drive listing, all pages. null when Drive refused or the time ran out. */
async function driveList(token: string, params: Record<string, string>, deadline: number): Promise<any[] | null> {
  const out: any[] = [];
  let pageToken: string | null = null;
  do {
    const left = deadline - Date.now();
    if (left <= 200) return null;
    const p = new URLSearchParams({ pageSize: '200', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', ...params });
    if (pageToken) p.set('pageToken', pageToken);
    try {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files?${p}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(Math.min(left, 10_000)),
      });
      if (!res.ok) return null;
      const data: any = await res.json();
      out.push(...(data.files || []));
      pageToken = data.nextPageToken || null;
    } catch {
      return null;
    }
  } while (pageToken && out.length < 2000);
  return out;
}

const FOLDER = "mimeType='application/vnd.google-apps.folder' and trashed=false";
const inParents = (ids: string[]) => ids.map(id => `'${id}' in parents`).join(' or ');

/** The top-level Drive folder named like the company: null when none, 'error' when Drive did not answer. */
export async function findCompanyFolder(token: string, companyName: string, deadline: number): Promise<{ id: string; name: string } | null | 'error'> {
  const roots = await driveList(token, { q: `${FOLDER} and 'root' in parents`, fields: 'nextPageToken,files(id,name)' }, deadline);
  if (roots === null) return 'error';
  const wanted = normaliseName(companyName);
  return roots.find(f => normaliseName(f.name) === wanted) ?? null;
}

/**
 * Every PDF in a folder and below, with the path of the folder that holds it.
 * `partial` is true when a listing failed, time ran out or a limit was reached,
 * so the caller can say the list may be incomplete. null when nothing could be read.
 */
export async function listPdfsUnder(token: string, rootId: string, rootName: string, deadline: number): Promise<{ files: DrivePdf[]; partial: boolean } | null> {
  const paths = new Map<string, string>([[rootId, rootName]]);
  let partial = false;
  let level = [rootId];
  for (let depth = 0; level.length > 0; depth++) {
    if (depth >= MAX_DEPTH) { partial = true; break; }
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 30) {
      const subs = await driveList(token, { q: `${FOLDER} and (${inParents(level.slice(i, i + 30))})`, fields: 'nextPageToken,files(id,name,parents)' }, deadline);
      if (subs === null) {
        if (depth === 0) return null;
        partial = true;
        continue;
      }
      for (const f of subs) {
        if (paths.has(f.id)) continue;
        if (paths.size >= MAX_FOLDERS) { partial = true; break; }
        const parent = (f.parents || []).find((p: string) => paths.has(p));
        paths.set(f.id, `${parent ? paths.get(parent) : rootName} / ${f.name}`);
        next.push(f.id);
      }
    }
    level = next;
  }

  const ids = [...paths.keys()];
  const files: DrivePdf[] = [];
  let read = 0;
  for (let i = 0; i < ids.length; i += 30) {
    const pdfs = await driveList(token, {
      q: `mimeType='application/pdf' and trashed=false and (${inParents(ids.slice(i, i + 30))})`,
      fields: 'nextPageToken,files(id,name,parents,modifiedTime)',
    }, deadline);
    if (pdfs === null) { partial = true; continue; }
    read++;
    for (const f of pdfs) {
      const parent = (f.parents || []).find((p: string) => paths.has(p));
      files.push({ id: f.id, name: f.name, folder: parent ? paths.get(parent)! : rootName, modifiedTime: f.modifiedTime ?? null, likely: looksLikeFiscalDocument(f.name) });
    }
  }
  if (read === 0) return null;
  // Likely documents first, then the most recent
  files.sort((a, b) => Number(b.likely) - Number(a.likely) || (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? ''));
  return { files, partial };
}
