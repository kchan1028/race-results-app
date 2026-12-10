import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ThemeToggle } from './theme-toggle';
import { themeStorageKey } from './theme-preference';
import './globals.css';

export const metadata: Metadata = {
  title: 'Race Results App',
};

// Restore the saved theme before the browser paints the page.
const restoreTheme = `try {
  if (localStorage.getItem(${JSON.stringify(themeStorageKey)}) === 'dark') {
    document.documentElement.dataset.theme = 'dark';
  }
} catch {}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: restoreTheme }} /></head>
      <body>
        <header className="theme-bar"><ThemeToggle /></header>
        {children}
      </body>
    </html>
  );
}
