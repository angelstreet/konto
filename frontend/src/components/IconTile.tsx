import type { LucideIcon } from 'lucide-react';

/** Round accent tile that leads a card or a list row. */
export default function IconTile({ icon: Icon, small = false }: { icon: LucideIcon; small?: boolean }) {
  return (
    <span className={`icon-tile text-accent-400 ${small ? 'w-8 h-8' : 'w-10 h-10'}`}>
      <Icon size={small ? 16 : 20} aria-hidden />
    </span>
  );
}
