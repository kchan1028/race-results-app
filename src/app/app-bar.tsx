'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { ThemeToggle } from './theme-toggle';

// The tools staff move between. Each tab owns the routes that belong to its job.
const tools = [
  { href: '/time', label: 'Time', owns: (path: string) => path.startsWith('/time') && !path.endsWith('/review') },
  { href: '/start', label: 'Start', owns: (path: string) => path.startsWith('/start') },
  { href: '/review', label: 'Review', owns: (path: string) => path.startsWith('/review') || path.endsWith('/review') },
  { href: '/admin/events/new', label: 'Events', owns: (path: string) => path.startsWith('/admin/events') },
  { href: '/admin/import', label: 'Import', owns: (path: string) => path.startsWith('/admin/import') },
];

export function AppBar() {
  const path = usePathname() ?? '/';
  const tabs = useRef<HTMLElement>(null);

  // On a narrow phone the tabs scroll; bring the current tool into view so it is never off-screen.
  useEffect(() => {
    tabs.current?.querySelector('a[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [path]);

  return (
    <header className="app-bar">
      <a className="skip-link" href="#content">Skip to content</a>
      <div className="app-bar-inner">
        <Link href="/" className="app-mark">
          {/* A small race number: white panel, ink outline, club-blue band. */}
          <svg viewBox="0 0 28 20" width="28" height="20" aria-hidden="true">
            <rect x="1" y="1" width="26" height="18" rx="2" className="app-mark-panel" />
            <rect x="1" y="1" width="26" height="5" className="app-mark-band" />
          </svg>
          <span className="app-bar-label">Race Results</span>
        </Link>
        <nav aria-label="Tools" className="app-tabs" ref={tabs}>
          <ul>
            {tools.map((tool) => (
              <li key={tool.href}>
                <Link href={tool.href} aria-current={tool.owns(path) ? 'page' : undefined}>{tool.label}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="app-bar-end">
          <Link href="/sign-in" aria-current={path.startsWith('/sign-in') ? 'page' : undefined} className="app-account">
            {/* A drawn person; on a phone it stands alone and the word stays as the link's name. */}
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" className="app-account-icon">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21a8 8 0 0 1 16 0" />
            </svg>
            <span className="app-bar-label">Account</span>
          </Link>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
