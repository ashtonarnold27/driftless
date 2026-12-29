import { expect, type Page, test } from '@playwright/test';
import { expectTexts, newBoard, readBoard, type Spot, useTool } from './helpers.ts';

interface Contact {
  readonly id: number;
  readonly kind: 'touch' | 'pen';
  readonly type: 'pointerdown' | 'pointermove' | 'pointerup';
  readonly at: Spot;
}

/** Playwright can only tap, so anything longer is made of the events that a browser would send. */
async function perform(page: Page, contacts: Contact[]): Promise<void> {
  await page.getByRole('application').evaluate((surface, all) => {
    // Only a real finger can be captured, and these are not real.
    surface.setPointerCapture = () => {};
    const { left, top } = surface.getBoundingClientRect();
    for (const { id, kind, type, at } of all) {
      surface.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: kind,
          isPrimary: id === 1,
          bubbles: true,
          cancelable: true,
          clientX: left + at[0],
          clientY: top + at[1],
          pressure: type === 'pointerup' ? 0 : 0.5,
          button: type === 'pointermove' ? -1 : 0,
        }),
      );
    }
  }, contacts);
}

function stroke(id: number, kind: 'touch' | 'pen', from: Spot, to: Spot): Contact[] {
  const steps = Array.from({ length: 10 }, (_, i): Contact => {
    const share = (i + 1) / 10;
    const at = [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share] as const;
    return { id, kind, type: 'pointermove', at };
  });
  return [
    { id, kind, type: 'pointerdown', at: from },
    ...steps,
    { id, kind, type: 'pointerup', at: to },
  ];
}

async function tap(page: Page, [x, y]: Spot): Promise<void> {
  const box = await page.getByRole('application').boundingBox();
  await page.touchscreen.tap((box?.x ?? 0) + x, (box?.y ?? 0) + y);
}

const kinds = async (page: Page) => (await readBoard(page)).map(({ kind }) => kind);

test('fits every control on the screen, large enough to touch', async ({ page }) => {
  await newBoard(page);
  const width = page.viewportSize()?.width ?? 0;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
  for (const tool of await page.getByRole('toolbar', { name: 'Tools' }).getByRole('button').all()) {
    const box = await tool.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    expect(box?.width).toBeGreaterThanOrEqual(26);
    expect(box?.height).toBeGreaterThanOrEqual(36);
  }
});

test('writes a note with taps', async ({ page }) => {
  await newBoard(page);
  await useTool(page, 'Note');
  await tap(page, [180, 200]);
  await expect(page.getByLabel('Shape text')).toBeFocused();
  await page.keyboard.type('hello');
  await tap(page, [180, 480]);
  await expect(page.getByLabel('Shape text')).toHaveCount(0);
  await expectTexts(page, ['hello']);
});

test('opens a note for writing on a double tap', async ({ page }) => {
  await newBoard(page);
  await useTool(page, 'Rectangle');
  await perform(page, stroke(1, 'touch', [100, 150], [250, 300]));
  await useTool(page, 'Rectangle');
  await useTool(page, 'Select');
  await tap(page, [102, 220]);
  await tap(page, [102, 220]);
  await expect(page.getByLabel('Shape text')).toBeFocused();
  await page.keyboard.type('twice');
  await expectTexts(page, ['twice']);
  expect(await kinds(page)).toEqual(['rect']);
});

test('draws with one finger and moves the paper with two', async ({ page }) => {
  await newBoard(page);
  await useTool(page, 'Draw');
  await perform(page, stroke(1, 'touch', [60, 100], [260, 300]));
  expect(await kinds(page)).toEqual(['ink']);
  const at = (id: number, type: Contact['type'], spot: Spot): Contact => ({
    id,
    kind: 'touch',
    type,
    at: spot,
  });
  await perform(page, [
    at(1, 'pointerdown', [100, 200]),
    at(1, 'pointermove', [102, 200]),
    at(2, 'pointerdown', [200, 200]),
    at(1, 'pointermove', [50, 200]),
    at(2, 'pointermove', [250, 200]),
    at(1, 'pointerup', [50, 200]),
    at(2, 'pointerup', [250, 200]),
  ]);
  expect(await kinds(page)).toEqual(['ink']);
});

test('lets a hand rest on the glass while a pen draws', async ({ page }) => {
  await newBoard(page);
  await useTool(page, 'Draw');
  const [down, ...rest] = stroke(1, 'pen', [60, 100], [260, 300]);
  const palm = (id: number, type: Contact['type']): Contact => ({
    id,
    kind: 'touch',
    type,
    at: [300, 380 + id * 10],
  });
  await perform(page, [
    down as Contact,
    palm(2, 'pointerdown'),
    palm(3, 'pointerdown'),
    palm(3, 'pointermove'),
    ...rest,
    palm(2, 'pointerup'),
    palm(3, 'pointerup'),
  ]);
  expect(await kinds(page)).toEqual(['ink']);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await kinds(page)).toEqual([]);
});

test('fits an invitation on the screen, with its code to scan', async ({ page }) => {
  await newBoard(page);
  await page.getByRole('button', { name: 'Share' }).tap();
  await page.getByRole('button', { name: 'Start sharing' }).tap();
  await page.getByText('Or scan it with a phone').tap();
  await expect(page.getByRole('img', { name: 'QR code of the link' })).toBeVisible();
  const dialog = page.getByRole('dialog');
  expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
});
