import { expect, type Page, test } from '@playwright/test';

async function run(page: Page, title: string): Promise<void> {
  await page.goto('/#/lab');
  await expect(page.getByRole('heading', { name: 'Two different boards' })).toBeVisible();
  if (title !== 'Write in the same note') {
    await page.getByRole('button', { name: title }).click();
    await expect(page.getByRole('heading', { name: 'The wire is cut' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Two different boards' })).toBeVisible();
  }
}

for (const title of [
  'Write in the same note',
  'Move it and recolor it',
  'Drag it two ways',
  'Delete what they edit',
  'Pull an arrow apart',
]) {
  test(`${title}: the copies differ while cut and agree once joined`, async ({ page }) => {
    await run(page, title);
    await expect(page.getByText(/Copy A is missing \d+ write/)).toBeVisible();
    await expect(page.getByText(/Copy B is missing \d+ write/)).toBeVisible();
    await page.getByRole('button', { name: 'Join the wire' }).click();
    await expect(page.getByRole('heading', { name: 'The same again' })).toBeVisible();
    await expect(page.getByText('Copy A is up to date')).toBeVisible();
    await expect(page.locator('.inspector [data-differs]')).toHaveCount(0);
  });
}

test('undoing a deletion brings back what the other copy wrote', async ({ page }) => {
  await run(page, 'Delete what they edit');
  await page.getByRole('button', { name: 'Join the wire' }).click();
  await expect(page.getByRole('cell', { name: 'deleted' })).toHaveCount(2);
  await page.getByRole('application', { name: 'Copy A' }).click({ position: { x: 30, y: 30 } });
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('cell', { name: 'deleted' })).toHaveCount(0);
  await expect(page.getByRole('cell', { name: '“Old plan, now with a canoe”' })).toHaveCount(2);
});
