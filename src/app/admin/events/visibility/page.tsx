import { VisibilitySettings } from './visibility-settings';

export const metadata = { title: 'Event visibility · Race Results App' };

export default async function VisibilityPage({ searchParams }: { searchParams: Promise<{ event?: string }> }) {
  const { event } = await searchParams;
  return <VisibilitySettings preferredEvent={typeof event === 'string' ? event : undefined} />;
}
