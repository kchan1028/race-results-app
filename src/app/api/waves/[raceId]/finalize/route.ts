import { approveWaveAutomatically } from '../../../../../server/prepare-wave-freeze';
import { staffAccountFromRequest, uuid } from '../../../../../server/staff-session';
import { signedOffCode } from '../../../../../shared/results/signed-off';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ raceId: string }> };

function reply(body: unknown, status: number) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

// Called when timers end a wave: approves it if it is clean, or reports why an official is needed.
export async function POST(request: Request, { params }: RouteContext) {
  const { raceId } = await params;
  if (!uuid.test(raceId)) return reply({ error: 'invalid-wave' }, 400);
  try {
    const actor = await staffAccountFromRequest(request);
    if (!actor) return reply({ error: 'sign-in-required' }, 401);
    const result = await approveWaveAutomatically(raceId, actor);
    switch (result.status) {
      case 'approved': return reply(result, 201);
      case 'forbidden': return reply(result, 403);
      default: return reply(result, 200);
    }
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    // A concurrent approval or change: the wave stays for an official, or another device approved it.
    if (code === '40001' || code === '40P01' || code === '23505' || code === 'P0014' || code === 'P0015') return reply({ status: 'changed' }, 409);
    if (code === signedOffCode) return reply({ status: 'signed-off' }, 409);
    return reply({ error: 'approval-unavailable' }, 503);
  }
}
