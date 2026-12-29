import { API } from '../config';
import { useEffect, useRef, useState } from 'react';
import { Printer, ExternalLink, FileSpreadsheet, Check, ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuthFetch } from '../useApi';
import { useFilter } from '../FilterContext';
import { usePreferences } from '../PreferencesContext';
import { companyOptionLabel } from '../lib/company';
import { HOLDING_ICONS, SCOPE_ICONS } from '../lib/icons';

const CATEGORIES = [
  { key: 'bank', label: 'Comptes bancaires', icon: HOLDING_ICONS.checking },
  { key: 'immobilier', label: 'Immobilier', icon: HOLDING_ICONS.real_estate },
  { key: 'crypto', label: 'Crypto', icon: HOLDING_ICONS.crypto },
  { key: 'stocks', label: 'Actions & Fonds', icon: HOLDING_ICONS.investment },
];

interface ReportSection {
  title: string;
  items: { name: string; value: number }[];
  total: number;
}
type ReportPayload = { sections: ReportSection[]; grandTotal: number; generatedAt: string; id?: number; createdAt?: string };

export default function Report() {
  // Amounts are stored in EUR; show them in the user's display currency.
  const { formatCurrency } = usePreferences();
  const navigate = useNavigate();
  const authFetch = useAuthFetch();
  const { companies } = useFilter();
  const [selected, setSelected] = useState<Set<string>>(new Set(['bank', 'immobilier', 'crypto', 'stocks']));
  const [selectedScopes, setSelectedScopes] = useState<Set<string>>(() => {
    const s = new Set(['personal', 'pro']);
    return s;
  });
  // Add company IDs to scope selection after they load
  const [companiesAdded, setCompaniesAdded] = useState(false);
  if (companies.length > 0 && !companiesAdded) {
    setCompaniesAdded(true);
    setSelectedScopes(prev => {
      const next = new Set(prev);
      companies.forEach(c => next.add(`company_${c.id}`));
      return next;
    });
  }

  const [report, setReport] = useState<ReportPayload | null>(null);
  const [lastReport, setLastReport] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const printRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    authFetch(`${API}/report/patrimoine/last`)
      .then(r => r.json())
      .then(d => {
        const last = d?.report || null;
        setLastReport(last);
        if (last) setReport(prev => prev || last);
      })
      .catch(() => {});
  }, [authFetch]);

  const toggleCategory = (key: string) => {
    setSelected(prev => {
      if (prev.has(key) && prev.size === 1) return prev;
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const toggleAll = () => {
    if (selected.size === CATEGORIES.length) setSelected(new Set([CATEGORIES[0].key]));
    else setSelected(new Set(CATEGORIES.map(c => c.key)));
  };

  const toggleScope = (key: string) => {
    setSelectedScopes(prev => {
      if (prev.has(key) && prev.size === 1) return prev;
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const toggleAllScopes = () => {
    const allScopes = ['personal', 'pro', ...companies.map(c => `company_${c.id}`)];
    if (selectedScopes.size === allScopes.length) setSelectedScopes(new Set([allScopes[0]]));
    else setSelectedScopes(new Set(allScopes));
  };

  const generate = () => {
    if (selected.size === 0 || selectedScopes.size === 0) return;
    setLoading(true);
    const scopeParams = Array.from(selectedScopes).join(',');
    authFetch(`${API}/report/patrimoine?categories=${Array.from(selected).join(',')}&scopes=${scopeParams}`)
      .then(r => r.json())
      .then(d => {
        if (!Array.isArray(d?.sections)) return;
        setReport(d);
        setLastReport({ ...d, createdAt: d.generatedAt });
      })
      .finally(() => setLoading(false));
  };

  const openLastInNewTab = async () => {
    const w = window.open('', '_blank');
    if (!w) return;
    try {
      const res = await authFetch(`${API}/report/patrimoine/last/html`);
      if (!res.ok) throw new Error('Unable to open report');
      const html = await res.text();
      w.document.open();
      w.document.write(html);
      w.document.close();
    } catch {
      w.close();
    }
  };

  const handlePrint = () => {
    if (!printRef.current) return;
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(`
      <html><head><title>Déclaration de patrimoine - Konto</title>
      <style>
        body { font-family: -apple-system, sans-serif; padding: 40px; color: #111; }
        h1 { font-size: 22px; margin-bottom: 4px; }
        h2 { font-size: 16px; margin-top: 24px; border-bottom: 1px solid #ddd; padding-bottom: 4px; }
        .date { color: #888; font-size: 12px; margin-bottom: 24px; }
        table { width: 100%; border-collapse: collapse; margin-top: 8px; }
        td { padding: 6px 8px; border-bottom: 1px solid #eee; font-size: 13px; }
        .right { text-align: right; }
        .total-row td { font-weight: bold; border-top: 2px solid #333; }
        .grand-total { margin-top: 24px; font-size: 18px; font-weight: bold; text-align: right; }
      </style></head><body>
      <h1>Déclaration de patrimoine</h1>
      <div class="date">Généré le ${new Date().toLocaleDateString('fr-FR')} par Konto</div>
      ${report?.sections.map(s => `
        <h2>${s.title}</h2>
        <table>
          ${s.items.map(i => `<tr><td>${i.name}</td><td class="right">${formatCurrency(i.value)}</td></tr>`).join('')}
          <tr class="total-row"><td>Total ${s.title}</td><td class="right">${formatCurrency(s.total)}</td></tr>
        </table>
      `).join('')}
      <div class="grand-total">Total patrimoine : ${formatCurrency(report?.grandTotal || 0)}</div>
      </body></html>
    `);
    w.document.close();
    w.print();
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <div className="flex items-center gap-2 min-w-0">
          <button onClick={() => navigate('/more')} className="md:hidden text-muted hover:text-white transition-colors p-1 -ml-1 flex-shrink-0">
            <ArrowLeft size={20} />
          </button>
          <h1 className="text-xl font-semibold flex items-center gap-2 whitespace-nowrap">
            <FileSpreadsheet size={20} />
            Rapport de patrimoine
          </h1>
        </div>
      </div>

      {lastReport && (
        <div className="bg-surface rounded-xl border border-border p-4 mb-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">Dernier rapport généré</h3>
              <p className="text-xs text-muted mt-0.5">
                {new Date(lastReport.createdAt || lastReport.generatedAt).toLocaleString('fr-FR')} • {formatCurrency(lastReport.grandTotal)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={openLastInNewTab}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border text-xs text-muted hover:text-white hover:border-border/80 transition-colors"
              >
                <ExternalLink size={14} />
                Ouvrir
              </button>
              <button
                onClick={handlePrint}
                disabled={!report}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-accent-500/20 text-accent-400 text-xs hover:bg-accent-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <Printer size={14} />
                Imprimer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Category selection */}
      <div className="bg-surface rounded-xl border border-border p-4 mb-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-medium text-muted">Catégories à inclure</h3>
          <button onClick={toggleAll} className="text-xs text-accent-400 hover:text-accent-300 py-2 min-h-[32px]">
            {selected.size === CATEGORIES.length ? 'Réduire' : 'Tout sélectionner'}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {CATEGORIES.map(cat => (
            <button
              key={cat.key}
              onClick={() => toggleCategory(cat.key)}
              className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-sm transition-colors min-h-[44px] ${
                selected.has(cat.key)
                  ? 'border-accent-500/50 bg-accent-500/10 text-accent-400'
                  : 'border-border text-muted hover:border-border/80'
              }`}
            >
              <cat.icon size={16} className="flex-shrink-0" aria-hidden />
              <span className="flex-1 text-left">{cat.label}</span>
              {selected.has(cat.key) && <Check size={14} />}
            </button>
          ))}
        </div>
        {/* Scope selection */}
        <div className="mt-4 pt-4 border-t border-border">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-medium text-muted">Périmètre</h3>
            <button onClick={toggleAllScopes} className="text-xs text-accent-400 hover:text-accent-300 py-2 min-h-[32px]">
              {selectedScopes.size === 2 + companies.length ? 'Réduire' : 'Tout sélectionner'}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => toggleScope('personal')}
              className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-sm transition-colors min-h-[44px] ${
                selectedScopes.has('personal')
                  ? 'border-accent-500/50 bg-accent-500/10 text-accent-400'
                  : 'border-border text-muted hover:border-border/80'
              }`}
            >
              <SCOPE_ICONS.personal size={16} className="flex-shrink-0" aria-hidden />
              <span className="flex-1 text-left">Personnel</span>
              {selectedScopes.has('personal') && <Check size={14} />}
            </button>
            <button
              onClick={() => toggleScope('pro')}
              className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-sm transition-colors min-h-[44px] ${
                selectedScopes.has('pro')
                  ? 'border-accent-500/50 bg-accent-500/10 text-accent-400'
                  : 'border-border text-muted hover:border-border/80'
              }`}
            >
              <SCOPE_ICONS.pro size={16} className="flex-shrink-0" aria-hidden />
              <span className="flex-1 text-left">Professionnel</span>
              {selectedScopes.has('pro') && <Check size={14} />}
            </button>
            {companies.map(c => (
              <button
                key={c.id}
                onClick={() => toggleScope(`company_${c.id}`)}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-sm transition-colors min-h-[44px] ${
                  selectedScopes.has(`company_${c.id}`)
                    ? 'border-accent-500/50 bg-accent-500/10 text-accent-400'
                    : 'border-border text-muted hover:border-border/80'
                }`}
              >
                <SCOPE_ICONS.company size={16} className="flex-shrink-0" aria-hidden />
                <span className="flex-1 text-left truncate">{companyOptionLabel(c)}</span>
                {selectedScopes.has(`company_${c.id}`) && <Check size={14} />}
              </button>
            ))}
          </div>
        </div>

        <button
          onClick={generate}
          disabled={selected.size === 0 || selectedScopes.size === 0 || loading}
          className="mt-4 w-full py-2.5 rounded-lg bg-accent-500 text-black font-medium text-sm hover:bg-accent-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {loading ? (lastReport ? 'Régénération...' : 'Génération...') : (lastReport ? 'Régénérer le rapport' : 'Générer mon rapport')}
        </button>
        {lastReport && (
          <p className="mt-2 text-xs text-muted text-center">
            Dernière génération: {new Date(lastReport.createdAt || lastReport.generatedAt).toLocaleString('fr-FR')}
          </p>
        )}
      </div>

      {/* Report preview */}
      {report && (
        <div ref={printRef}>
          <div className="bg-surface rounded-xl border border-border p-4 mb-4">
            <div className="mb-4">
              <div>
                <h2 className="text-lg font-semibold">Déclaration de patrimoine</h2>
                <p className="text-xs text-muted">Généré le {new Date(report.generatedAt).toLocaleDateString('fr-FR')}</p>
              </div>
            </div>

            {report.sections.map(section => (
              <div key={section.title} className="mb-4">
                <h3 className="text-sm font-medium text-muted uppercase tracking-wide border-b border-border pb-1 mb-2">
                  {section.title}
                </h3>
                <div className="space-y-1">
                  {section.items.map((item, i) => (
                    <div key={i} className="flex items-center justify-between text-sm px-1">
                      <span>{item.name}</span>
                      <span className={item.value >= 0 ? 'text-accent-400' : 'text-red-400'}>{formatCurrency(item.value)}</span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between text-sm font-semibold px-1 pt-1 border-t border-border/50">
                    <span>Total {section.title}</span>
                    <span className="text-accent-400">{formatCurrency(section.total)}</span>
                  </div>
                </div>
              </div>
            ))}

            <div className="flex items-center justify-between pt-3 border-t-2 border-accent-500/30">
              <span className="text-lg font-bold">Total patrimoine</span>
              <span className="text-lg font-bold text-accent-400">{formatCurrency(report.grandTotal)}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
