import { Github } from 'lucide-react';

export const REPO_URL = 'https://github.com/angelstreet/konto';

/**
 * Floating link to the source code, bottom right of every desktop page, above the assistant button.
 * On mobile it lives in the More menu (BottomNav drawer).
 */
export default function GitHubLink() {
  return (
    <a
      href={REPO_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="GitHub"
      title="GitHub"
      className="hidden md:flex fixed right-6 bottom-[5.25rem] z-40 h-10 w-10 items-center justify-center rounded-full border border-border bg-surface text-muted shadow-lg transition-colors hover:text-accent-400"
    >
      <Github size={20} aria-hidden />
    </a>
  );
}
