import { expect, test } from '@playwright/test';
import { expectTexts, newBoard, writeNote } from './helpers.ts';

test('looks back, restores an earlier version, and can undo that', async ({ page }) => {
  await newBoard(page);
  await writeNote(page, [300, 200], 'first');
  const history = page.getByRole('button', { name: 'Look back at earlier versions' });
  // Opening the history takes a note of how things are now, so there is no need to wait.
  await history.click();
  await expect(page.getByText('The latest version')).toBeVisible();
  await page.keyboard.press('Escape');
  await writeNote(page, [600, 200], 'second');
  await history.click();

  const moment = page.getByRole('slider', { name: 'Moment' });
  await expect(moment).toHaveValue('1');
  await moment.press('ArrowLeft');
  await expect(page.getByText('1 of 2')).toBeVisible();
  await page.getByRole('button', { name: 'Restore' }).click();
  await expectTexts(page, ['first']);
  await page.keyboard.press('Control+z');
  await expectTexts(page, ['first', 'second']);
});

test('plays the example from its beginning', async ({ page }) => {
  await page.goto('/#/example');
  await page.getByRole('button', { name: 'Look back at earlier versions' }).click();
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText(/^\d+ of \d+$/)).toBeVisible();
  await expect(page.getByText('The latest version')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Back to now' }).click();
  await expect(page.getByRole('slider', { name: 'Moment' })).toHaveCount(0);
});
