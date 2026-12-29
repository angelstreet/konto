export const INPUT = 'w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-accent-500 [color-scheme:dark]';
export const PRIMARY = 'pill bg-accent-500 border-accent-500 text-black hover:bg-accent-400 justify-center';

/** A typed amount, with a comma or a dot; null when left empty or unreadable. */
export const parseAmount = (value: string) => {
  const n = Number(value.replace(/\s/g, '').replace(',', '.'));
  return value.trim() && Number.isFinite(n) ? n : null;
};
