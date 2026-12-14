import { type Page, expect, test } from '@playwright/test';

/** The first-run coach marks open on a fresh profile; close them to reach the lobby. */
async function openLobby(page: Page): Promise<void> {
  await page.goto('/');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible().catch(() => false)) {
    await skip.click();
  }
}

test('lobby loads and the socket connects', async ({ page }) => {
  await openLobby(page);

  await expect(page.getByText('ws live').first()).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole('button', { name: 'Start bot duel' })).toBeEnabled({
    timeout: 25_000,
  });
});

test('solo bot duel accepts a merge and undoes it', async ({ page }) => {
  await openLobby(page);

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

test('practice mode reveals a verified hint', async ({ page }) => {
  await openLobby(page);

  const practice = page.getByRole('button', { name: 'Start practice' });
  await expect(practice).toBeEnabled({ timeout: 25_000 });
  await practice.click();

  await expect(page.getByRole('heading', { name: 'Practice hints' })).toBeVisible({
    timeout: 10_000,
  });
  await page.getByRole('button', { name: 'Show a hint' }).click();
  await expect(page.getByText(/^Cards \d and \d: /)).toBeVisible({ timeout: 5_000 });
});

test('daily puzzle card is offered in the lobby', async ({ page }) => {
  await openLobby(page);

  await expect(page.getByRole('heading', { name: 'Daily puzzle' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Play today's puzzle/i })).toBeEnabled({
    timeout: 25_000,
  });
});

test('standings drawer opens and closes with Escape', async ({ page }) => {
  await openLobby(page);

  await page.getByRole('button', { name: 'Open leaderboard' }).click();
  await expect(page.getByRole('heading', { name: 'Standings' })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Standings' })).toBeHidden();
});

test('two active players auto-match by Elo in queue and start a duel', async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  try {
    await Promise.all([openLobby(pageA), openLobby(pageB)]);
    const matchBtnA = pageA.getByRole('button', { name: 'Find Elo match' });
    const matchBtnB = pageB.getByRole('button', { name: 'Find Elo match' });
    await expect(matchBtnA).toBeEnabled({ timeout: 15_000 });
    await expect(matchBtnB).toBeEnabled({ timeout: 15_000 });

    await matchBtnA.click();
    await expect(pageA.getByText(/matching active rivals/)).toBeVisible({ timeout: 5_000 });

    await matchBtnB.click();
    await Promise.all([
      expect(pageA.getByRole('button', { name: /^Card 1:/ })).toBeVisible({ timeout: 10_000 }),
      expect(pageB.getByRole('button', { name: /^Card 1:/ })).toBeVisible({ timeout: 10_000 }),
    ]);

    await pageA.getByRole('button', { name: /^Card 1:/ }).click();
    await pageA.getByRole('button', { name: 'Operator +' }).click();
    await pageA.getByRole('button', { name: /^Card 2:/ }).click();
    await expect(pageA.getByText(/1 \/ 3 merges/)).toBeVisible({ timeout: 5_000 });
  } finally {
    await Promise.all([ctxA.close(), ctxB.close()]);
  }
});
