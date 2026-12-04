import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null | undefined;

// One browser client per page. Returns null when the Supabase project is not configured, so
// screens can say so instead of failing.
export function browserSupabase(): SupabaseClient | null {
  if (client === undefined) {
    // Next.js inlines these only when they are read by their literal names.
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    try {
      // Sessions come only from the emailed code, never from a link's URL, so a crafted link
      // cannot swap the account signed in on a shared device.
      client = url && key ? createClient(url, key, { auth: { detectSessionInUrl: false } }) : null;
    } catch {
      // A malformed URL is a setup problem too; screens show the same setup message.
      client = null;
    }
  }
  return client;
}
