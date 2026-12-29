/**
 * The one page shown when a browser comes back from Google Drive, Powens or
 * Coinbase, or opens a bank link that no longer works. It is served by the API,
 * outside the React app, so it carries its own copy of the app's colours
 * (frontend/tailwind.config.js and frontend/src/index.css): keep them in step.
 * French only, like the app when it loads.
 */
export type ConnectionService = 'drive' | 'bank' | 'coinbase';

export interface ConnectionPageOptions {
  service: ConnectionService;
  status: 'success' | 'error';
  title: string;
  detail?: string;
  /** Raw provider message, shown small under the explanation. Escaped here. */
  reason?: string | null;
  /** Path on this site the button leads to; success pages go there by themselves. */
  returnTo?: string;
  /** Tells an already open Accounts tab to reload its list. */
  notifyAccounts?: boolean;
}

const REDIRECT_SECONDS = 3;

// 300, 400 and 500 steps of each app theme.
const ACCENTS: Record<string, [string, string, string]> = {
  gold: ['245 215 142', '240 200 105', '212 168 18'],
  blue: ['147 197 253', '96 165 250', '59 130 246'],
  silver: ['203 213 225', '148 163 184', '100 116 139'],
  red: ['252 165 165', '248 113 113', '239 68 68'],
  emerald: ['110 231 183', '52 211 153', '16 185 129'],
};

const accentVars = ([a300, a400, a500]: [string, string, string]) =>
  `--accent-300:${a300};--accent-400:${a400};--accent-500:${a500}`;

const THEME_CSS = [
  `:root{${accentVars(ACCENTS.gold)};--wordmark:rgb(232 190 36)}`,
  ...Object.entries(ACCENTS).filter(([id]) => id !== 'gold')
    .map(([id, accent]) => `[data-theme="${id}"]{${accentVars(accent)};--wordmark:rgb(var(--accent-400))}`),
].join('\n  ');

// Lucide outlines, the icon set of the app.
const svg = (paths: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const CHECK = svg('<path d="M20 6 9 17l-5-5"/>');
const CROSS = svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>');

const SERVICES: Record<ConnectionService, { name: string; icon: string }> = {
  drive: {
    name: 'Google Drive',
    icon: svg('<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>'),
  },
  bank: {
    name: 'Banque',
    icon: svg('<path d="M3 22h18"/><path d="M6 18v-7"/><path d="M10 18v-7"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="m12 2 8 5H4Z"/>'),
  },
  coinbase: {
    name: 'Coinbase',
    icon: svg('<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>'),
  },
};

const LOGO = '<svg viewBox="0 0 512 512" aria-hidden="true"><g transform="translate(256 256) scale(1.4) translate(-258 -256)"><path d="M172 143V369M240 256L342 369" fill="none" stroke="#F5F5F4" stroke-width="54" stroke-linecap="round"/><circle cx="334" cy="154" r="42" fill="#E8BE24"/></g></svg>';

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** "1 compte synchronisé", "3 comptes synchronisés". */
export function syncedLabel(count: number, noun: string): string {
  if (count === 0) return `Aucun ${noun} reçu pour l’instant.`;
  const s = count > 1 ? 's' : '';
  return `${count} ${noun}${s} synchronisé${s}.`;
}

/** Providers send "access_denied" when the user pressed Cancel: say so plainly. */
export function connectionErrorText(error: string): { detail: string; reason: string | null } {
  if (error === 'access_denied') return { detail: 'Vous avez annulé l’autorisation. Rien n’a changé.', reason: null };
  return { detail: 'Relancez la connexion depuis Konto.', reason: error };
}

/**
 * Success pages leave by themselves. A bank tab opened by Konto closes if the page
 * the user came from is still open (it answers, or is still the opener); otherwise, or if the browser
 * refuses to close it, go back to that page. The keys are written by
 * frontend/src/bankReturn.ts. Without them, the link's own address is used.
 */
function leaveScript(service: ConnectionService, ok: boolean, notifyAccounts = false): string {
  return `<script>(function(){
  var link=document.querySelector('.button'),ownTab=false,kontoOpen=false;
  ${service === 'bank' ? `try{
    var path=sessionStorage.getItem('konto_bank_return');
    ownTab=sessionStorage.getItem('konto_bank_tab')==='1';
    sessionStorage.removeItem('konto_bank_return');sessionStorage.removeItem('konto_bank_tab');
    if(path&&/^\\/(?![\\/\\\\])/.test(path))link.setAttribute('href',path);
  }catch(e){}` : ''}
  ${notifyAccounts ? `try{
    var channel=new BroadcastChannel('konto-bank');
    channel.onmessage=function(e){if(e.data==='listening')kontoOpen=true};
    channel.postMessage('reconnected');
  }catch(e){}` : ''}
  function leave(){
    if(ownTab&&(kontoOpen||(window.opener&&!window.opener.closed)))window.close();
    setTimeout(function(){location.replace(link.href)},ownTab?300:0);
  }
  link.addEventListener('click',function(e){e.preventDefault();leave()});
  ${ok ? `setTimeout(leave,${REDIRECT_SECONDS * 1000});` : ''}
})()</script>`;
}

export function connectionPage(options: ConnectionPageOptions): string {
  const { service, status, title, detail, reason, notifyAccounts } = options;
  const returnTo = escape(options.returnTo || '/konto/accounts');
  const ok = status === 'success';
  const { name, icon } = SERVICES[service];

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#121214">
<meta name="robots" content="noindex">
${ok ? `<noscript><meta http-equiv="refresh" content="${REDIRECT_SECONDS};url=${returnTo}"></noscript>` : ''}
<title>${escape(title)} · Konto</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<script>try{document.documentElement.dataset.theme=localStorage.getItem('konto_theme')||'gold'}catch(e){}</script>
<style>
  ${THEME_CSS}
  :root{color-scheme:dark;--bg:#121214;--border:#2c2c30;--muted:#a3a1a6;--success:#34d399;--error:#f87171}
  *{box-sizing:border-box;margin:0}
  body{min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px;padding:24px 16px;
    font:400 15px/1.5 Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased;color:#fff;background:var(--bg);
    background-image:radial-gradient(900px 480px at 50% 0,rgb(var(--accent-400)/.11),transparent 70%)}
  .wordmark{font-size:24px;font-weight:700;letter-spacing:-.025em;color:var(--wordmark)}
  .card{position:relative;overflow:hidden;width:100%;max-width:420px;padding:40px 32px 32px;text-align:center;
    border:1px solid var(--border);border-radius:20px;background:linear-gradient(180deg,#1e1d20,#18181a)}
  .link{display:flex;align-items:center;justify-content:center;gap:12px;margin-bottom:32px}
  .tile{display:grid;place-items:center;width:56px;height:56px;border-radius:16px;border:1px solid var(--border);background:var(--bg)}
  .tile svg{width:26px;height:26px}
  .tile.logo svg{width:40px;height:40px}
  .tile.service{color:rgb(var(--accent-300))}
  .line{width:24px;height:1px;background:var(--border)}
  .state{display:grid;place-items:center;width:32px;height:32px;border-radius:50%;color:var(--state);
    background:color-mix(in srgb,currentColor 13%,transparent);border:1px solid color-mix(in srgb,currentColor 26%,transparent)}
  .state svg{width:16px;height:16px;stroke-width:2.5}
  h1{font-size:22px;font-weight:600;line-height:1.25;letter-spacing:-.01em;text-wrap:balance}
  p{margin-top:8px;color:var(--muted);text-wrap:balance}
  .reason{margin-top:16px;font-size:13px;overflow-wrap:anywhere}
  .button{display:flex;align-items:center;justify-content:center;height:44px;margin-top:32px;border-radius:999px;
    background:rgb(var(--accent-500));color:#000;font-weight:600;text-decoration:none;transition:background .15s}
  .button:hover{background:rgb(var(--accent-400))}
  .button:focus-visible{outline:2px solid rgb(var(--accent-300));outline-offset:3px}
  .progress{position:absolute;inset:auto 0 0;height:2px;background:rgb(var(--accent-400));transform-origin:left;
    animation:fill ${REDIRECT_SECONDS}s linear both}
  @keyframes fill{from{transform:scaleX(0)}}
  @media (prefers-reduced-motion:reduce){.progress{display:none}}
</style>
</head>
<body>
<div class="wordmark">Konto</div>
<main class="card" style="--state:var(--${status})">
  <div class="link">
    <span class="tile logo">${LOGO}</span><span class="line"></span>
    <span class="state">${ok ? CHECK : CROSS}</span>
    <span class="line"></span><span class="tile service" role="img" aria-label="${name}" title="${name}">${icon}</span>
  </div>
  <h1>${escape(title)}</h1>
  ${detail ? `<p>${escape(detail)}</p>` : ''}
  ${reason ? `<p class="reason">${escape(reason)}</p>` : ''}
  <a class="button" href="${returnTo}">${ok ? 'Continuer' : 'Retour à Konto'}</a>
  ${ok ? '<div class="progress"></div>' : ''}
</main>
${leaveScript(service, ok, notifyAccounts)}
</body>
</html>`;
}
