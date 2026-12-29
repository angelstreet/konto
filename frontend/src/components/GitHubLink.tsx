import { useLocation } from 'react-router-dom';
import { Github } from 'lucide-react';

const REPO_URL = 'https://github.com/angelstreet/konto';

/** Floating link to the source code, bottom right of every page. */
export default function GitHubLink() {
  // The assistant keeps its send button in that corner.
  if (useLocation().pathname === '/assistant') return null;

  return (
    <a
      href={REPO_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="GitHub"
      title="GitHub"
      className="fixed right-3 bottom-[calc(64px+env(safe-area-inset-bottom))] md:bottom-3 z-40 flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface text-muted shadow-lg transition-colors hover:text-accent-400"
    >
      <Github size={20} aria-hidden />
    </a>
  );
}
