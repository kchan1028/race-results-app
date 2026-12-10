import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import { AppBar } from './app-bar';
import { StaffToolsProvider } from './staff-tools';
import { themeStorageKey } from './theme-preference';
import './globals.css';

// Archivo (SIL Open Font License, see fonts/Archivo-OFL.txt): the Latin subset of the variable font,
// committed so builds need no network and browsers never fetch it from a third party.
const archivo = localFont({
  src: './fonts/archivo-latin-variable.woff2',
  weight: '100 900',
  variable: '--font-archivo',
  display: 'swap',
});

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
        <StaffToolsProvider>
          <AppBar />
          {/* The skip link lands here, on the page content after the bar. */}
          <div id="content" tabIndex={-1}>{children}</div>
        </StaffToolsProvider>
      </body>
    </html>
  );
}
