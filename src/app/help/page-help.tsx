'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { glossary, pages } from '../../content/help';
import { GuideMe } from './guide-me';
import { HelpTerm } from './help-term';
import styles from './help.module.css';

type StaffPage = Exclude<keyof typeof pages, 'publicResults'>;

const pageTerms = {
  createEvent: ['category', 'wave'],
  importRiders: ['category', 'bib'],
  visibility: ['wave'],
  series: ['category'],
  startWave: ['wave'],
  timing: ['bib', 'wave'],
  waveReview: ['wave', 'bib', 'dnf', 'dns'],
} as const satisfies Record<StaffPage, readonly (keyof typeof glossary)[]>;

/**
 * What this page does, three tasks, and common mistakes.
 * On a wide window the section sits beside the page. On a phone it stays closed until asked.
 */
export function PageHelp({ page, stack = false }: { page: StaffPage; stack?: boolean }) {
  const help = pages[page];
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (stack) return;
    if (window.matchMedia('(min-width: 72rem)').matches && details.current) details.current.open = true;
  }, [stack]);

  return (
    <aside className={styles.panel} data-help-panel="" data-stack={stack ? '' : undefined} aria-label={`Help for ${help.title}`}>
      <details ref={details}>
        <summary className={styles.summary}>Help for this page</summary>
        <h2>What this page does</h2>
        <p>{help.does}</p>
        <h2>Common tasks</h2>
        <ol className={styles.list}>
          {help.tasks.map((task) => <li key={task}>{task}</li>)}
        </ol>
        <h2>Common mistakes</h2>
        <ul className={styles.list}>
          {help.mistakes.map((mistake) => <li key={mistake}>{mistake}</li>)}
        </ul>
        <h2>Words on this page</h2>
        <ul className={styles.words}>
          {pageTerms[page].map((key) => (
            <li key={key}><HelpTerm entry={glossary[key]} /></li>
          ))}
        </ul>
        <GuideMe page={page} />
      </details>
    </aside>
  );
}

/** Puts the page and its help section side by side on a wide window. */
export function HelpFrame({ page, stack = false, children }: { page: StaffPage; stack?: boolean; children: ReactNode }) {
  return (
    <div className={styles.frame}>
      {children}
      <PageHelp page={page} stack={stack} />
    </div>
  );
}
