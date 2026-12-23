import { expect, type Page } from '@playwright/test';

// Fix something and More checks start closed on a clean wave. Tests that use what is inside open both.
export async function openReviewFolds(page: Page) {
  for (const name of ['Fix something', 'More checks']) {
    const summary = page.locator('summary', { has: page.getByRole('heading', { name, exact: true }) });
    await expect(summary).toBeVisible();
    const open = await summary.evaluate((node) => (node.parentElement as HTMLDetailsElement).open);
    if (!open) await summary.click();
  }
}
