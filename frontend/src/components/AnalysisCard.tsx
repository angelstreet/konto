import { ReactNode } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import IconTile from './IconTile';

interface AnalysisCardProps {
  icon: LucideIcon;
  title: string;
  metric: string;
  subtitle?: string;
  to: string;
  hideAmount?: boolean;
  children?: ReactNode;
}

export default function AnalysisCard({ icon, title, metric, subtitle, to, hideAmount, children }: AnalysisCardProps) {
  const navigate = useNavigate();

  return (
    <div
      onClick={() => navigate(to)}
      className="group bg-surface rounded-xl border border-border p-5 hover:border-accent-500/50 transition-all cursor-pointer relative"
    >
      <ChevronRight size={18} className="absolute top-5 right-4 text-muted/70 group-hover:text-accent-400 transition-colors" aria-hidden />

      {/* Header */}
      <div className="flex items-center gap-3 mb-3">
        <IconTile icon={icon} />
        <span className="text-sm text-muted">{title}</span>
      </div>

      {/* Metric */}
      <div className="mb-1">
        <span className={`text-2xl font-bold text-white${hideAmount ? ' amount-masked' : ''}`}>{metric}</span>
      </div>
      {subtitle && <p className="text-xs text-muted mb-3">{subtitle}</p>}

      {/* Mini chart area */}
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}
