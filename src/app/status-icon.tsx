/**
 * The app's one status mark: a check when all is well, an exclamation mark when something needs
 * attention. It is decorative (aria-hidden); the words beside it carry the meaning.
 * Screens size and colour it through `className`; the shared `status-icon` style is the default.
 */
export function StatusIcon({ done, className = 'status-icon' }: { done: boolean; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" aria-hidden="true">
      {done ? <path d="M5 10.5l3.2 3.2L15 6.8" /> : <path d="M10 5.5v5.5M10 14.2v.3" />}
    </svg>
  );
}
