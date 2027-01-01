import { useSyncExternalStore } from 'react';

const query = window.matchMedia('(max-width: 639px)'); // below Tailwind's sm

function subscribe(onChange: () => void) {
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** For layouts that differ too much for CSS classes alone. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, () => query.matches);
}
