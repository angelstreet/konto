import { useTranslation } from 'react-i18next';
import { Download, Github } from 'lucide-react';

export const REPO_URL = 'https://github.com/angelstreet/konto';
export const APK_URL = '/konto.apk';

const floating = 'flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface text-muted shadow-lg transition-colors hover:text-accent-400';

/**
 * Floating links to the Android app and the source code, bottom right of every desktop page, above the
 * assistant button. On mobile they live in the More menu (BottomNav drawer).
 */
export default function GitHubLink() {
  const { t } = useTranslation();
  return (
    <div className="hidden md:flex fixed right-6 bottom-[5.25rem] z-40 gap-2">
      {/* A plain anchor: a file to download, not a page of the app. */}
      <a href={APK_URL} download="konto.apk" aria-label={t('android_app')} title={t('android_app')} className={floating}>
        <Download size={20} aria-hidden />
      </a>
      <a href={REPO_URL} target="_blank" rel="noopener noreferrer" aria-label="GitHub" title="GitHub" className={floating}>
        <Github size={20} aria-hidden />
      </a>
    </div>
  );
}
