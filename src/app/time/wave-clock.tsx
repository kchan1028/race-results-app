import { useEffect, useState } from 'react';

/** Formats time since the gun as h:mm:ss, the same way the console's wave clock reads. */
export function formatWaveTime(elapsedMs: number) {
  const elapsed = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(elapsed / 3600);
  const minutes = String(Math.floor(elapsed / 60) % 60).padStart(2, '0');
  const seconds = String(elapsed % 60).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

export function WaveClock({ gunTimeMs, offsetMs }: { gunTimeMs?: number | null; offsetMs: number }) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (gunTimeMs == null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [gunTimeMs]);

  if (gunTimeMs == null) return <p>No saved gun time</p>;

  return <p>Wave time <strong className="numeric">{formatWaveTime(now - offsetMs - gunTimeMs)}</strong></p>;
}
