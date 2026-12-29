/**
 * Links made by the API start with /konto/. The hosted app is served at the root,
 * where the router does not know them and would show the dashboard instead.
 */
export function pathForBase(pathname: string, base: string): string {
  if (base !== '/' || !/^\/konto(\/|$)/.test(pathname)) return pathname;
  return pathname.replace(/^\/konto\/*/, '/');
}

// Read by the page the bank returns to (backend/src/connectionPage.ts): keep the names in step.
const RETURN_KEY = 'konto_bank_return';
const TAB_KEY = 'konto_bank_tab';

/** Opens the bank's page and remembers where the user was, so they come back there. */
export function openBankPage(target: string, sameTab = false) {
  const store = (key: string, value: string | null) => {
    try {
      if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value);
    } catch { /* storage blocked: the user returns to the Accounts page */ }
  };
  store(RETURN_KEY, window.location.pathname + window.location.search);
  if (sameTab) {
    store(TAB_KEY, null);
    window.location.href = target;
    return;
  }
  // The new tab starts with a copy of this tab's storage, so clear ours afterwards.
  store(TAB_KEY, '1');
  window.open(target, '_blank');
  store(TAB_KEY, null);
  store(RETURN_KEY, null);
}
