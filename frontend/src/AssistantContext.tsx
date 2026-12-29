import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { API } from './config';
import { invalidateAllApi, useAuthFetch } from './useApi';

export interface AssistantSettings {
  configured: boolean;
  demo?: boolean;
  provider?: string;
  model?: string | null;
  effort?: string | null;
  key_hint?: string;
}

export type FieldValue = string | number;

export interface Suggestion {
  id: string;
  kind: 'asset_update' | 'asset_create' | 'document_filing';
  asset_id?: number;
  asset_type?: string;
  asset_name?: string;
  company_id?: number;
  company_name?: string;
  filename?: string;
  changes: Record<string, FieldValue>;
  before: Record<string, FieldValue | null>;
  reason: string;
  /** What the user did with it. */
  outcome?: 'saved' | 'filed' | 'filed_other' | 'ignored';
  /** The PDF it was made for, so a later attachment is never filed in its place. */
  file?: File;
  /** What the user typed in the form, kept while they visit another page. */
  draft?: Record<string, string>;
  saving?: boolean;
}

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  suggestions: Suggestion[];
  /** The PDF that came with this message. */
  file?: File;
  error?: string;
  stopped?: boolean;
}

export type Activity = 'thinking' | 'reading' | 'preparing';
interface Pdf { file: File; data: string }
export type ApplyResult = { ok: true } | { ok: false; error: string; field?: string };

/** The server reads no more than this, and the request has a size limit. */
const MAX_MESSAGES = 30;
export const MAX_PDF_BYTES = 3 * 1024 * 1024;

interface AssistantState {
  open: boolean;
  setOpen: (open: boolean) => void;
  settings: AssistantSettings | null;
  settingsFailed: boolean;
  setSettings: (s: AssistantSettings) => void;
  reloadSettings: () => Promise<void>;
  messages: ChatMessage[];
  activity: Activity | null;
  pdf: Pdf | null;
  attach: (file: File) => Promise<boolean>;
  detach: () => void;
  send: (text: string) => void;
  retry: () => void;
  stop: () => void;
  reset: () => void;
  apply: (messageId: number, suggestion: Suggestion, changes: Record<string, FieldValue>) => Promise<ApplyResult>;
  ignore: (messageId: number, suggestionId: string) => void;
  edit: (messageId: number, suggestionId: string, draft: Record<string, string>) => void;
}

const AssistantContext = createContext<AssistantState | null>(null);

export function useAssistant(): AssistantState {
  const value = useContext(AssistantContext);
  if (!value) throw new Error('useAssistant must be used inside AssistantProvider');
  return value;
}

async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** The conversation as the server expects it, with what became of each suggestion. */
function toHistory(messages: ChatMessage[], attached: File | undefined) {
  let notes: string[] = [];
  return messages.map((m) => {
    if (m.role === 'assistant') {
      notes = m.suggestions.map((s) => {
        const what = s.kind === 'document_filing' ? 'document filing' : s.kind === 'asset_create' ? 'new asset' : `change to ${s.asset_name}`;
        const outcome = s.outcome === 'ignored' ? 'dismissed by the user' : s.outcome ? 'confirmed and saved by the user' : 'not answered yet';
        return `${what}: ${outcome}`;
      });
      return { role: m.role, text: m.text };
    }
    const text = notes.length ? `(App note, suggestions so far: ${notes.join('; ')})\n\n${m.text}` : m.text;
    notes = [];
    return { role: m.role, text, pdf: attached !== undefined && m.file === attached };
  }).slice(-MAX_MESSAGES);
}

/** Keeps the conversation while the user moves around the app. It is gone on logout or reload. */
export function AssistantProvider({ children }: { children: ReactNode }) {
  const authFetch = useAuthFetch();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<AssistantSettings | null>(null);
  const [settingsFailed, setSettingsFailed] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activity, setActivity] = useState<Activity | null>(null);
  const [pdf, setPdf] = useState<Pdf | null>(null);
  const running = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const saving = useRef(new Set<string>());

  const patch = useCallback((messageId: number, suggestionId: string, change: Partial<Suggestion>) => {
    setMessages((all) => all.map((m) => (m.id === messageId
      ? { ...m, suggestions: m.suggestions.map((s) => (s.id === suggestionId ? { ...s, ...change } : s)) } : m)));
  }, []);

  useEffect(() => () => running.current?.abort(), []);

  const reloadSettings = useCallback(async () => {
    setSettingsFailed(false);
    try {
      const res = await authFetch(`${API}/assistant/settings`);
      if (!res.ok) throw new Error();
      setSettings(await res.json());
    } catch { setSettingsFailed(true); }
  }, [authFetch]);

  const run = useCallback(async (history: ChatMessage[], attached: Pdf | null) => {
    const controller = new AbortController();
    running.current = controller;
    const id = nextId.current++;
    const update = (change: (m: ChatMessage) => ChatMessage) => {
      if (running.current === controller) setMessages((all) => all.map((m) => (m.id === id ? change(m) : m)));
    };
    setMessages([...history, { id, role: 'assistant', text: '', suggestions: [] }]);
    setActivity('thinking');
    let finished = false;
    const onEvent = (e: any) => {
      if (running.current !== controller) return;
      if (e.type === 'text') { update((m) => ({ ...m, text: m.text + e.text })); setActivity('thinking'); }
      if (e.type === 'tool') setActivity(String(e.name).startsWith('suggest_') ? 'preparing' : 'reading');
      if (e.type === 'suggestion') update((m) => ({ ...m, suggestions: [...m.suggestions, { ...e.suggestion, file: attached?.file }] }));
      if (e.type === 'error') { finished = true; update((m) => ({ ...m, error: e.error })); }
      if (e.type === 'done') finished = true;
    };
    try {
      const res = await authFetch(`${API}/assistant/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: toHistory(history, attached?.file), pdf: attached ? { name: attached.file.name, data: attached.data } : undefined }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        onEvent({ type: 'error', error: body.error || 'generic' });
      } else {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let pending = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          const lines = pending.split('\n');
          pending = lines.pop()!;
          for (const line of lines) if (line) onEvent(JSON.parse(line));
        }
        if (!finished) onEvent({ type: 'error', error: 'generic' });
      }
    } catch {
      update((m) => (controller.signal.aborted ? { ...m, stopped: true } : { ...m, error: 'generic' }));
    }
    if (running.current === controller) {
      running.current = null;
      setActivity(null);
    }
  }, [authFetch]);

  const value = useMemo<AssistantState>(() => ({
    open, setOpen, settings, settingsFailed, setSettings, reloadSettings, messages, activity, pdf,
    attach: async (file) => {
      if (file.size === 0 || file.size > MAX_PDF_BYTES || !(await file.slice(0, 5).text()).startsWith('%PDF-')) return false;
      setPdf({ file, data: await toBase64(file) });
      return true;
    },
    detach: () => setPdf(null),
    send: (text) => {
      if (running.current) return;
      const alreadyShown = messages.some((m) => m.file === pdf?.file);
      const message: ChatMessage = { id: nextId.current++, role: 'user', text, suggestions: [], file: alreadyShown ? undefined : pdf?.file };
      void run([...messages, message], pdf);
    },
    retry: () => {
      if (running.current || messages[messages.length - 1]?.role !== 'assistant') return;
      void run(messages.slice(0, -1), pdf);
    },
    stop: () => running.current?.abort(),
    reset: () => {
      const current = running.current;
      running.current = null;
      current?.abort();
      setMessages([]);
      setActivity(null);
      setPdf(null);
    },
    apply: async (messageId, s, changes) => {
      const settle = (outcome: Suggestion['outcome']): ApplyResult => {
        patch(messageId, s.id, { outcome });
        invalidateAllApi();
        return { ok: true };
      };
      if (saving.current.has(s.id)) return { ok: false, error: 'generic' };
      saving.current.add(s.id);
      patch(messageId, s.id, { saving: true });
      try {
        if (s.kind === 'document_filing') {
          if (!s.file) return { ok: false, error: 'generic' };
          const form = new FormData();
          form.append('file', s.file);
          form.append('company_id', String(s.company_id));
          const res = await authFetch(`${API}/fiscal/documents/upload`, { method: 'POST', body: form });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) return { ok: false, error: body.code ? `fiscal:${body.code}` : 'generic' };
          return settle(Number(body.document?.company_id) === s.company_id ? 'filed' : 'filed_other');
        }
        const before = Object.fromEntries(Object.keys(changes).map((f) => [f, s.before[f] ?? null]));
        const res = await authFetch(`${API}/assistant/actions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: s.kind, asset_id: s.asset_id, asset_type: s.asset_type, changes, before }),
        });
        if (res.ok) return settle('saved');
        const body = await res.json().catch(() => ({}));
        return { ok: false, error: res.status === 409 || res.status === 404 ? 'conflict' : body.field ? 'field' : 'generic', field: body.field };
      } catch {
        return { ok: false, error: 'generic' };
      } finally {
        saving.current.delete(s.id);
        patch(messageId, s.id, { saving: false });
      }
    },
    ignore: (messageId, suggestionId) => patch(messageId, suggestionId, { outcome: 'ignored' }),
    edit: (messageId, suggestionId, draft) => patch(messageId, suggestionId, { draft }),
  }), [open, settings, settingsFailed, reloadSettings, messages, activity, pdf, run, patch, authFetch]);

  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}
