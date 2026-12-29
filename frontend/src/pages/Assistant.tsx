import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowUp, FileText, Loader2, Paperclip, RotateCcw, Settings, Square, SquarePen, X } from 'lucide-react';
import { PAGE_ICONS } from '../lib/icons';
import AiProviderSettings from '../components/AiProviderSettings';
import AssistantText from '../components/AssistantText';
import SuggestionCard from '../components/SuggestionCard';
import { useAssistant } from '../AssistantContext';

const PageIcon = PAGE_ICONS['/assistant'];

const ICON_BUTTON = 'w-11 h-11 grid place-items-center rounded-lg text-muted hover:text-white hover:bg-surface-hover flex-shrink-0';

const DEMO_OPENING = [1, 3];
/** The demo opens on an example conversation, once: a new conversation then starts empty. */
let demoOpened = false;

export default function Assistant() {
  const { t } = useTranslation();
  const { settings, messages, activity, pdf, attach, detach, send, retry, stop, reset } = useAssistant();
  const [draft, setDraft] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [pdfError, setPdfError] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);

  const demo = !!settings?.demo;
  const ready = demo || (!!settings?.configured && !!settings.model);
  const asked = messages.filter((m) => m.role === 'user').map((m) => m.text);

  useEffect(() => {
    if (!demo || demoOpened || activity) return;
    if (asked.length < DEMO_OPENING.length) send(t(`assistant_example_${DEMO_OPENING[asked.length]}`));
    else demoOpened = true;
  }, [demo, activity, asked.length, send, t]);

  // Follow the answer as it grows, unless the user scrolled up to read.
  useEffect(() => {
    const onScroll = () => { follow.current = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120; };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    if (messages.length && follow.current) window.scrollTo(0, document.documentElement.scrollHeight);
  }, [messages, activity]);

  useEffect(() => {
    const el = textArea.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  const submit = (text: string) => {
    if (!text.trim() || activity) return;
    follow.current = true;
    send(text.trim());
    setDraft('');
  };

  const last = messages[messages.length - 1];

  return (
    <div className="max-w-[45rem] mx-auto">
      <div className="flex items-center justify-between gap-2 mb-4 h-11">
        <h1 className="text-xl font-semibold whitespace-nowrap">{t('nav_assistant')}</h1>
        {(settings?.configured || demo) && (
          <div className="flex items-center">
            {messages.length > 0 && (
              <button onClick={reset} className={ICON_BUTTON} title={t('assistant_new_chat')} aria-label={t('assistant_new_chat')}><SquarePen size={18} /></button>
            )}
            {!demo && (
              <button onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings} className={ICON_BUTTON} title={t('assistant_settings')} aria-label={t('assistant_settings')}>
                <Settings size={18} />
              </button>
            )}
          </div>
        )}
      </div>

      {demo && <p className="text-sm text-muted mb-6">{t('assistant_demo')} {t('assistant_demo_hint')}</p>}

      {!settings?.configured && !demo ? (
        <div className="card p-6 max-w-md mx-auto mt-8">
          <span className="icon-tile w-11 h-11 text-accent-400 mb-4"><PageIcon size={20} /></span>
          <h2 className="text-lg font-semibold mb-1">{t('assistant_connect_title')}</h2>
          <p className="text-sm text-muted mb-6">{t('assistant_connect_hint')}</p>
          <AiProviderSettings />
        </div>
      ) : (
        <>
          {!demo && (showSettings || !settings?.model) && (
            <div className="card p-5 mb-6">
              {!settings?.model && <p className="text-sm mb-4">{t('assistant_pick_model_first')}</p>}
              <AiProviderSettings />
            </div>
          )}

          {ready && messages.length === 0 && (
            <div className="py-10 text-center">
              <h2 className="text-lg font-semibold mb-1">{t('assistant_intro')}</h2>
              <p className="text-sm text-muted mb-6 max-w-sm mx-auto">{t('assistant_intro_hint')}</p>
              <div className="flex flex-col items-center gap-2">
                {[1, 2, 3].map((n) => (
                  <button key={n} onClick={() => submit(t(`assistant_example_${n}`))} className="min-h-[44px] px-4 py-2 rounded-lg border border-border text-sm hover:bg-surface-hover">
                    {t(`assistant_example_${n}`)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-6">
            {messages.map((m) => (m.role === 'user' ? (
              <div key={m.id} className="ml-auto w-fit max-w-[85%] bg-surface border border-border rounded-xl px-4 py-3 text-sm whitespace-pre-wrap break-words">
                {m.file && <p className="flex items-center gap-2 text-xs text-muted mb-2"><FileText size={14} className="flex-shrink-0" />{m.file.name}</p>}
                {m.text}
              </div>
            ) : (
              <div key={m.id} className="space-y-4">
                {m.text.trim() && <AssistantText text={m.text} />}
                {m.suggestions.map((s) => <SuggestionCard key={s.id} messageId={m.id} suggestion={s} />)}
                {m === last && activity && (
                  <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 size={16} className="animate-spin" />{t(`assistant_${activity}`)}</p>
                )}
                {m.stopped && <p className="text-sm text-muted">{t('assistant_stopped')}</p>}
                {m.error && (
                  <div role="alert" className="flex items-start gap-2 text-sm text-red-400">
                    <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />
                    {t(`assistant_error_${m.error}`, { defaultValue: t('assistant_error_generic') })}
                  </div>
                )}
                {m === last && !activity && (m.error || m.stopped) && (
                  <button onClick={retry} className="min-h-[44px] px-4 flex items-center gap-2 rounded-lg border border-border text-sm hover:bg-surface-hover">
                    <RotateCcw size={16} />{t('assistant_retry')}
                  </button>
                )}
              </div>
            )))}
          </div>

          {demo && !activity && messages.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-6">
              {[1, 2, 3].map((n) => t(`assistant_example_${n}`)).filter((q) => !asked.includes(q)).map((q) => (
                <button key={q} onClick={() => submit(q)} className="min-h-[44px] px-4 py-2 rounded-lg border border-border text-sm hover:bg-surface-hover">{q}</button>
              ))}
            </div>
          )}

          {ready && (
            <div className="sticky bottom-[calc(57px+env(safe-area-inset-bottom))] md:bottom-0 bg-background pt-4 pb-3 md:pb-6 mt-4">
              {pdfError && <p role="alert" className="flex items-center gap-2 text-sm text-red-400 mb-2"><AlertTriangle size={16} className="flex-shrink-0" />{t('assistant_error_invalid_pdf')}</p>}
              <form
                onSubmit={(e) => { e.preventDefault(); submit(draft); }}
                className="bg-surface border border-border rounded-xl p-1.5 focus-within:border-muted"
              >
                {pdf && (
                  <div className="flex items-center gap-2 pl-3 text-sm">
                    <FileText size={16} className="text-muted flex-shrink-0" />
                    <span className="truncate" title={pdf.file.name}>{pdf.file.name}</span>
                    <button type="button" onClick={detach} disabled={!!activity} className={`${ICON_BUTTON} ml-auto`} title={t('assistant_remove_pdf')} aria-label={t('assistant_remove_pdf')}><X size={16} /></button>
                  </div>
                )}
                <div className="flex items-end gap-1">
                  <input
                    ref={fileInput} type="file" accept="application/pdf" className="hidden" tabIndex={-1}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) setPdfError(!(await attach(file)));
                    }}
                  />
                  {!demo && <button type="button" onClick={() => fileInput.current?.click()} disabled={!!activity} className={ICON_BUTTON} title={t('assistant_attach')} aria-label={t('assistant_attach')}><Paperclip size={18} /></button>}
                  <textarea
                    ref={textArea} rows={1} value={draft} maxLength={10000}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(draft); } }}
                    placeholder={t('assistant_placeholder')} aria-label={t('assistant_placeholder')}
                    className="flex-1 min-w-0 min-h-[44px] resize-none bg-transparent px-2 py-2.5 text-base md:text-sm focus:outline-none"
                  />
                  {activity
                    ? <button type="button" onClick={stop} className="w-11 h-11 grid place-items-center rounded-lg border border-border flex-shrink-0" title={t('assistant_stop')} aria-label={t('assistant_stop')}><Square size={16} /></button>
                    : <button type="submit" disabled={!draft.trim()} className="w-11 h-11 grid place-items-center rounded-lg bg-accent-500 text-black disabled:opacity-40 flex-shrink-0" title={t('assistant_send')} aria-label={t('assistant_send')}><ArrowUp size={18} /></button>}
                </div>
              </form>
            </div>
          )}
        </>
      )}
    </div>
  );
}
