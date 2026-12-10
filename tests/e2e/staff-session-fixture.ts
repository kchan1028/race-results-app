import type { Page } from '@playwright/test';

export async function signInWithStaffTabs(page: Page) {
  await page.addInitScript(() => localStorage.setItem('sb-127-auth-token', JSON.stringify({
    access_token: 'fixture-staff-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1_000) + 3_600,
    user: { id: '00000000-0000-4000-8000-000000000101', aud: 'authenticated' },
  })));
  await page.route('**/rest/v1/rpc/list_my_staff_tools', (route) =>
    route.fulfill({ json: ['time', 'start', 'review', 'events', 'import'] }));
}
