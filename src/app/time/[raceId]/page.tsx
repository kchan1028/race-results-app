import { TimingConsole } from '../timing-console';

export default async function TimingWave({ params }: { params: Promise<{ raceId: string }> }) {
  const { raceId } = await params;
  return <TimingConsole raceId={raceId} />;
}
