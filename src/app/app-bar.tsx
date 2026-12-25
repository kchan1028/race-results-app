'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useStaffTools } from './staff-tools';
import { ThemeToggle } from './theme-toggle';

// The tools staff move between. Each tab owns the routes that belong to its job.
const tools = [
  { tool: 'time', href: '/time', label: 'Time', owns: (path: string) => path.startsWith('/time') && !path.endsWith('/review') },
  { tool: 'start', href: '/start', label: 'Start', owns: (path: string) => path.startsWith('/start') },
  { tool: 'review', href: '/review', label: 'Review', owns: (path: string) => path.startsWith('/review') || path.endsWith('/review') || path.endsWith('/signoff') },
  { tool: 'events', href: '/admin/events/new', label: 'Events', owns: (path: string) => path.startsWith('/admin/events') },
  { tool: 'import', href: '/admin/import', label: 'Import', owns: (path: string) => path.startsWith('/admin/import') },
];

export function AppBar() {
  const path = usePathname() ?? '/';
  const access = useStaffTools();
  const signedOut = access.state === 'signed-out';
  const publicPage = path === '/events' || path.startsWith('/e/') || path.startsWith('/series/');
  const showPublicEvents = publicPage || signedOut;
  const visibleTools = access.state === 'ready'
    ? tools.filter(({ tool }) => access.tools.includes(tool))
    : [];
  const tabs = useRef<HTMLElement>(null);

  // On a narrow phone the tabs scroll inside their strip, which fades at its right edge (1.5rem), and at its left edge once scrolled.
  // One rule places the strip: a tab with keyboard focus is kept fully clear of the fade; otherwise
  // the current tool is centred. It runs on each page, whenever the strip changes size (a rotated
  // phone, a narrowed window) and when focus moves. Only the strip scrolls, so a restored page
  // position or a #fragment target is left alone.
  useEffect(() => {
    const strip = tabs.current;
    if (!strip) return;
    // Once the strip has scrolled, its left edge fades too, so a tab cut by the edge reads as continuing.
    const markScrolled = () => strip.toggleAttribute('data-scrolled', strip.scrollLeft > 0);
    const resized = new ResizeObserver(() => { placeTabs(strip); markScrolled(); });
    placeTabs(strip);
    markScrolled();
    resized.observe(strip);
    strip.addEventListener('scroll', markScrolled, { passive: true });
    return () => {
      resized.disconnect();
      strip.removeEventListener('scroll', markScrolled);
    };
  }, [path, showPublicEvents, visibleTools.length]);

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
        <nav aria-label="Tools" className="app-tabs" ref={tabs} onFocus={(event) => tabs.current && revealKeyboardFocus(tabs.current, event.target)}>
          <ul>
            {showPublicEvents && <li><a href="/events" aria-current={publicPage ? 'page' : undefined}>Events</a></li>}
            {visibleTools.map((tool) => (
              <li key={tool.href}>
                <Link href={tool.href} aria-current={tool.owns(path) ? 'page' : undefined}>
                  {publicPage && tool.tool === 'events' ? 'Event setup' : tool.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="app-bar-end">
          <Link href="/sign-in" aria-current={path.startsWith('/sign-in') ? 'page' : undefined} className="app-account">
            {signedOut ? <span>Sign in</span> : (
              <>
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" className="app-account-icon">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 21a8 8 0 0 1 16 0" />
                </svg>
                <span className="app-bar-label app-account-label">{access.email ?? 'Account'}</span>
              </>
            )}
          </Link>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

// Route changes and resizes: keep a keyboard-focused tab clear of the fade, else centre the current tool.
function placeTabs(strip: HTMLElement) {
  if (revealKeyboardFocus(strip, document.activeElement)) return;
  const current = strip.querySelector<HTMLElement>('a[aria-current="page"]');
  if (!current) return;
  const stripBox = strip.getBoundingClientRect();
  const tabBox = current.getBoundingClientRect();
  strip.scrollLeft += tabBox.left + tabBox.width / 2 - (stripBox.left + stripBox.width / 2);
}

// Only keyboard focus moves the strip: scrolling under a pointer press could slide the tab away
// from the finger before it lifts and cancel the navigation. Returns whether it handled the focus.
function revealKeyboardFocus(strip: HTMLElement, target: Element | null) {
  if (!(target instanceof HTMLElement) || !strip.contains(target) || !target.matches(':focus-visible')) return false;
  const fade = parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.5;
  const stripBox = strip.getBoundingClientRect();
  const tabBox = target.getBoundingClientRect();
  if (tabBox.right > stripBox.right - fade) strip.scrollLeft += tabBox.right - (stripBox.right - fade);
  else {
    // A scrolled strip fades at its left edge as well, so a tab is kept clear of that fade too.
    const left = stripBox.left + (strip.scrollLeft > 0 ? fade : 0);
    if (tabBox.left < left) strip.scrollLeft -= left - tabBox.left;
  }
  return true;
}
