import { loadAndCompareOfficialWave } from '../../../../../server/compare-official-wave';
import { staffAccountFromRequest, uuid } from '../../../../../server/staff-session';

export const runtime = 'nodejs';

function reply(body: unknown, status: number) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request, { params }: { params: Promise<{ raceId: string }> }) {
  const { raceId } = await params;
  if (!uuid.test(raceId)) return reply({ error: 'invalid-wave' }, 400);

  try {
    const account = await staffAccountFromRequest(request);
    if (!account) return reply({ error: 'sign-in-required' }, 401);
    const input = await request.json().catch(() => null) as { snapshotSeq?: unknown; loadId?: unknown; rows?: unknown } | null;
    const seq = input?.snapshotSeq;
    const rows = input?.rows;
    const loadId = input?.loadId;
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1 || seq > 2147483647
      || typeof loadId !== 'string' || !uuid.test(loadId)
      || !Array.isArray(rows) || !rows.length || rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
      return reply({ error: 'invalid-official-results' }, 400);
    }

    const result = await loadAndCompareOfficialWave(raceId, seq, account, loadId, rows);
    if (result.status === 'missing-snapshot') return reply(result, 404);
    return reply(result, result.status === 'compared' ? 201 : 409);
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === '40001' || code === '40P01' || code === '23505') return reply({ error: 'wave-changed' }, 409);
    if (code === '23514' || code?.startsWith('22')) return reply({ error: 'invalid-official-results' }, 422);
    return reply({ error: 'comparison-unavailable' }, 503);
  }
}
