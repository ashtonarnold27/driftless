import { type Box, intersects } from './geometry.ts';

/**
 * Finds what is in an area without looking at everything on the board.
 *
 * Grids of doubling cell size are laid over the same plane, and each item goes into the one whose
 * cells are just larger than it. That way an item never touches more than four cells however big it
 * is, and moving it is a handful of map writes. A single grid would have to choose between huge
 * shapes filling thousands of cells and small ones crowding into one.
 */
export class SpatialIndex {
  readonly #levels = new Map<number, Map<string, Set<string>>>();
  readonly #items = new Map<string, { box: Box; level: number }>();

  get size(): number {
    return this.#items.size;
  }

  set(id: string, box: Box): void {
    this.delete(id);
    const level = Math.max(Math.ceil(Math.log2(Math.max(box.w, box.h, 1))), 5);
    let cells = this.#levels.get(level);
    if (!cells) {
      cells = new Map();
      this.#levels.set(level, cells);
    }
    for (const key of cellsUnder(box, level)) {
      const cell = cells.get(key);
      if (cell) cell.add(id);
      else cells.set(key, new Set([id]));
    }
    this.#items.set(id, { box, level });
  }

  delete(id: string): void {
    const item = this.#items.get(id);
    if (!item) return;
    this.#items.delete(id);
    const cells = this.#levels.get(item.level);
    if (!cells) return;
    for (const key of cellsUnder(item.box, item.level)) {
      const cell = cells.get(key);
      cell?.delete(id);
      if (cell?.size === 0) cells.delete(key);
    }
    if (cells.size === 0) this.#levels.delete(item.level);
  }

  query(area: Box): Set<string> {
    const found = new Set<string>();
    const add = (cell: Iterable<string>) => {
      for (const id of cell) {
        if (intersects((this.#items.get(id) as { box: Box }).box, area)) found.add(id);
      }
    };
    for (const [level, cells] of this.#levels) {
      const size = 2 ** level;
      const across = (area.w / size + 2) * (area.h / size + 2);
      // Zoomed far out, the area covers more cells than there are, so walk the cells instead.
      if (across > cells.size) for (const cell of cells.values()) add(cell);
      else for (const key of cellsUnder(area, level)) add(cells.get(key) ?? []);
    }
    return found;
  }
}

function* cellsUnder({ x, y, w, h }: Box, level: number): Generator<string> {
  const size = 2 ** level;
  for (let row = Math.floor(y / size); row <= Math.floor((y + h) / size); row++) {
    for (let column = Math.floor(x / size); column <= Math.floor((x + w) / size); column++) {
      yield `${column}:${row}`;
    }
  }
}
