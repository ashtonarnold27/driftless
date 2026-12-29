import { expect, test } from '@playwright/test';
import { click, drag, expectTexts, newBoard, readBoard, useTool, writeNote } from './helpers.ts';

test('draws shapes, and undoes and redoes them', async ({ page }) => {
  await newBoard(page);
  await useTool(page, 'Rectangle');
  await drag(page, [200, 200], [400, 320]);
  await useTool(page, 'Draw');
  await drag(page, [500, 200], [700, 400]);
  await writeNote(page, [300, 500], 'hello');
  const kinds = async () => (await readBoard(page)).map(({ kind }) => kind);
  expect(await kinds()).toEqual(['rect', 'ink', 'note']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await kinds()).toEqual(['rect']);
  await page.getByRole('button', { name: 'Redo' }).click();
  await page.getByRole('button', { name: 'Redo' }).click();
  await expectTexts(page, ['hello']);
});

test('keeps a board and its name after a reload', async ({ page }) => {
  await newBoard(page);
  await page.getByLabel('Board name').fill('Trip');
  await page.getByLabel('Board name').press('Enter');
  await writeNote(page, [400, 300], 'still here');
  await page.waitForTimeout(400);
  await page.reload();
  await expectTexts(page, ['still here']);
  await expect(page.getByLabel('Board name')).toHaveValue('Trip');
  await page.getByRole('link', { name: 'All boards' }).click();
  await expect(page.getByRole('link', { name: /Trip/ })).toBeVisible();
});

test('recolors the selection and duplicates it', async ({ page }) => {
  await newBoard(page);
  await useTool(page, 'Ellipse');
  await drag(page, [200, 200], [400, 320]);
  await page.getByRole('button', { name: 'red', exact: true }).click();
  await page.getByRole('button', { name: 'Duplicate' }).click();
  expect((await readBoard(page)).map(({ color }) => color)).toEqual(['red', 'red']);
});

test('merges a board file that was edited somewhere else', async ({ page, browser }) => {
  await newBoard(page);
  await writeNote(page, [300, 200], 'from the start');
  const save = async (on: typeof page) => {
    await on.getByRole('button', { name: 'Export' }).click();
    const [download] = await Promise.all([
      on.waitForEvent('download'),
      on.getByRole('button', { name: /Board file/ }).click(),
    ]);
    return download.path();
  };
  const sent = await save(page);

  const elsewhere = await (await browser.newContext()).newPage();
  await elsewhere.goto('/');
  await elsewhere.locator('input[type=file]').setInputFiles({
    name: 'Trip.driftless',
    mimeType: 'application/octet-stream',
    buffer: await (await import('node:fs/promises')).readFile(sent),
  });
  await expectTexts(elsewhere, ['from the start']);
  await writeNote(elsewhere, [500, 500], 'added by a friend');
  const returned = await save(elsewhere);

  await writeNote(page, [700, 200], 'added meanwhile');
  await page.waitForTimeout(400);
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'Trip.driftless',
    mimeType: 'application/octet-stream',
    buffer: await (await import('node:fs/promises')).readFile(returned),
  });
  await expectTexts(page, ['from the start', 'added by a friend', 'added meanwhile']);
});

test('opens the example, whose arrows follow what they point at', async ({ page }) => {
  await page.goto('/#/example');
  await expect(page.getByLabel('Board name')).toHaveValue('A weekend in the Driftless');
  expect((await readBoard(page)).filter(({ kind }) => kind === 'arrow')).toHaveLength(5);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
});

test('writes where somebody double-clicks, and leaves no trace of text never written', async ({
  page,
}) => {
  await newBoard(page);
  const surface = page.getByRole('application');
  await surface.dblclick({ position: { x: 300, y: 300 } });
  await page.keyboard.type('plain words');
  await click(page, [600, 600]);
  await expectTexts(page, ['plain words']);
  await surface.dblclick({ position: { x: 700, y: 500 } });
  await click(page, [900, 650]);
  expect(await readBoard(page)).toHaveLength(1);
});

test('looks the same after partial repaints as after drawing everything again', async ({
  page,
}) => {
  await page.goto('/#/example');
  await expect(page.getByLabel('Board name')).toHaveValue('A weekend in the Driftless');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.mouse.move(700, 400);
  for (const [dx, dy] of [
    [33, 0],
    [-71, 48],
    [13, -90],
  ] as const) {
    await page.mouse.wheel(dx, dy);
    await page.waitForTimeout(50);
  }
  await useTool(page, 'Rectangle');
  await drag(page, [200, 450], [320, 560]);
  await drag(page, [260, 500], [560, 330]);
  await page.keyboard.press('Escape');
  // Compared inside the page, because a million pixels are slow to bring out of it.
  const keep = () =>
    page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const canvas = document.querySelector('.stage canvas') as HTMLCanvasElement;
      const context = canvas.getContext('2d') as CanvasRenderingContext2D;
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const store = window as unknown as { kept?: Uint8ClampedArray };
      const before = store.kept;
      store.kept = data;
      let different = 0;
      for (let i = 0; before && i < data.length; i += 4) {
        if (Math.abs((data[i] ?? 0) - (before[i] ?? 0)) > 24) different++;
      }
      return different;
    });
  await keep();
  await page.evaluate(() => {
    const store = window as unknown as { kept?: unknown; partial?: unknown };
    store.partial = store.kept;
  });
  // A change of theme and back draws the whole board from nothing.
  await page.getByRole('button', { name: /day and night/ }).click();
  expect(await keep()).toBeGreaterThan(100_000);
  await page.getByRole('button', { name: /day and night/ }).click();
  await page.evaluate(() => {
    const store = window as unknown as { kept?: unknown; partial?: unknown };
    store.kept = store.partial;
  });
  const different = await keep();
  // The browser softens the edge of a long curve slightly differently when only part of it is drawn.
  // That comes to about a hundred pixels here. Missing one repaint comes to thousands.
  expect(different).toBeLessThan(400);
});

test('adds a picture, and shows it to somebody else', async ({ page, context }) => {
  const url = await newBoard(page);
  const other = await context.newPage();
  await other.goto(url);
  const png = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(3000, 1500);
    const context = canvas.getContext('2d');
    if (!context) return [];
    context.fillStyle = '#ff0000';
    context.fillRect(0, 0, 3000, 1500);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  await page
    .getByLabel('Picture files')
    .setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  for (const each of [page, other]) {
    await expect
      .poll(async () => (await readBoard(each)).map(({ kind }) => kind))
      .toEqual(['image']);
    await each.bringToFront();
    await expect
      .poll(() =>
        each.evaluate(() => {
          const canvas = document.querySelector<HTMLCanvasElement>('[role=application] canvas');
          const middle = [(canvas?.width ?? 0) / 2, (canvas?.height ?? 0) / 2] as const;
          return [...(canvas?.getContext('2d')?.getImageData(...middle, 1, 1).data ?? [])];
        }),
      )
      .toEqual([255, 0, 0, 255].map((value) => expect.closeTo(value, -1)));
  }
});

test('opens with no network at all, with the board still in it', async ({ page, context }) => {
  const url = await newBoard(page);
  await writeNote(page, [400, 300], 'on the plane');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(400);
  await context.setOffline(true);
  await page.goto('about:blank');
  await page.goto(url);
  await expectTexts(page, ['on the plane']);
});

test('deletes a board only after asking', async ({ page }) => {
  await newBoard(page);
  await writeNote(page, [400, 300], 'draft');
  await page.getByRole('link', { name: 'All boards' }).click();
  const board = page.getByRole('link', { name: /Untitled board/ });
  await page.getByRole('button', { name: 'Delete Untitled board' }).click();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(board).toBeVisible();
  await page.getByRole('button', { name: 'Delete Untitled board' }).click();
  await page.getByRole('button', { name: 'Delete board' }).click();
  await expect(board).toHaveCount(0);
});

test('copies and pastes with the real clipboard', async ({ page }) => {
  await newBoard(page);
  await writeNote(page, [400, 300], 'again');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  await expectTexts(page, ['again', 'again']);
});

test('writes on an arrow, and keeps the words on it', async ({ page }) => {
  await newBoard(page);
  await useTool(page, 'Arrow');
  await drag(page, [200, 200], [600, 200]);
  await page.keyboard.press('Enter');
  await page.keyboard.type('then');
  await page.keyboard.press('Escape');
  expect((await readBoard(page)).map(({ kind, text }) => [kind, text])).toEqual([
    ['arrow', 'then'],
  ]);
  await expect(page.getByRole('list', { name: 'What is on the board' })).toHaveText(
    'Black arrow: then',
  );
});
