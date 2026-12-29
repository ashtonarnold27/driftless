import { expect, type Page } from '@playwright/test';

/** Positions within the board, clear of the style panel. */
export type Spot = readonly [x: number, y: number];

export async function newBoard(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByRole('link', { name: 'New board' }).click();
  await expect(page.getByText('Pick a tool')).toBeVisible();
  return page.url();
}

async function toPage(page: Page, [x, y]: Spot): Promise<Spot> {
  const box = await page.getByRole('application').boundingBox();
  if (!box) throw new Error('The board is not on the page');
  return [box.x + x, box.y + y];
}

export async function click(page: Page, spot: Spot): Promise<void> {
  await page.mouse.click(...(await toPage(page, spot)));
}

export async function drag(page: Page, from: Spot, to: Spot): Promise<void> {
  await page.mouse.move(...(await toPage(page, from)));
  await page.mouse.down();
  await page.mouse.move(...(await toPage(page, to)), { steps: 8 });
  await page.mouse.up();
}

export async function useTool(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).click();
}

export async function writeNote(page: Page, spot: Spot, text: string): Promise<void> {
  await useTool(page, 'Note');
  await click(page, spot);
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
}

/** What is on the board, read from the clipboard format that copying produces. */
export async function readBoard(
  page: Page,
): Promise<{ kind: string; color: string; text: string }[]> {
  return page.evaluate(() => {
    const surface = document.querySelector<HTMLElement>('[role=application]');
    surface?.focus();
    const isMac = navigator.platform.includes('Mac');
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'a', ctrlKey: !isMac, metaKey: isMac, bubbles: true }),
    );
    const data = new DataTransfer();
    const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true });
    // Firefox ignores this when it is passed to the constructor.
    Object.defineProperty(event, 'clipboardData', { value: data });
    surface?.dispatchEvent(event);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const source = data.getData('text/plain');
    if (!source) return [];
    type Clip = { shapes: { fields: { kind: string; color: string }; text?: string }[] };
    return (JSON.parse(source) as Clip).shapes.map(({ fields, text }) => ({
      kind: fields.kind,
      color: fields.color,
      text: text ?? '',
    }));
  });
}

export async function expectTexts(page: Page, texts: string[]): Promise<void> {
  await expect
    .poll(async () =>
      (await readBoard(page))
        .map(({ text }) => text)
        .filter(Boolean)
        .sort(),
    )
    .toEqual([...texts].sort());
}
