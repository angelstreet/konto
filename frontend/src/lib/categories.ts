export interface CategoryOptionLike {
  name: string;
  icon?: string | null;
  color?: string | null;
}

/**
 * Merge the category picker metadata with every category actually present on
 * the loaded transactions, so custom or overridden categories stay selectable
 * even when the metadata endpoint does not know about them.
 */
export function mergeCategoryOptions<T extends CategoryOptionLike>(
  base: T[],
  used: Array<string | null | undefined>,
): T[] {
  const out: T[] = [...base];
  const seen = new Set(out.map(c => c.name));
  for (const raw of used) {
    const name = String(raw ?? '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, icon: null, color: '#9ca3af' } as T);
  }
  return out;
}
