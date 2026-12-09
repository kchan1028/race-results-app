/** A drawn status mark: a check when all is well, an exclamation mark when something needs fixing. */
export function StatusIcon({ done }: { done: boolean }) {
  return (
    <svg className="status-icon" viewBox="0 0 20 20" aria-hidden="true">
      {done ? <path d="M5 10.5l3.2 3.2L15 6.8" /> : <path d="M10 5.5v5.5M10 14.2v.3" />}
    </svg>
  );
}
