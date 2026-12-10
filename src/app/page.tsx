import { EventDirectory, type EventFilters } from './(public)/event-directory';
import './(public)/public-results.css';

export const dynamic = 'force-dynamic';

export default function Home({ searchParams }: { searchParams: Promise<EventFilters> }) {
  return (
    <main className="public-page wide">
      <h1>Race Results App</h1>
      <EventDirectory searchParams={searchParams} path="/" />
    </main>
  );
}
