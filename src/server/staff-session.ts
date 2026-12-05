import 'server-only';

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function staffAccountFromRequest(request: Request): Promise<string | null> {
  const authorization = request.headers.get('authorization');
  if (!authorization?.match(/^Bearer [^\s]+$/i)) return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Staff sign-in is not configured');

  const response = await fetch(new URL('/auth/v1/user', url), {
    headers: { apikey: key, authorization },
    cache: 'no-store',
    signal: AbortSignal.timeout(5_000),
  });
  if ([400, 401, 403].includes(response.status)) return null;
  if (!response.ok) throw new Error('Staff sign-in is unavailable');
  const { id } = await response.json();
  return typeof id === 'string' && uuid.test(id) ? id : null;
}
