// @covers supabase/seed.sql
// @covers scripts/test-race-schema.sh
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();

const clubId = '503d0000-0000-4000-8000-000000000001';
const hillsId = '503d0000-0000-4000-8000-000000000002';
const streetsId = '503d0000-0000-4000-8000-000000000003';
const hillsWaveId = '503d0000-0000-4000-8000-000000000004';
const streetsWaveId = '503d0000-0000-4000-8000-000000000005';

type SeedInsert = {
  conflict: string[];
  rows: Record<string, string>[];
};

function source(relativePath: string) {
  return readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function constants(sql: string) {
  const ids = new Map<string, string>();
  for (const match of sql.matchAll(/(\w+)\s+constant\s+uuid\s*:=\s*'([^']+)'/g)) {
    ids.set(match[1], match[2]);
  }
  return ids;
}

function columns(list: string) {
  return list.split(',').map((column) => column.trim());
}

function cell(value: string, ids: Map<string, string>) {
  const trimmed = value.trim();
  const literal =
    trimmed.startsWith("'") && trimmed.endsWith("'") ? trimmed.slice(1, -1) : trimmed;
  return ids.get(literal) ?? literal;
}

function inserts(sql: string, table: string, ids: Map<string, string>): SeedInsert[] {
  const pattern = new RegExp(
    `insert into public\\.${table}\\s*\\(([^)]+)\\)\\s*values\\s*([\\s\\S]*?)on conflict\\s*\\(([^)]+)\\)\\s*do nothing`,
    'gi',
  );
  return [...sql.matchAll(pattern)].map((match) => {
    const columnNames = columns(match[1]);
    const rows = [...match[2].matchAll(/\(([^)]*)\)/g)].map((tuple) => {
      const values = tuple[1].split(',').map((value) => cell(value, ids));
      expect(values, `${table} row`).toHaveLength(columnNames.length);
      return Object.fromEntries(columnNames.map((column, index) => [column, values[index]]));
    });
    return { conflict: columns(match[3]), rows };
  });
}

test('synthetic seed creates separate road and criterium days with an empty start list @smoke', () => {
  const seed = source('supabase/seed.sql');
  const ids = constants(seed);
  expect([...ids.values()].sort()).toEqual(
    [clubId, hillsId, streetsId, hillsWaveId, streetsWaveId].sort(),
  );

  const tables = [...seed.matchAll(/insert into public\.(\w+)/gi)].map((match) => match[1]);
  expect(tables.sort()).toEqual(['categories', 'events', 'organizations', 'races']);

  const [organizations] = inserts(seed, 'organizations', ids);
  const [events] = inserts(seed, 'events', ids);
  const [races] = inserts(seed, 'races', ids);
  const [categories] = inserts(seed, 'categories', ids);

  expect(organizations).toEqual({
    conflict: ['id'],
    rows: [{ id: clubId, name: 'Fixture Club' }],
  });
  expect(events).toEqual({
    conflict: ['id'],
    rows: [
      {
        id: hillsId,
        organization_id: clubId,
        name: 'Fixture Hills',
        event_date: '2030-04-06',
        venue: 'Fixture Park',
        timezone: 'America/Los_Angeles',
        discipline: 'road',
      },
      {
        id: streetsId,
        organization_id: clubId,
        name: 'Fixture Streets',
        event_date: '2030-04-07',
        venue: 'Fixture Park',
        timezone: 'America/Los_Angeles',
        discipline: 'criterium',
      },
    ],
  });
  expect(races).toEqual({
    conflict: ['id'],
    rows: [
      {
        id: hillsWaveId,
        event_id: hillsId,
        name: 'Road wave',
        scheduled_start_ms: String(Date.UTC(2030, 3, 6, 16)),
        lap_count: '3',
      },
      {
        id: streetsWaveId,
        event_id: streetsId,
        name: 'Criterium wave',
        scheduled_start_ms: String(Date.UTC(2030, 3, 7, 16)),
        lap_count: '24',
      },
    ],
  });
  expect(categories).toEqual({
    conflict: ['race_id', 'name'],
    rows: [
      { race_id: hillsWaveId, name: 'A' },
      { race_id: hillsWaveId, name: 'B' },
      { race_id: streetsWaveId, name: 'A' },
    ],
  });
});

test('schema checks reapply the event seed before they read it', () => {
  const script = source('scripts/test-race-schema.sh');
  const migrationLoop = script.indexOf('for migration in supabase/migrations/*.sql');
  const testLoop = script.indexOf('for test in supabase/tests/*.sql');
  const seedLoads = [
    ...script.matchAll(/run_sql --single-transaction < supabase\/seed\.sql/g),
  ].map((match) => match.index ?? -1);

  expect(seedLoads).toHaveLength(2);
  expect(migrationLoop).toBeGreaterThanOrEqual(0);
  expect(seedLoads[0]).toBeGreaterThan(migrationLoop);
  expect(seedLoads[1]).toBeGreaterThan(seedLoads[0]);
  expect(testLoop).toBeGreaterThan(seedLoads[1]);
});
