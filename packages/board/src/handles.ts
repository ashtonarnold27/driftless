import type { Box, Point } from './geometry.ts';

/** Each handle as a direction from the middle: -1 is left or top, 1 is right or bottom. */
export const BOX_HANDLES = [
  { x: -1, y: -1 },
  { x: 0, y: -1 },
  { x: 1, y: -1 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: 0 },
] as const satisfies readonly Point[];

export type BoxHandle = (typeof BOX_HANDLES)[number];

export type Handle =
  | { readonly type: 'box'; readonly handle: BoxHandle }
  | { readonly type: 'arrow'; readonly part: 'from' | 'to' | 'bend' };

export function handlePosition(box: Box, handle: BoxHandle): Point {
  return {
    x: box.x + (box.w * (handle.x + 1)) / 2,
    y: box.y + (box.h * (handle.y + 1)) / 2,
  };
}

export interface ResizeOptions {
  readonly keepRatio: boolean;
  readonly fromCenter: boolean;
}

/** The box after dragging one handle to a point. It stops at `min` instead of turning inside out. */
export function resizeBox(
  box: Box,
  handle: BoxHandle,
  to: Point,
  { keepRatio, fromCenter }: ResizeOptions,
  min = 8,
): Box {
  const anchor = fromCenter
    ? { x: box.x + box.w / 2, y: box.y + box.h / 2 }
    : handlePosition(box, { x: -handle.x, y: -handle.y } as BoxHandle);
  const factor = fromCenter ? 2 : 1;
  let w = handle.x === 0 ? box.w : Math.max((to.x - anchor.x) * handle.x * factor, min);
  let h = handle.y === 0 ? box.h : Math.max((to.y - anchor.y) * handle.y * factor, min);
  if (keepRatio) {
    const [sx, sy] = [w / Math.max(box.w, 0.01), h / Math.max(box.h, 0.01)];
    const scale = handle.x === 0 ? sy : handle.y === 0 ? sx : Math.max(sx, sy);
    [w, h] = [box.w * scale, box.h * scale];
  }
  const place = (at: number, size: number, direction: number) =>
    fromCenter || direction === 0 ? at - size / 2 : direction > 0 ? at : at - size;
  return { x: place(anchor.x, w, handle.x), y: place(anchor.y, h, handle.y), w, h };
}

export function handleCursor(handle: Handle): string {
  if (handle.type === 'arrow') return 'grab';
  const { x, y } = handle.handle;
  if (x === 0) return 'ns-resize';
  if (y === 0) return 'ew-resize';
  return x === y ? 'nwse-resize' : 'nesw-resize';
}
