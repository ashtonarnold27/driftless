import type { Measure } from '@driftless/board';

export const BOARD_FONT = "'Shantell Sans Variable', 'Comic Neue', 'Segoe Print', cursive";

/** Widths are measured once at this size and scaled, since they grow in step with the font. */
const REFERENCE = 64;
const MAX_CACHED = 20_000;

let context: CanvasRenderingContext2D | null = null;
const widths = new Map<string, number>();

export const measureText: Measure = (text, size) => {
  let width = widths.get(text);
  if (width === undefined) {
    if (!context) {
      context = document.createElement('canvas').getContext('2d');
      if (context) context.font = `${REFERENCE}px ${BOARD_FONT}`;
    }
    width = context?.measureText(text).width ?? text.length * REFERENCE * 0.5;
    if (widths.size > MAX_CACHED) widths.clear();
    widths.set(text, width);
  }
  return (width * size) / REFERENCE;
};

/** Resolves once the board's font is ready. Anything measured before that has to be done again. */
export async function loadBoardFont(): Promise<void> {
  await document.fonts.load(`${REFERENCE}px 'Shantell Sans Variable'`);
  widths.clear();
  context = null;
}
