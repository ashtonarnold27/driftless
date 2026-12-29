import type { Point } from '@driftless/board';

export type Field = (x: number, y: number) => number;

export interface Grid {
  readonly x: number;
  readonly y: number;
  readonly columns: number;
  readonly rows: number;
  readonly step: number;
}

/**
 * Lines of equal height across a field, by marching squares. Each cell of the grid is crossed by up
 * to two short segments, which are then joined end to end into long lines.
 */
export function contourLines(field: Field, grid: Grid, level: number): Point[][] {
  const { columns, rows, step } = grid;
  const heights: number[] = [];
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      heights.push(field(grid.x + column * step, grid.y + row * step) - level);
    }
  }
  const at = (column: number, row: number) => heights[row * (columns + 1) + column] as number;

  // Every crossing lies on one edge of the grid, and the edge's number identifies it exactly. That
  // makes joining segments a lookup, where comparing coordinates would need a tolerance.
  const points = new Map<number, Point>();
  const links = new Map<number, number[]>();
  const across = (column: number, row: number) => (row * (columns + 1) + column) * 2;
  const down = (column: number, row: number) => across(column, row) + 1;
  const cross = (edge: number, column: number, row: number, isAcross: boolean): number => {
    if (!points.has(edge)) {
      const a = at(column, row);
      const b = isAcross ? at(column + 1, row) : at(column, row + 1);
      const t = a / (a - b);
      points.set(edge, {
        x: grid.x + (column + (isAcross ? t : 0)) * step,
        y: grid.y + (row + (isAcross ? 0 : t)) * step,
      });
    }
    return edge;
  };
  const link = (a: number, b: number) => {
    links.set(a, [...(links.get(a) ?? []), b]);
    links.set(b, [...(links.get(b) ?? []), a]);
  };

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const corners = [
        at(column, row),
        at(column + 1, row),
        at(column + 1, row + 1),
        at(column, row + 1),
      ];
      const code = corners.reduce((sum, height, i) => sum + (height > 0 ? 1 << i : 0), 0);
      if (code === 0 || code === 15) continue;
      const top = () => cross(across(column, row), column, row, true);
      const right = () => cross(down(column + 1, row), column + 1, row, false);
      const bottom = () => cross(across(column, row + 1), column, row + 1, true);
      const left = () => cross(down(column, row), column, row, false);
      if (code === 1 || code === 14) link(left(), top());
      else if (code === 2 || code === 13) link(top(), right());
      else if (code === 4 || code === 11) link(right(), bottom());
      else if (code === 8 || code === 7) link(bottom(), left());
      else if (code === 3 || code === 12) link(left(), right());
      else if (code === 6 || code === 9) link(top(), bottom());
      else {
        // A saddle: opposite corners are high. The middle of the cell says which pair is joined.
        const isMiddleHigh = corners.reduce((sum, height) => sum + height, 0) > 0;
        if ((code === 5) === isMiddleHigh) {
          link(top(), right());
          link(bottom(), left());
        } else {
          link(left(), top());
          link(right(), bottom());
        }
      }
    }
  }
  return joinLinks(points, links);
}

function joinLinks(points: Map<number, Point>, links: Map<number, number[]>): Point[][] {
  const lines: Point[][] = [];
  const seen = new Set<number>();
  const walk = (start: number) => {
    const line: Point[] = [];
    let here: number | undefined = start;
    while (here !== undefined && !seen.has(here)) {
      seen.add(here);
      line.push(points.get(here) as Point);
      here = links.get(here)?.find((next) => !seen.has(next));
    }
    return line;
  };
  // Lines that run off the grid have two loose ends. Start from those, then take the closed loops.
  for (const [edge, ends] of links)
    if (ends.length === 1 && !seen.has(edge)) lines.push(walk(edge));
  for (const edge of links.keys()) {
    if (seen.has(edge)) continue;
    const loop = walk(edge);
    loop.push(loop[0] as Point);
    lines.push(loop);
  }
  return lines;
}
