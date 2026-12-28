import type { LucideIcon } from 'lucide-react';

interface Props<T extends string> {
  options: readonly { id: T; label: string; icon: LucideIcon }[];
  value: T;
  onChange: (id: T) => void;
}

/** Pill of icon buttons to switch between views of the same data. */
export default function SegmentedIcons<T extends string>({ options, value, onChange }: Props<T>) {
  return (
    <div className="flex p-[3px] rounded-full bg-black/25 border border-border flex-shrink-0">
      {options.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          onClick={() => onChange(id)}
          title={label}
          aria-label={label}
          aria-pressed={value === id}
          className={`w-8 sm:w-10 h-[30px] rounded-full grid place-items-center transition-colors ${
            value === id ? 'bg-white/10 text-accent-400' : 'text-muted hover:text-white'
          }`}
        >
          <Icon size={17} strokeWidth={1.6} />
        </button>
      ))}
    </div>
  );
}
