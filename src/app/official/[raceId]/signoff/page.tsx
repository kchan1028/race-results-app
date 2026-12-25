import { SignOff } from './sign-off';

export const metadata = { title: 'Results sign-off · Race Results App' };

export default async function SignOffPage({ params }: { params: Promise<{ raceId: string }> }) {
  const { raceId } = await params;
  return <SignOff key={raceId} raceId={raceId} />;
}
