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

  return (
    <button type="button" className="secondary theme-toggle" aria-pressed={dark} onClick={toggle}>
      {/* A drawn moon; on a phone it stands alone and the words stay as the button's name. */}
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" className="theme-toggle-icon">
        <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
      </svg>
      <span className="theme-toggle-label">Dark mode</span>
    </button>
  );
}
