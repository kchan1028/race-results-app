'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { browserSupabase } from '../client/supabase';

type Tools = { state: 'loading' | 'signed-out' | 'failed' } | { state: 'ready'; tools: string[] };
const storageKey = 'race-results-staff-tools';
// email is the signed-in account's address, for the app bar; null when signed out or still loading.
const StaffTools = createContext<Tools & { email: string | null; retry: () => void }>({ state: 'loading', email: null, retry: () => {} });

function savedTools(userId: string): Tools {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    if (saved?.userId === userId && Array.isArray(saved.tools)) return { state: 'ready', tools: saved.tools };
  } catch {
    // Some browsers block storage. The account page still offers a retry.
  }
  return { state: 'failed' };
}

export function useStaffTools() {
  return useContext(StaffTools);
}

export function StaffToolsProvider({ children }: { children: ReactNode }) {
  const client = browserSupabase();
  const [userId, setUserId] = useState<string | null>();
  const [email, setEmail] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<{ userId: string; attempt: number; result: Tools }>();

  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user.id ?? null);
      setEmail(session?.user.email ?? null);
      if (!session) setLoaded(undefined);
    });
    return () => data.subscription.unsubscribe();
  }, [client]);

  useEffect(() => {
    if (!client || !userId) return;
    const request = new AbortController();
    const reconnect = () => setRetry((count) => count + 1);
    window.addEventListener('online', reconnect);

    function publish(result: Tools) {
      if (userId && !request.signal.aborted) setLoaded({ userId, attempt: retry, result });
    }

    void (async () => {
      if (!navigator.onLine) {
        publish(savedTools(userId));
        return;
      }

      try {
        const { data, error, status } = await client.rpc('list_my_staff_tools').abortSignal(request.signal);
        if (request.signal.aborted) return;
        if (error || !Array.isArray(data)) {
          if (status === 0 || status >= 500) {
            publish(savedTools(userId));
          } else {
            try {
              sessionStorage.removeItem(storageKey);
            } catch {
              // Storage may be blocked.
            }
            publish({ state: 'failed' });
          }
          return;
        }
        try {
          sessionStorage.setItem(storageKey, JSON.stringify({ userId, tools: data }));
        } catch {
          // The verified tools remain available for the current page.
        }
        publish({ state: 'ready', tools: data });
      } catch {
        publish(savedTools(userId));
      }
    })();
    return () => {
      request.abort();
      window.removeEventListener('online', reconnect);
    };
  }, [client, userId, retry]);

  let result: Tools = { state: 'loading' };
  if (!client || userId === null) result = { state: 'signed-out' };
  else if (loaded?.userId === userId && loaded?.attempt === retry) result = loaded.result;

  return <StaffTools.Provider value={{ ...result, email: result.state === 'signed-out' ? null : email, retry: () => setRetry((count) => count + 1) }}>
    {children}
  </StaffTools.Provider>;
}
