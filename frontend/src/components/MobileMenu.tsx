import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Lock } from 'lucide-react';
import { usePreferences } from '../PreferencesContext';
import { allPaths, isActive, mobileMenu, type NavChild, type NavLeaf } from '../lib/nav';

interface Section {
  kind: 'group' | 'subgroup';
  labelKey: string;
  icon?: NavLeaf['icon'];
  children: NavChild[];
}

/**
 * The mobile menu: direct links and collapsible sections, closed except the ones holding the current page.
 * Used by the "Plus" drawer and the More page.
 */
export default function MobileMenu({ onNavigate }: { onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { prefs } = usePreferences();
  const entries = mobileMenu(!!prefs?.hide_crypto);
  const holdsCurrent = (children: NavChild[]) => allPaths(children).some(p => isActive(p, pathname));

  const [open, setOpen] = useState(() => {
    const active = new Set<string>();
    for (const e of entries) {
      if (e.kind !== 'group' || !holdsCurrent(e.children)) continue;
      active.add(e.labelKey);
      for (const c of e.children) {
        if (c.kind === 'subgroup' && holdsCurrent(c.children)) active.add(c.labelKey);
      }
    }
    return active;
  });

  const toggle = (key: string) => setOpen(prev => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  const renderLeaf = (item: NavLeaf, depth: number) => {
    const active = isActive(item.path, pathname);
    return (
      <button
        key={item.path}
        onClick={() => { navigate(item.path); onNavigate?.(); }}
        disabled={item.disabled}
        aria-current={active ? 'page' : undefined}
        className={`w-full flex items-center gap-3 min-h-[44px] pr-4 text-left text-sm rounded ${depth === 0 ? 'pl-4' : depth === 1 ? 'pl-11' : 'pl-[3.75rem]'} ${
          item.disabled ? 'text-muted/30 cursor-not-allowed' : active ? 'text-accent-400 hover:bg-white/10' : 'text-muted hover:bg-white/10'
        }`}
      >
        {depth === 0 && <item.icon size={16} aria-hidden />}
        <span className="flex-1">{t(item.labelKey)}</span>
        {item.disabled && <Lock size={12} aria-hidden />}
      </button>
    );
  };

  const renderSection = (section: Section, depth: number) => {
    const isOpen = open.has(section.labelKey);
    return (
      <div key={section.labelKey}>
        <button
          onClick={() => toggle(section.labelKey)}
          aria-expanded={isOpen}
          className={`w-full flex items-center gap-3 min-h-[44px] pr-4 text-left text-sm rounded hover:bg-white/10 ${depth === 0 ? 'pl-4' : 'pl-11'} ${
            holdsCurrent(section.children) ? 'text-accent-400' : 'text-muted'
          }`}
        >
          {section.icon && <section.icon size={16} aria-hidden />}
          <span className="flex-1">{t(section.labelKey)}</span>
          <ChevronDown size={14} aria-hidden className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
        </button>
        {isOpen && section.children.map(c => (c.kind === 'leaf' ? renderLeaf(c, depth + 1) : renderSection(c, depth + 1)))}
      </div>
    );
  };

  return <>{entries.map(e => (e.kind === 'leaf' ? renderLeaf(e, 0) : renderSection(e, 0)))}</>;
}
