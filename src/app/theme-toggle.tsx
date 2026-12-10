'use client';

import { useSyncExternalStore } from 'react';

import { themeStorageKey } from './theme-preference';

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

function isDark() {
  return document.documentElement.dataset.theme === 'dark';
}

export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);

  function toggle() {
    const theme = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(themeStorageKey, theme);
    } catch {
      // The theme still works on this page when browser storage is unavailable.
    }
  }

  return <button type="button" className="secondary" aria-pressed={dark} onClick={toggle}>Dark mode</button>;
}
