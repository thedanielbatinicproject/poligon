import { useEffect, useState } from 'react';

/** "2026-12-18" from an <input type="date"> → that local midnight as an ISO instant. */
export function dayStart(day: string): string | undefined {
  if (!day) return undefined;
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d).toISOString();
}

/** The midnight after the chosen day: "to" includes the whole day. */
export function dayEnd(day: string): string | undefined {
  if (!day) return undefined;
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d + 1).toISOString();
}

/** The value, once it has stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const h = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(h);
  }, [value, ms]);
  return debounced;
}
