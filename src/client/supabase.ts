import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null | undefined;
let verifier: SupabaseClient | null | undefined;

function configured(): { url: string; key: string } | null {
  // Next.js inlines these only when they are read by their literal names.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  return url && key ? { url, key } : null;
}

function create(options: Parameters<typeof createClient>[2]): SupabaseClient | null {
  const settings = configured();
  try {
    return settings ? createClient(settings.url, settings.key, options) : null;
  } catch {
    // A malformed URL is a setup problem too; screens show the same setup message.
    return null;
  }
}

// One browser client per page. Returns null when the Supabase project is not configured, so
// screens can say so instead of failing.
export function browserSupabase(): SupabaseClient | null {
  // Sessions come only from the emailed code, never from a link's URL, so a crafted link cannot
  // swap the account signed in on a shared device.
  if (client === undefined) client = create({ auth: { detectSessionInUrl: false } });
  return client;
}

// A second client that checks sign-in codes and saves nothing, so a late check can't touch the
// device's session (see staff-session.ts).
export function codeVerifierSupabase(): SupabaseClient | null {
  verifier ??= create({
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'race-results-code-check' },
  });
  return verifier;
}
