import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { click, expectTexts, newBoard, readBoard, useTool, writeNote } from './helpers.ts';

async function share(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Share' }).click();
  await page.getByRole('button', { name: 'Start sharing' }).click();
  const link = await page.getByLabel('Link to this board').inputValue();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText('Live')).toBeVisible();
  return link;
}

test('two tabs show the same board without a server', async ({ page, context }) => {
  const url = await newBoard(page);
  const other = await context.newPage();
  await other.goto(url);
  await writeNote(page, [300, 300], 'first tab');
  await expectTexts(other, ['first tab']);
  await writeNote(other, [600, 300], 'second tab');
  await expectTexts(page, ['first tab', 'second tab']);
  await expect(page.getByRole('list', { name: 'People here' }).getByRole('button')).toHaveCount(1);
  await other.close();
  await expect(page.getByRole('list', { name: 'People here' })).toHaveCount(0);
});

test('notices that another tab is gone when it could not say goodbye', async ({
  page,
  context,
}) => {
  const url = await newBoard(page);
  const other = await context.newPage();
  await other.goto(url);
  const people = page.getByRole('list', { name: 'People here' });
  await expect(people.getByRole('button')).toHaveCount(1);
  await other.evaluate(() => {
    BroadcastChannel.prototype.postMessage = () => {};
  });
  await other.close();
  await expect(people).toHaveCount(0);
});

test('two people share a board, lose the network, and merge', async ({ browser }) => {
  const contexts: BrowserContext[] = [await browser.newContext(), await browser.newContext()];
  const [a, b] = [
    await (contexts[0] as BrowserContext).newPage(),
    await (contexts[1] as BrowserContext).newPage(),
  ];
  await newBoard(a);
  await writeNote(a, [300, 200], 'before');
  await b.goto(await share(a));
  await expectTexts(b, ['before']);

  // Playwright's offline switch leaves open sockets alone, so close them as well.
  for (const context of contexts) await context.setOffline(true);
  await a.evaluate(() => dispatchEvent(new Event('offline')));
  await writeNote(a, [300, 500], 'written by A');
  await writeNote(b, [700, 500], 'written by B');
  for (const context of contexts) await context.setOffline(false);

  await expectTexts(a, ['before', 'written by A', 'written by B']);
  await expectTexts(b, ['before', 'written by A', 'written by B']);
  for (const context of contexts) await context.close();
});

test('keeps both sentences when two people type in one note', async ({ page, context }) => {
  const url = await newBoard(page);
  await writeNote(page, [400, 300], 'x');
  const other = await context.newPage();
  await other.goto(url);
  await expectTexts(other, ['x']);
  for (const each of [page, other]) {
    await each.bringToFront();
    await useTool(each, 'Select');
    // The second tab fits the board to its window, so find the note in the middle of what it shows.
    await each.keyboard.press('Shift+Digit1');
    const box = await each.getByRole('application').boundingBox();
    await click(each, [(box?.width ?? 0) / 2, (box?.height ?? 0) / 2]);
    await each.keyboard.press('Enter');
    await expect(each.getByLabel('Shape text')).toBeFocused();
  }
  await Promise.all([
    page.keyboard.type(' one two three', { delay: 25 }),
    other.keyboard.type(' four five six', { delay: 25 }),
  ]);
  await expect
    .poll(async () => (await readBoard(page))[0]?.text)
    .toMatch(/^x( one two three four five six| four five six one two three)$/);
  const written = await readBoard(page);
  await expect.poll(() => readBoard(other)).toEqual(written);
});
