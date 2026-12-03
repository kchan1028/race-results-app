type DeviceEvidenceStatus = 'matched' | 'missing' | 'resumed' | 'count_mismatch' | 'report_conflict';

type RaceReadinessInput = {
  discipline: 'road' | 'criterium';
  gunTimeMs: number | null;
  crossingsToFix: number;
  riderResultsReviewed: boolean;
  lapConfirmation: 'missing' | 'stale' | 'current';
  deviceEvidence: readonly { device_id: string; status: DeviceEvidenceStatus }[];
  hasFrozenSnapshot: boolean;
  officialResultsLoaded: boolean;
};

type Blocker = 'gun_time' | 'crossings' | 'rider_results' | 'lap_confirmation' | 'stale_lap_confirmation';

export function raceReadiness(input: RaceReadinessInput) {
  const hasGunTime = input.gunTimeMs !== null && Number.isSafeInteger(input.gunTimeMs) && input.gunTimeMs >= 0;
  const crossingsFixed = input.crossingsToFix === 0;
  const requiresLapConfirmation = input.discipline === 'criterium';
  const lapsConfirmed = input.lapConfirmation === 'current';

  const freezeBlockers: Blocker[] = [];
  if (!hasGunTime) freezeBlockers.push('gun_time');
  if (!crossingsFixed) freezeBlockers.push('crossings');
  if (!input.riderResultsReviewed) freezeBlockers.push('rider_results');
  if (requiresLapConfirmation && !lapsConfirmed) {
    freezeBlockers.push(input.lapConfirmation === 'stale' ? 'stale_lap_confirmation' : 'lap_confirmation');
  }

  const matchedDeviceCount = input.deviceEvidence.filter(({ status }) => status === 'matched').length;
  const registeredDeviceCount = input.deviceEvidence.length;
  const liveDeviceEvidenceComplete = registeredDeviceCount > 0 && matchedDeviceCount === registeredDeviceCount;
  const canFreeze = freezeBlockers.length === 0;

  return {
    steps: {
      gunTime: hasGunTime ? 'done' : 'blocked',
      crossings: crossingsFixed ? 'done' : 'blocked',
      riderResults: input.riderResultsReviewed ? 'done' : 'next',
      ...(requiresLapConfirmation ? { lapExceptions: lapsConfirmed ? 'done' : 'blocked' } : {}),
      devices: liveDeviceEvidenceComplete ? 'done' : 'blocked',
      freeze: input.hasFrozenSnapshot ? 'done' : canFreeze ? 'next' : 'blocked',
      officialResults: input.hasFrozenSnapshot ? (input.officialResultsLoaded ? 'done' : 'next') : 'blocked',
    } as const,
    crossingsToFix: input.crossingsToFix,
    freezeBlockers,
    canFreeze,
    registeredDeviceCount,
    matchedDeviceCount,
    liveDeviceEvidenceComplete,
  };
}
