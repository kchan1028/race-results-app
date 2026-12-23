import { publicWave } from '../../../../../../server/public-results';
import { uuid } from '../../../../../../server/staff-session';
import { resultsContentDisposition, resultsCsv } from '../../../../../../shared/results/results-csv';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ eventId: string; waveId: string }> };

function missing() {
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function GET(_request: Request, { params }: RouteContext) {
  const { eventId, waveId } = await params;
  if (!uuid.test(eventId) || !uuid.test(waveId)) return missing();

  const result = await publicWave(eventId, waveId);
  if (!result || result.rows === null) return missing();

  const categories = new Map(result.wave.categories.map((category) => [category.id, category.name]));
  const body = resultsCsv(result.rows.map((row) => ({
    place: row.place,
    bib: row.bib,
    name: row.name,
    team: row.team,
    category: categories.get(row.categoryId) ?? '',
    laps: row.laps,
    time: row.time,
    gap: row.gap,
    status: row.status,
  })));
  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': resultsContentDisposition(result.wave.name),
      'Cache-Control': 'private, no-store',
    },
  });
}
