import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowDown, ArrowUp, FileText, Plus, RotateCcw, Settings, Square, SquarePen, X } from 'lucide-react';
import { PAGE_ICONS } from '../../lib/icons';
import AiProviderSettings from '../AiProviderSettings';
import AssistantText from '../AssistantText';
import SuggestionCard from '../SuggestionCard';
import { useAssistant } from '../../AssistantContext';

const PageIcon = PAGE_ICONS['/assistant'];

const ROUND = 'w-11 h-11 grid place-items-center rounded-full flex-shrink-0';
const ICON_BUTTON = `${ROUND} text-muted hover:text-white hover:bg-surface-hover disabled:opacity-40`;
const CHIP = 'min-h-[44px] px-4 rounded-full border border-border bg-surface text-sm whitespace-nowrap flex-shrink-0 hover:bg-surface-hover';
const BUBBLE = 'w-fit max-w-[88%] md:max-w-[80%] rounded-[20px] px-4 py-3 text-sm';

const DEMO_OPENING = [1, 3];
/** The demo opens on an example conversation, once: a new conversation then starts empty. */
let demoOpened = false;

export default function AssistantPanel() {
  const { t } = useTranslation();
  const { open, setOpen, settings, messages, activity, pdf, attach, detach, send, retry, stop, reset } = useAssistant();
  const [draft, setDraft] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [pdfError, setPdfError] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);

  const demo = !!settings?.demo;
  const ready = demo || (!!settings?.configured && !!settings.model);
  const asked = messages.filter((m) => m.role === 'user').map((m) => m.text);

  useEffect(() => {
    if (!demo || demoOpened || activity) return;
    if (asked.length < DEMO_OPENING.length) send(t(`assistant_example_${DEMO_OPENING[asked.length]}`));
    else demoOpened = true;
  }, [demo, activity, asked.length, send, t]);

  // Follow the answer as it grows, unless the user scrolled up to read.
  const toEnd = () => { if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight; };
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    follow.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 120;
    setAtEnd(follow.current);
  };
  useEffect(() => {
    if (messages.length && follow.current) toEnd();
  }, [messages, activity, open]);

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

  const examples = [1, 2, 3].map((n) => t(`assistant_example_${n}`));
  const chips = messages.length === 0 ? examples : demo && !activity ? examples.filter((q) => !asked.includes(q)) : [];

  return (
    <section
      role="dialog" aria-label={t('nav_assistant')}
      onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
      className={`${open ? 'flex' : 'hidden'} fixed z-[55] flex-col bg-background inset-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:inset-auto md:right-4 md:bottom-4 md:w-[28rem] md:h-[min(44rem,calc(100dvh-2rem))] md:p-0 md:border md:border-border md:rounded-2xl md:shadow-2xl md:overflow-hidden`}
    >
    <div ref={scroller} onScroll={onScroll} className="flex-1 min-h-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
    <div className="flex flex-col min-h-full px-3">
      <header className="sticky top-0 z-20 pt-3 pb-6 grid grid-cols-[1fr_auto_1fr] items-center pointer-events-none">
        <div aria-hidden="true" className="absolute inset-0 -z-10 backdrop-blur-md [mask-image:linear-gradient(#000_60%,transparent)]" />
        <div className="col-start-2 flex items-center gap-2.5 h-11 pl-1.5 pr-4 rounded-full border border-border bg-surface pointer-events-auto">
          <span className="icon-tile w-8 h-8 text-accent-400"><PageIcon size={16} /></span>
          <h2 className="text-sm font-semibold whitespace-nowrap">{t('nav_assistant')}</h2>
        </div>
        <div className="flex justify-end pointer-events-auto">
        {(settings?.configured || demo) && (
          <>
            {messages.length > 0 && (
              <button onClick={reset} className={ICON_BUTTON} title={t('assistant_new_chat')} aria-label={t('assistant_new_chat')}><SquarePen size={18} /></button>
            )}
            {!demo && (
              <button onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings} className={ICON_BUTTON} title={t('assistant_settings')} aria-label={t('assistant_settings')}>
                <Settings size={18} />
              </button>
            )}
          </>
        )}
          <button onClick={() => setOpen(false)} className={ICON_BUTTON} title={t('assistant_close')} aria-label={t('assistant_close')}><X size={18} /></button>
        </div>
      </header>

      {!settings?.configured && !demo ? (
        <div className="card p-6 w-full max-w-md mx-auto my-auto">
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
            <div className="my-auto py-8 text-center">
              <span className="icon-tile w-14 h-14 text-accent-400 mx-auto mb-4"><PageIcon size={26} /></span>
              <h2 className="text-xl font-semibold mb-2 text-balance">{t('assistant_intro')}</h2>
              <p className="text-sm text-muted max-w-sm mx-auto text-balance">{t('assistant_intro_hint')}</p>
            </div>
          )}

          {/* A short conversation sits just above the message box, as in any messaging app. */}
          <div role="log" className={messages.length ? 'mt-auto space-y-4' : ''}>
            {messages.map((m) => (m.role === 'user' ? (
              <div key={m.id} className={`${BUBBLE} ml-auto rounded-br-md bg-border whitespace-pre-wrap break-words`}>
                {m.file && <p className="flex items-center gap-2 text-xs text-muted mb-2"><FileText size={14} className="flex-shrink-0" />{m.file.name}</p>}
                {m.text}
              </div>
            ) : (
              <div key={m.id} className="space-y-2">
                {m.text.trim() && <div className={`${BUBBLE} rounded-bl-md bg-surface border border-border`}><AssistantText text={m.text} /></div>}
                {m.suggestions.map((s) => <SuggestionCard key={s.id} messageId={m.id} suggestion={s} />)}
                {m === last && activity && (
                  <div role="status" className={`${BUBBLE} rounded-bl-md bg-surface border border-border flex items-center gap-3 text-muted`}>
                    <span className="flex gap-1" aria-hidden="true">
                      {[0, 150, 300].map((delay) => <span key={delay} style={{ animationDelay: `${delay}ms` }} className="w-1.5 h-1.5 rounded-full bg-muted motion-safe:animate-pulse" />)}
                    </span>
                    {t(`assistant_${activity}`)}
                  </div>
                )}
                {m.stopped && <p className="px-4 text-sm text-muted">{t('assistant_stopped')}</p>}
                {m.error && (
                  <div role="alert" className="px-4 flex items-start gap-2 text-sm text-red-400">
                    <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />
                    {t(`assistant_error_${m.error}`, { defaultValue: t('assistant_error_generic') })}
                  </div>
                )}
                {m === last && !activity && (m.error || m.stopped) && (
                  <button onClick={retry} className={`${CHIP} flex items-center gap-2`}>
                    <RotateCcw size={16} />{t('assistant_retry')}
                  </button>
                )}
              </div>
            )))}
          </div>

          {ready && (
            <div className="sticky z-10 bottom-0 pt-6 pb-3 bg-gradient-to-t from-background from-80% to-transparent">
              {!atEnd && messages.length > 0 && (
                <button
                  type="button" onClick={toEnd}
                  className={`${ROUND} absolute -top-8 left-1/2 -translate-x-1/2 bg-surface border border-border hover:bg-surface-hover`}
                  title={t('assistant_latest')} aria-label={t('assistant_latest')}
                ><ArrowDown size={18} /></button>
              )}
              {chips.length > 0 && (
                <div className={`flex gap-2 mb-3 overflow-x-auto scrollbar-none md:flex-wrap ${messages.length ? '' : 'md:justify-center'}`}>
                  {chips.map((q) => <button key={q} onClick={() => submit(q)} className={CHIP}>{q}</button>)}
                </div>
              )}
              {pdfError && <p role="alert" className="flex items-center gap-2 text-sm text-red-400 mb-2"><AlertTriangle size={16} className="flex-shrink-0" />{t('assistant_error_invalid_pdf')}</p>}
              <form
                onSubmit={(e) => { e.preventDefault(); submit(draft); }}
                className="bg-surface border border-border rounded-[28px] p-1.5 focus-within:border-muted"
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
                  {!demo && <button type="button" onClick={() => fileInput.current?.click()} disabled={!!activity} className={ICON_BUTTON} title={t('assistant_attach')} aria-label={t('assistant_attach')}><Plus size={20} /></button>}
                  <textarea
                    ref={textArea} rows={1} value={draft} maxLength={10000}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(draft); } }}
                    placeholder={t('assistant_placeholder')} aria-label={t('assistant_placeholder')}
                    className="flex-1 min-w-0 min-h-[44px] resize-none bg-transparent px-3 py-2.5 text-base md:text-sm focus:outline-none"
                  />
                  {activity
                    ? <button type="button" onClick={stop} className={`${ROUND} bg-white text-black`} title={t('assistant_stop')} aria-label={t('assistant_stop')}><Square size={16} /></button>
                    : <button type="submit" disabled={!draft.trim()} className={`${ROUND} bg-accent-500 text-black disabled:bg-surface-hover disabled:text-muted`} title={t('assistant_send')} aria-label={t('assistant_send')}><ArrowUp size={18} /></button>}
                </div>
              </form>
              {demo && <p className="mt-2 text-xs text-muted text-center text-balance">{t('assistant_demo_hint')}</p>}
            </div>
          )}
        </>
      )}
    </div>
    </div>
    </section>
  );
}
