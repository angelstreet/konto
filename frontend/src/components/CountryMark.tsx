import { Globe } from 'lucide-react';

/** Country code in a small frame, or a globe for the whole world. Flags are emoji, and Windows does not draw them. */
export default function CountryMark({ code }: { code: string }) {
  if (code === 'WORLD') return <Globe size={16} className="w-6 flex-shrink-0" aria-hidden />;
  return (
    <span
      aria-hidden
      className="w-6 h-4 grid place-items-center flex-shrink-0 rounded border border-current text-[10px] leading-none font-semibold opacity-70"
    >
      {code}
    </span>
  );
}
