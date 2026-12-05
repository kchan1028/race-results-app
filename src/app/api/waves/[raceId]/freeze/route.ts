import { prepareWaveFreeze, replayWaveFreeze } from '../../../../../server/prepare-wave-freeze';

export const runtime = 'nodejs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
type RouteContext = { params: Promise<{ raceId: string }> };

function reply(body: unknown, status: number) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

async function officialFromSession(request: Request): Promise<string | null> {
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

async function respond(request: Request, { params }: RouteContext, reviewedInput?: string) {
  const { raceId } = await params;
  if (!uuid.test(raceId)) return reply({ error: 'invalid-wave' }, 400);

  try {
    const official = await officialFromSession(request);
    if (!official) return reply({ error: 'sign-in-required' }, 401);

    const snapshot = request.method === 'GET' ? new URL(request.url).searchParams.get('snapshot') : null;
    if (snapshot !== null) {
      const seq = Number(snapshot);
      if (!/^[1-9][0-9]*$/.test(snapshot) || seq > 2147483647) {
        return reply({ error: 'invalid-snapshot' }, 400);
      }
      const replay = await replayWaveFreeze(raceId, seq, official);
      const status = replay.status === 'replayed' ? 200 : replay.status === 'missing-snapshot' ? 404 : 409;
      return reply(replay, status);
    }

    const result = await prepareWaveFreeze(raceId, official, reviewedInput);
    switch (result.status) {
      case 'forbidden': return reply(result, 403);
      case 'preview': return reply(result, 200);
      case 'frozen': return reply(result, 201);
      default: return reply(result, 409);
    }
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === '40001' || code === '23505') return reply({ status: 'changed' }, 409);
    return reply({ error: 'freeze-unavailable' }, 503);
  }
}

export function GET(request: Request, context: RouteContext) {
  return respond(request, context);
}

export async function POST(request: Request, context: RouteContext) {
  const body: unknown = await request.json().catch(() => null);
  const revision = (body as { reviewedInput?: unknown } | null)?.reviewedInput;
  if (typeof revision !== 'string' || !/^[0-9a-f]{64}$/.test(revision)) {
    return reply({ error: 'review-required' }, 400);
  }
  return respond(request, context, revision);
}
