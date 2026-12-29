import { categoryIcon } from '../lib/icons';

interface Props {
  category: string | null | undefined;
  size?: number;
  /** Category colour, when the row shows one. Otherwise the icon takes the text colour. */
  color?: string;
}

export default function CategoryIcon({ category, size = 14, color }: Props) {
  const Icon = categoryIcon(category);
  return <Icon size={size} className="flex-shrink-0" style={color ? { color } : undefined} aria-hidden />;
}
