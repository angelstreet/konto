import { useCallback, useEffect, useMemo, useState } from 'react';
import { API } from '../config';
import { useAuthFetch } from '../useApi';
import { calendarActions } from './actions';
import { monthBounds } from './dates';
import type { CalendarResponse } from './types';

/** One month of events, and writes that reload it. */
export function useCalendar(month: string) {
  const authFetch = useAuthFetch();
  const [data, setData] = useState<(CalendarResponse & { month: string }) | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    const { from, to } = monthBounds(month);
    setFailed(false);
    authFetch(`${API}/calendar?from=${from}&to=${to}`)
      .then(res => (res.ok ? res.json() : Promise.reject(new Error(`${res.status}`))))
      .then((body: CalendarResponse) => { if (current) setData({ ...body, month }); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [month, version, authFetch]);

  const actions = useMemo(() => calendarActions(authFetch), [authFetch]);
  const reload = useCallback(() => setVersion(v => v + 1), []);
  const ready = data?.month === month;
  return { data: ready ? data : null, loading: !ready && !failed, failed, reload, actions };
}
