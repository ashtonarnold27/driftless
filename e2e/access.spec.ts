import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { newBoard, readBoard } from './helpers.ts';

const said = (page: Page) => page.getByRole('status', { name: 'What just happened' });
const outline = (page: Page) => page.getByRole('list', { name: 'What is on the board' });

test('a diagram can be made and read without a pointer or a screen', async ({ page }) => {
  await newBoard(page);
  await page.getByRole('application', { name: 'Board' }).focus();
  const write = async (words: string) => {
    await page.keyboard.press('n');
    await expect(said(page)).toHaveText('note tool. Press Enter to put one down.');
    await page.keyboard.press('Enter');
    await page.keyboard.type(words);
    await page.keyboard.press('Escape');
    await expect(said(page)).toHaveText(new RegExp(`Yellow note: ${words}. \\d of \\d`));
  };
  await write('Tea');
  await write('Milk');

  await page.keyboard.press('c');
  await expect(said(page)).toHaveText(/^Connecting from here/);
  await page.keyboard.press('Shift+Tab');
  await expect(said(page)).toHaveText('Yellow note: Tea. 1 of 2');
  await page.keyboard.press('c');
  await expect(said(page)).toHaveText('Black arrow from Milk to Tea. 3 of 3');
  await expect(outline(page).getByRole('listitem')).toHaveText([
    'Yellow note: Tea',
    'Yellow note: Milk',
    'Black arrow from Milk to Tea',
  ]);

  await page.keyboard.press('Shift+Tab');
  await expect(said(page)).toHaveText('Yellow note: Milk. 2 of 3');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(said(page)).toHaveText(/^-?\d+ across, -?\d+ down$/);
  await page.keyboard.press('Delete');
  await expect(said(page)).toHaveText('Deleted: Yellow note: Milk');
  expect(await readBoard(page)).toHaveLength(2);
});

test('the keyboard can leave the board, at its end or at once', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari skips buttons on Tab unless told otherwise');
  await page.goto('/#/example');
  const board = page.getByRole('application', { name: 'Board' });
  await expect(outline(page).getByRole('listitem').first()).toBeAttached();
  await board.focus();
  await page.keyboard.press('Tab');
  await expect(said(page)).toHaveText(/1 of \d+/);
  await expect(board).toBeFocused();
  // Once to let go of the shape, and once more to let go of the board.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(board).not.toBeFocused();

  await board.focus();
  const count = await outline(page).getByRole('listitem').count();
  for (let i = 0; i < count; i++) await page.keyboard.press('Tab');
  await expect(board).toBeFocused();
  await expect(said(page)).toHaveText(new RegExp(`${count} of ${count}`));
  await page.keyboard.press('Tab');
  await expect(board).not.toBeFocused();
});

for (const scheme of ['light', 'dark'] as const) {
  test(`has nothing that an automatic check objects to, by ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const found: string[] = [];
    const check = async (place: string) => {
      const { violations } = await new AxeBuilder({ page }).analyze();
      for (const { id, nodes } of violations) found.push(`${place}: ${id} ${nodes[0]?.html}`);
    };
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'New board' })).toBeVisible();
    await check('home');
    await page.goto('/#/example');
    await page.getByRole('application', { name: 'Board' }).focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('region', { name: 'Style' })).toBeVisible();
    await check('board');
    for (const name of ['Share', 'Export', 'Shortcuts']) {
      await page.getByRole('button', { name, exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await check(name);
      await page.keyboard.press('Escape');
    }
    await page.getByRole('button', { name: /Look back/ }).click();
    await expect(page.getByRole('slider')).toBeVisible();
    await check('history');
    await page.goto('/#/lab');
    await expect(page.getByText('Two different boards')).toBeVisible({ timeout: 15_000 });
    await check('lab');
    expect(found).toEqual([]);
  });
}
