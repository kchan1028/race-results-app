import { useEffect, useState } from 'react';

export function WaveClock({ gunTimeMs, offsetMs }: { gunTimeMs?: number | null; offsetMs: number }) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (gunTimeMs == null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [gunTimeMs]);

  if (gunTimeMs == null) return <p>No saved gun time</p>;

  const elapsed = Math.max(0, Math.floor((now - offsetMs - gunTimeMs) / 1000));
  const hours = Math.floor(elapsed / 3600);
  const minutes = String(Math.floor(elapsed / 60) % 60).padStart(2, '0');
  const seconds = String(elapsed % 60).padStart(2, '0');

  return <p>Wave time <strong className="numeric">{hours}:{minutes}:{seconds}</strong></p>;
}
