import { WaveReview } from './wave-review';

export default async function ReviewTimingWave({ params }: { params: Promise<{ raceId: string }> }) {
  const { raceId } = await params;
  return <WaveReview key={raceId} raceId={raceId} />;
}
