import { Github } from 'lucide-react';

const REPO_URL = 'https://github.com/angelstreet/konto';

/** Floating link to the source code, bottom right of every page, above the assistant button. */
export default function GitHubLink() {
  return (
    <a
      href={REPO_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="GitHub"
      title="GitHub"
      className="fixed right-5 bottom-[calc(140px+env(safe-area-inset-bottom))] md:right-6 md:bottom-[5.25rem] z-40 flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface text-muted shadow-lg transition-colors hover:text-accent-400"
    >
      <Github size={20} aria-hidden />
    </a>
  );
}
