import { Globe } from 'lucide-react';

/** Country code in a small frame, or a globe for the whole world. Flags are emoji, and Windows does not draw them.
 *  Pass `label` when no text next to it names the country. */
export default function CountryMark({ code, label }: { code: string; label?: string }) {
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true };
  if (code === 'WORLD') return <Globe size={16} className="w-6 flex-shrink-0" {...a11y} />;
  return (
    <span
      {...a11y}
      className="w-6 h-4 grid place-items-center flex-shrink-0 rounded border border-current text-[10px] leading-none font-semibold opacity-70"
    >
      {code}
    </span>
  );
}
