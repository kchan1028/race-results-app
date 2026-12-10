import type { ReactNode } from 'react';
import './public-results.css';

// Recheck visibility on every public request, including direct links.
export const dynamic = 'force-dynamic';

export default function PublicLayout({ children }: { children: ReactNode }) {
  return children;
}
