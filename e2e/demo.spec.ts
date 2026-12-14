import { expect, test } from '@playwright/test';

const TARGET_URL = process.env.DEMO_BASE_URL ?? 'https://numera-rush.vercel.app';

test('NumeraRush README showcase demo flow', async ({ page }) => {
  await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded' });
  const skipTutorial = page.getByRole('button', { name: 'Skip' });
  if (await skipTutorial.isVisible({ timeout: 3_000 }).catch(() => false)) {
    await skipTutorial.click();
  }
  // The status line shows up twice (header and lobby card), so take the first.
  await expect(page.getByText('ws live').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('sqlite synced').first()).toBeVisible({ timeout: 30_000 });

  const startBtn = page.getByRole('button', { name: 'Start bot duel' });
  await expect(startBtn).toBeEnabled({ timeout: 15_000 });
  await startBtn.click();

  await expect(page.getByRole('button', { name: /^Card 1:/ })).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: /^Card 1:/ }).click();
  await page.getByRole('button', { name: 'Operator +' }).click();
  await page.getByRole('button', { name: /^Card 2:/ }).click();
  await expect(page.getByText(/1 \/ 3 merges/)).toBeVisible({ timeout: 5_000 });

  await page.getByRole('button', { name: 'Open leaderboard' }).click();
  await expect(page.getByRole('heading', { name: 'Standings' })).toBeVisible({ timeout: 5_000 });
});
