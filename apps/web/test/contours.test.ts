import { describe, expect, it } from 'vitest';
import { contourLines } from '../src/contours.ts';

const grid = { x: -10, y: -10, columns: 40, rows: 40, step: 0.5 };

describe('contour lines', () => {
  it('traces a round hill as one closed circle', () => {
    const lines = contourLines((x, y) => 6 - Math.hypot(x, y), grid, 0);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.[0]).toEqual(lines[0]?.at(-1));
    for (const { x, y } of lines[0] ?? []) expect(Math.hypot(x, y)).toBeCloseTo(6, 1);
  });

  it('separates two summits, and joins them lower down', () => {
    const hills = (x: number, y: number) => {
      return Math.exp(-((x - 4) ** 2 + y * y) / 8) + Math.exp(-((x + 4) ** 2 + y * y) / 8);
    };
    expect(contourLines(hills, grid, 0.8)).toHaveLength(2);
    expect(contourLines(hills, grid, 0.15)).toHaveLength(1);
  });

  it('leaves a line open where it runs off the edge', () => {
    const [line, another] = contourLines((x) => x, { ...grid, x: -9.8 }, 0);
    expect(another).toBeUndefined();
    expect(line).toHaveLength(41);
  });
});
