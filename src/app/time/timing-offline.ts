const timingContextKey = 'race-results-open-timing-context';

export function readTimingContext<T>(owner: string): T | undefined {
  try {
    const value = sessionStorage.getItem(timingContextKey);
    const context = value ? JSON.parse(value) : undefined;
    if (context?.owner === owner) return context.timing as T;
  } catch {
    // The browser may prohibit storage even when the timer can capture in IndexedDB.
  }
}

export function writeTimingContext<T>(owner: string, timing: T) {
  try {
    sessionStorage.setItem(timingContextKey, JSON.stringify({ owner, timing }));
  } catch {
    // Reopening offline still depends on browser storage.
  }
}

export function clearTimingContext() {
  try {
    sessionStorage.removeItem(timingContextKey);
  } catch {
    // Storage is inaccessible.
  }
}

export async function primeTimingShell() {
  if (process.env.NODE_ENV !== 'production' || !navigator.onLine || !('serviceWorker' in navigator)) return;
  await navigator.serviceWorker.register('/timing-offline.js', { scope: '/time' });
  const { active } = await navigator.serviceWorker.ready;
  const assets = performance.getEntriesByType('resource').map(({ name }) => name)
    .filter((value) => {
      const url = new URL(value);
      return url.origin === window.location.origin && url.pathname.startsWith('/_next/static/');
    });
  active?.postMessage({ type: 'prime-timing-shell', page: window.location.href, assets });
}
