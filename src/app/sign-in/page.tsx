import type { Metadata } from 'next';
import { SignInForm } from './sign-in-form';

export const metadata: Metadata = {
  title: 'Staff sign-in · Race Results App',
};

export default function SignInPage() {
  return (
    <main>
      <h1>Staff sign-in</h1>
      <p>For starters, timers and officials. We email you a 6‑digit code. There is no password.</p>
      <SignInForm />
    </main>
  );
}
