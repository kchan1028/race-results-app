import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Archivo } from 'next/font/google';
import { ThemeToggle } from './theme-toggle';
import { themeStorageKey } from './theme-preference';
import './globals.css';

// Archivo is self-hosted by Next at build time, so browsers never fetch it from Google.
const archivo = Archivo({ subsets: ['latin'], variable: '--font-archivo', display: 'swap' });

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
    <html lang="en" className={archivo.variable} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: restoreTheme }} /></head>
      <body>
        <div className="theme-bar"><ThemeToggle /></div>
        {children}
      </body>
    </html>
  );
}
