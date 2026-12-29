import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation } from 'react-router-dom';
import { useAssistant } from '../../AssistantContext';
import { PAGE_ICONS } from '../../lib/icons';
import AssistantPanel from './AssistantPanel';

const ChatIcon = PAGE_ICONS['/assistant'];

/** The assistant: a floating button on every page, and the chat panel it opens. */
export default function AssistantChat() {
  const { t } = useTranslation();
  const { open, setOpen } = useAssistant();
  // Mounted on first opening, then kept so a half-written message is not lost.
  const [opened, setOpened] = useState(false);
  useEffect(() => { if (open) setOpened(true); }, [open]);

  // On a phone the panel hides the page, so going back or to another page closes it.
  const { pathname } = useLocation();
  const previous = useRef(pathname);
  useEffect(() => {
    const from = previous.current;
    previous.current = pathname;
    // Not on the redirect from an old /assistant link, which is what opens the chat.
    if (from !== pathname && from !== '/assistant' && !window.matchMedia('(min-width: 768px)').matches) setOpen(false);
  }, [pathname, setOpen]);

  return (
    <>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          title={t('nav_assistant')} aria-label={t('nav_assistant')} aria-haspopup="dialog"
          className="fixed right-3 bottom-[calc(72px+env(safe-area-inset-bottom))] md:bottom-4 md:right-4 z-40 grid h-14 w-14 place-items-center rounded-full bg-accent-500 text-black shadow-lg transition-transform hover:scale-105"
        >
          <ChatIcon size={24} aria-hidden />
        </button>
      )}
      {(open || opened) && <AssistantPanel />}
    </>
  );
}

/** Old links to /assistant land on the dashboard with the chat open. */
export function OpenAssistant() {
  const { setOpen } = useAssistant();
  useEffect(() => { setOpen(true); }, [setOpen]);
  return <Navigate to="/" replace />;
}
