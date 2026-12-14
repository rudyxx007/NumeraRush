import { stat } from 'node:fs/promises';
import { type Page, expect, test } from '@playwright/test';

/** The first-run coach marks open on a fresh profile; close them to reach the lobby. */
async function openLobby(page: Page): Promise<void> {
  await page.goto('/');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible().catch(() => false)) {
    await skip.click();
  }
}

const GLYPH_TO_BUTTON: Record<string, string> = {
  '+': 'Operator +',
  '\u2212': 'Operator \u2212',
  '-': 'Operator \u2212',
  '\u00d7': 'Operator \u00d7',
  '\u00f7': 'Operator \u00f7',
};

function parseHint(text: string): { first: number; second: number; button: string } {
  const match = /^Cards (\d+) and (\d+): (.+)$/.exec(text.trim());
  if (!match?.[1] || !match[2] || !match[3]) {
    throw new Error(`Hint text did not match the expected shape: ${text}`);
  }
  const [, firstText, secondText, step] = match;
  const glyph = ['+', '\u00d7', '\u00f7', '\u2212', '-'].find((symbol) =>
    step.includes(` ${symbol} `),
  );
  const button = glyph ? GLYPH_TO_BUTTON[glyph] : undefined;
  if (!glyph || !button) {
    throw new Error(`Hint step has no operator: ${step}`);
  }
  return { first: Number(firstText), second: Number(secondText), button };
}

async function mergeCounts(page: Page): Promise<{ done: number; required: number }> {
  const board = page.locator('section.sheet', {
    has: page.getByRole('heading', { name: 'Your board' }),
  });
  const text =
    (await board
      .getByText(/\d+ \/ \d+ merges/)
      .first()
      .textContent()) ?? '';
  const match = /(\d+) \/ (\d+) merges/.exec(text);
  if (!match?.[1] || !match[2]) throw new Error(`Merge counter not found in: ${text}`);
  return { done: Number(match[1]), required: Number(match[2]) };
}

test('practice replay steps the board and Share result downloads a PNG', async ({ page }) => {
  test.setTimeout(120_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await openLobby(page);

  const startPractice = page.getByRole('button', { name: 'Start practice' });
  await expect(startPractice).toBeEnabled({ timeout: 25_000 });
  await startPractice.click();

  await expect(page.getByRole('heading', { name: 'Practice hints' })).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.getByRole('button', { name: /^Card 1:/ })).toBeVisible({ timeout: 10_000 });

  // Follow the verified hints until the round is solved.
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const { done, required } = await mergeCounts(page);
    if (done >= required) break;

    await page.getByRole('button', { name: /^(Show a hint|Next step)$/ }).click();
    const hintText = page.getByText(/^Cards \d and \d: /);
    await expect(hintText).toBeVisible({ timeout: 5_000 });
    const { first, second, button } = parseHint((await hintText.textContent()) ?? '');

    await page.getByRole('button', { name: new RegExp(`^Card ${first}:`) }).click();
    await page.getByRole('button', { name: button }).click();
    await page.getByRole('button', { name: new RegExp(`^Card ${second}:`) }).click();

    await expect
      .poll(async () => (await mergeCounts(page)).done, { timeout: 5_000 })
      .toBe(done + 1);
  }

  const { done, required } = await mergeCounts(page).catch(() => ({ done: 0, required: 0 }));
  expect(required).toBeGreaterThan(0);
  expect(done).toBe(required);

  // The round summary closes after its pause, then the match-over dialog opens.
  const matchOver = page.getByRole('dialog', { name: 'Match results' });
  await expect(matchOver).toBeVisible({ timeout: 20_000 });

  // Open the replay and step from the dealt cards to the solved board.
  await matchOver.getByRole('button', { name: 'Watch replay' }).click();
  const replay = page.getByRole('dialog', { name: 'Match replay' });
  await expect(replay.getByRole('heading', { name: /step by step/ })).toBeVisible({
    timeout: 10_000,
  });

  const boardCards = replay.locator('ul[aria-label="Board at this step"] li');
  const startCount = await boardCards.count();
  expect(startCount).toBe(required + 1);
  await expect(replay.getByText(new RegExp(`0 / ${required} merges`))).toBeVisible();

  for (let step = 1; step <= required; step += 1) {
    await replay.getByRole('button', { name: 'Next step' }).click();
    await expect(replay.getByText(new RegExp(`${step} / ${required} merges`))).toBeVisible({
      timeout: 5_000,
    });
    await expect(boardCards).toHaveCount(startCount - step);
  }
  await expect(replay.getByText(/^solved: /)).toBeVisible();

  await replay.getByRole('button', { name: 'Close replay' }).click();
  await expect(replay).toBeHidden({ timeout: 5_000 });

  // Share result saves the card as a PNG download where Web Share is absent.
  const downloadPromise = page.waitForEvent('download', { timeout: 15_000 });
  await matchOver.getByRole('button', { name: 'Share result' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('numerarush-result.png');
  const path = await download.path();
  expect(path).toBeTruthy();
  const info = await stat(path as string);
  expect(info.size).toBeGreaterThan(1_000);
  await expect(matchOver.getByRole('button', { name: 'Saved PNG' })).toBeVisible({
    timeout: 5_000,
  });

  expect(pageErrors).toEqual([]);
});
