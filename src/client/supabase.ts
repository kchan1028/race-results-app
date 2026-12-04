import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null | undefined;

// One browser client per page. Returns null when the Supabase project is not configured, so
// screens can say so instead of failing.
export function browserSupabase(): SupabaseClient | null {
  if (client === undefined) {
    // Next.js inlines these only when they are read by their literal names.
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    client = url && key ? createClient(url, key) : null;
  }
  return client;
}
