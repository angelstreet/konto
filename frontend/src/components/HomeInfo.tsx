import i18n from '../i18n/i18n';

// Signed-out visitors have no saved language yet, so follow the browser.
const homeT = () => i18n.getFixedT(navigator.language.toLowerCase().startsWith('fr') ? 'fr' : 'en');

export function HomeIntro() {
  return <p className="text-muted text-sm mb-3">{homeT()('home_intro')}</p>;
}

/** Google's app review reads the home page: it must say what Konto does and how it uses Drive. */
export function HomeInfo() {
  const t = homeT();
  return (
    <>
      <section className="mt-8 text-left text-sm text-muted">
        <h2 className="text-white font-semibold mb-2">{t('home_features_title')}</h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>{t('home_feature_accounts')}</li>
          <li>{t('home_feature_invoices')}</li>
          <li>{t('home_feature_tax')}</li>
        </ul>
        <h2 className="text-white font-semibold mt-5 mb-2">{t('home_drive_title')}</h2>
        <p>{t('home_drive_text')}</p>
      </section>
      <p className="mt-6 text-xs text-muted">
        <a href={`${import.meta.env.BASE_URL}privacy.html`} className="underline hover:text-white">{t('privacy_policy')}</a>
        {' · '}
        <a href="mailto:support@angelstreet.io" className="underline hover:text-white">support@angelstreet.io</a>
      </p>
    </>
  );
}
