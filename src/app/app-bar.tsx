'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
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
          Race Results
        </Link>
        <nav aria-label="Tools" className="app-tabs">
          <ul>
            {tools.map((tool) => (
              <li key={tool.href}>
                <Link href={tool.href} aria-current={tool.owns(path) ? 'page' : undefined}>{tool.label}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="app-bar-end">
          <Link href="/sign-in" aria-current={path.startsWith('/sign-in') ? 'page' : undefined}>Account</Link>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
