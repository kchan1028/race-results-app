import { EventDirectory, type EventFilters } from '../event-directory';

export const metadata = { title: 'Find an event · Race Results App' };

export default function EventsPage({ searchParams }: { searchParams: Promise<EventFilters> }) {
  return (
    <main className="public-page wide">
      <h1>Find an event</h1>
      <EventDirectory searchParams={searchParams} path="/events" />
    </main>
  );
}
