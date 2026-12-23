/** Whole seconds, with hours left unpadded. The public page prints an em dash when the time is missing. */
export function resultClock(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1_000);
  const minutes = Math.floor(seconds / 60) % 60;
  return `${Math.floor(seconds / 3_600)}:${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
