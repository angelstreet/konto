import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** A panel from the bottom on phones, centred on larger screens. */
export default function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={title}
        className="relative w-full sm:max-w-md max-h-[85dvh] overflow-y-auto bg-surface border border-border rounded-t-[20px] sm:rounded-[20px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2 className="text-base font-semibold min-w-0 break-words">{title}</h2>
          <button onClick={onClose} aria-label={t('close')} className="icon-btn -mr-2 -my-2"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
