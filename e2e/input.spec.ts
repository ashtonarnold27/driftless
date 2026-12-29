import { expect, test } from '@playwright/test';
import { click, newBoard, readBoard, useTool, writeNote } from './helpers.ts';

// Fingers, screens and input methods can only be imitated through Chromium's own tools.
test.skip(({ browserName }) => browserName !== 'chromium');

test('ignores a third finger that brushes the screen during a pinch', async ({ page, context }) => {
  await newBoard(page);
  await useTool(page, 'Note');
  const device = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) =>
    device.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  await touch('touchStart', [[400, 300]]);
  await touch('touchStart', [
    [400, 300],
    [500, 300],
  ]);
  await touch('touchMove', [
    [300, 300],
    [600, 300],
  ]);
  await touch('touchStart', [
    [300, 300],
    [600, 300],
    [450, 500],
  ]);
  await touch('touchEnd', []);
  await expect(page.getByText('300%')).toBeVisible();
  expect(await readBoard(page)).toEqual([]);
});

test('stays sharp and in place when the window moves to another screen', async ({
  page,
  context,
}) => {
  await newBoard(page);
  await writeNote(page, [400, 300], 'note');
  const device = await context.newCDPSession(page);
  const { width, height } = page.viewportSize() ?? { width: 1280, height: 720 };
  await device.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 2,
    mobile: false,
  });
  // The browser's emulation does not announce the change, but the next frame notices.
  await page.keyboard.press('Shift+Digit1');
  const size = () =>
    page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('[role=application] canvas');
      return (canvas?.width ?? 0) / (canvas?.clientWidth ?? 1);
    });
  await expect.poll(size).toBeCloseTo(2, 1);
});

test('keeps what somebody else wrote while a word is being composed', async ({ page, context }) => {
  const url = await newBoard(page);
  await writeNote(page, [400, 300], 'plan');
  const other = await context.newPage();
  await other.goto(url);
  await other.getByRole('application').waitFor();
  const middle = async (on: typeof page) => {
    await on.keyboard.press('Shift+Digit1');
    const box = await on.getByRole('application').boundingBox();
    await click(on, [(box?.width ?? 0) / 2, (box?.height ?? 0) / 2]);
    await on.keyboard.press('Enter');
    await expect(on.getByLabel('Shape text')).toBeFocused();
  };
  await middle(page);
  const device = await context.newCDPSession(page);
  await device.send('Input.imeSetComposition', { text: 'あ', selectionStart: 1, selectionEnd: 1 });
  await middle(other);
  await other.keyboard.press('Home');
  await other.keyboard.type('our ');
  await device.send('Input.insertText', { text: '亜' });
  await expect.poll(async () => (await readBoard(other))[0]?.text).toBe('our plan亜');
  await expect(page.getByLabel('Shape text')).toHaveValue('our plan亜');
});
