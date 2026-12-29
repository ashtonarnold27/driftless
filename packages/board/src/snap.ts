import type { Box } from './geometry.ts';

/** A line drawn to show what a moving shape has lined up with. */
export interface Guide {
  readonly axis: 'x' | 'y';
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

export interface Snap {
  readonly dx: number;
  readonly dy: number;
  readonly guides: readonly Guide[];
}

/** Nudges a box so that an edge or its middle lines up with a neighbour's, if one is close. */
export function snapBox(moving: Box, others: readonly Box[], reach: number): Snap {
  const x = closest(stops(moving.x, moving.w), others, reach, (box) => stops(box.x, box.w));
  const y = closest(stops(moving.y, moving.h), others, reach, (box) => stops(box.y, box.h));
  const moved = { ...moving, x: moving.x + (x?.by ?? 0), y: moving.y + (y?.by ?? 0) };
  const guides: Guide[] = [];
  if (x) {
    const boxes = [moved, x.other];
    guides.push({
      axis: 'x',
      at: x.at,
      from: Math.min(...boxes.map((box) => box.y)),
      to: Math.max(...boxes.map((box) => box.y + box.h)),
    });
  }
  if (y) {
    const boxes = [moved, y.other];
    guides.push({
      axis: 'y',
      at: y.at,
      from: Math.min(...boxes.map((box) => box.x)),
      to: Math.max(...boxes.map((box) => box.x + box.w)),
    });
  }
  return { dx: x?.by ?? 0, dy: y?.by ?? 0, guides };
}

function stops(start: number, length: number): readonly number[] {
  return [start, start + length / 2, start + length];
}

function closest(
  own: readonly number[],
  others: readonly Box[],
  reach: number,
  stopsOf: (box: Box) => readonly number[],
): { by: number; at: number; other: Box } | null {
  let best: { by: number; at: number; other: Box } | null = null;
  for (const other of others) {
    for (const at of stopsOf(other)) {
      for (const stop of own) {
        const by = at - stop;
        if (Math.abs(by) <= reach && (!best || Math.abs(by) < Math.abs(best.by))) {
          best = { by, at, other };
        }
      }
    }
  }
  return best;
}
