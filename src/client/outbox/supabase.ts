import type { TimingWrite } from './index';

const captureColumns = {
  deviceId: 'device_id',
  capturedAtMs: 'captured_at_ms',
  source: 'source',
};

const destinations = {
  crossing: {
    table: 'crossings',
    columns: {
      ...captureColumns,
      crossingId: 'crossing_id',
      version: 'version',
      bib: 'bib',
      crossedAtMs: 'crossed_at_ms',
      clockOffsetMs: 'clock_offset_ms',
      confidence: 'confidence',
      state: 'state',
      operatorId: 'operator_id',
      mediaReference: 'media_reference',
      deleted: 'deleted',
      unresolvedSprint: 'unresolved_sprint',
      insertBeforeCrossingId: 'insert_before_crossing_id',
      insertBeforeVersion: 'insert_before_version',
      deviceSeq: 'device_seq',
    },
  },
  device_wave_event: {
    table: 'device_wave_events',
    columns: {
      ...captureColumns,
      kind: 'kind',
      crossingCount: 'crossing_count',
      lastSeq: 'last_seq',
      enteredBy: 'entered_by',
    },
  },
} as const;

type TimingTable = (typeof destinations)[keyof typeof destinations]['table'];

type SupabaseTimingClient = {
  from(table: TimingTable): {
    upsert(
      row: Record<string, unknown>,
      options: { onConflict: 'client_id,race_id,device_id'; ignoreDuplicates: true },
    ): PromiseLike<{ error: unknown }>;
  };
};

export function createSupabaseTimingSender(client: SupabaseTimingClient) {
  return async (write: TimingWrite): Promise<void> => {
    if (!Object.hasOwn(destinations, write.kind)) {
      throw new TypeError('Unsupported timing write kind');
    }
    const { table, columns } = destinations[write.kind];
    const row: Record<string, unknown> = { client_id: write.clientId, race_id: write.raceId };
    for (const [field, column] of Object.entries(columns)) {
      if (Object.hasOwn(write.payload, field)) row[column] = write.payload[field];
    }

    const { error } = await client.from(table).upsert(row, {
      // A retry from the same wave and device is skipped. Reuse elsewhere hits the global client ID
      // constraint and fails, so the write stays queued.
      onConflict: 'client_id,race_id,device_id',
      ignoreDuplicates: true,
    });
    if (error !== null) throw error ?? new Error('Missing timing write acknowledgment');
  };
}
