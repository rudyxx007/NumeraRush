import { expect, test } from '@playwright/test';

test('lobby loads and the socket connects', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByText('ws live').first()).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole('button', { name: 'Start bot duel' })).toBeEnabled({
    timeout: 25_000,
  });
});

test('solo bot duel accepts a merge and undoes it', async ({ page }) => {
  await page.goto('/');

  const start = page.getByRole('button', { name: 'Start bot duel' });
  await expect(start).toBeEnabled({ timeout: 25_000 });
  await start.click();

  await expect(page.getByRole('button', { name: /^Card 1:/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: /^Card 4:/ })).toBeVisible();

  const board = page.locator('section.sheet', {
    has: page.getByRole('heading', { name: 'Your board' }),
  });
  const merges = board.getByText(/\d+ \/ \d+ merges/);
  await expect(merges).toContainText('0 / 3');

  await page.getByRole('button', { name: /^Card 1:/ }).click();
  await page.getByRole('button', { name: 'Operator +' }).click();
  await page.getByRole('button', { name: /^Card 2:/ }).click();

  await expect(merges).toContainText('1 / 3');

  await page.keyboard.press('z');
  await expect(merges).toContainText('0 / 3');
});

test('standings drawer opens and closes with Escape', async ({ page }) => {
  await page.goto('/');

  await page.getByRole('button', { name: 'Open leaderboard' }).click();
  await expect(page.getByRole('heading', { name: 'Standings' })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Standings' })).toBeHidden();
});
