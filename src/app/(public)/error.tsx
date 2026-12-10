'use client';

export default function PublicResultsError({ reset }: { reset: () => void }) {
  return (
    <main>
      <h1>Couldn’t load events and results</h1>
      <p>Try again in a moment.</p>
      <button type="button" onClick={reset}>Try again</button>
    </main>
  );
}
