'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { browserSupabase } from '../client/supabase';

type Tools = { state: 'loading' | 'signed-out' | 'failed' } | { state: 'ready'; tools: string[] };
const StaffTools = createContext<Tools & { retry: () => void }>({ state: 'loading', retry: () => {} });

export function useStaffTools() {
  return useContext(StaffTools);
}

export function StaffToolsProvider({ children }: { children: ReactNode }) {
  const client = browserSupabase();
  const [userId, setUserId] = useState<string | null>();
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<{ userId: string; attempt: number; result: Tools }>();

  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((_event, session) => setUserId(session?.user.id ?? null));
    return () => data.subscription.unsubscribe();
  }, [client]);

  useEffect(() => {
    if (!client || !userId) return;
    const request = new AbortController();
    void (async () => {
      try {
        const { data, error } = await client.rpc('list_my_staff_tools').abortSignal(request.signal);
        if (error || !Array.isArray(data)) throw new Error('Staff tools unavailable');
        if (!request.signal.aborted) setLoaded({ userId, attempt: retry, result: { state: 'ready', tools: data } });
      } catch {
        if (!request.signal.aborted) setLoaded({ userId, attempt: retry, result: { state: 'failed' } });
      }
    })();
    return () => request.abort();
  }, [client, userId, retry]);

  let result: Tools = { state: 'loading' };
  if (!client || userId === null) result = { state: 'signed-out' };
  else if (loaded?.userId === userId && loaded?.attempt === retry) result = loaded.result;

  return <StaffTools.Provider value={{ ...result, retry: () => setRetry((count) => count + 1) }}>
    {children}
  </StaffTools.Provider>;
}
