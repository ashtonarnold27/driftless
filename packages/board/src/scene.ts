import type { Doc } from '@driftless/crdt';
import { isInside, type Route, routeArrow, type Target } from './connector.ts';
import {
  type Box,
  boxFromPoints,
  containsPoint,
  curveAt,
  distanceToSegment,
  expand,
  type Point,
  union,
} from './geometry.ts';
import { type ArrowShape, type BoxShape, readShape, type Shape, WEIGHTS } from './shape.ts';
import { SpatialIndex } from './spatial.ts';
import { LABEL_WIDTH, layoutText, type Measure } from './text-layout.ts';

/** A shape with everything worked out that drawing and pointing at it need. */
export type Placed = Exclude<Shape, ArrowShape> | PlacedArrow;

export interface PlacedArrow extends ArrowShape {
  readonly route: Route;
  /** Where its words are, or would be. */
  readonly label: Box;
}

const CURVE_STEPS = 16;

/**
 * The board as something to look at: shapes in stacking order, findable by position.
 *
 * It listens to the document and re-reads only what changed. Every shape is an immutable object that
 * is replaced when it changes, so anything drawn from one can be cached against the object itself.
 */
export class Scene {
  readonly doc: Doc;
  readonly #placed = new Map<string, Placed>();
  readonly #boxes = new Map<string, Box>();
  readonly #index = new SpatialIndex();
  /** For each shape, the arrows that stick to it. */
  readonly #arrows = new Map<string, Set<string>>();
  readonly #listeners = new Set<(changed: ReadonlySet<string>, area: Box | null) => void>();
  readonly #stop: () => void;
  #measure: Measure;
  #ordered: Placed[] | null = null;
  #ranks = new Map<string, number>();

  constructor(doc: Doc, measure: Measure) {
    this.doc = doc;
    this.#measure = measure;
    for (const id of doc.entities.keys()) this.#refresh(id);
    for (const [id, shape] of this.#placed) if (shape.kind === 'arrow') this.#refresh(id);
    this.#stop = doc.onChange(({ entities }) => this.#update(entities));
  }

  get size(): number {
    return this.#placed.size;
  }

  /** `area` covers everything that looks different: where shapes were, and where they are now. */
  onChange(listener: (changed: ReadonlySet<string>, area: Box | null) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  dispose(): void {
    this.#stop();
    this.#listeners.clear();
  }

  /** Text has to be laid out again once the real font has loaded. */
  setMeasure(measure: Measure): void {
    this.#measure = measure;
    this.#update(new Set(this.#placed.keys()));
  }

  get(id: string): Placed | undefined {
    return this.#placed.get(id);
  }

  has(id: string): boolean {
    return this.#placed.has(id);
  }

  /** The box around everything that is drawn for a shape. */
  box(id: string): Box | undefined {
    return this.#boxes.get(id);
  }

  bounds(ids: Iterable<string> = this.#placed.keys()): Box | null {
    const boxes: Box[] = [];
    for (const id of ids) {
      const box = this.#boxes.get(id);
      if (box) boxes.push(box);
    }
    return union(boxes);
  }

  /** Bottom to top. */
  ordered(): readonly Placed[] {
    if (!this.#ordered) {
      this.#ordered = [...this.#placed.values()].sort((a, b) =>
        a.z === b.z ? (a.id < b.id ? -1 : 1) : a.z < b.z ? -1 : 1,
      );
      this.#ranks = new Map(this.#ordered.map((shape, rank) => [shape.id, rank]));
    }
    return this.#ordered;
  }

  /** Shapes that touch an area, bottom to top. */
  within(area: Box): Placed[] {
    const ordered = this.ordered();
    const found = this.#index.query(area);
    if (found.size > ordered.length / 4) return ordered.filter(({ id }) => found.has(id));
    return [...found]
      .sort((a, b) => (this.#ranks.get(a) as number) - (this.#ranks.get(b) as number))
      .map((id) => this.#placed.get(id) as Placed);
  }

  /** The topmost shape at a point. */
  hit(point: Point, tolerance: number, accept?: (shape: Placed) => boolean): Placed | null {
    return this.pick(point, tolerance, accept)?.shape ?? null;
  }

  /**
   * The topmost shape at a point, and whether it was touched or only surrounds the point. The inside
   * of an unfilled shape counts only if nothing else is there, so that something drawn within it can
   * still be picked up.
   */
  pick(
    point: Point,
    tolerance: number,
    accept: (shape: Placed) => boolean = () => true,
  ): { readonly shape: Placed; readonly part: 'solid' | 'hollow' } | null {
    const near = this.within(expand({ ...point, w: 0, h: 0 }, tolerance));
    let hollow: Placed | null = null;
    for (const shape of near.reverse()) {
      if (!accept(shape)) continue;
      const part = hitShape(shape, point, tolerance);
      if (part === 'solid') return { shape, part };
      if (part === 'hollow') hollow ??= shape;
    }
    return hollow && { shape: hollow, part: 'hollow' };
  }

  /** Arrows attached to a shape. */
  arrowsAt(id: string): ReadonlySet<string> {
    return this.#arrows.get(id) ?? new Set();
  }

  #update(ids: ReadonlySet<string>): void {
    const changed = new Set(ids);
    for (const id of ids) for (const arrow of this.arrowsAt(id)) changed.add(arrow);
    const before = this.bounds(changed);
    for (const id of ids) this.#refresh(id);
    for (const id of ids) {
      // Refreshing an arrow takes it out of this set and puts it back, so walk over a copy.
      for (const arrow of [...this.arrowsAt(id)]) {
        if (this.#placed.get(id)?.kind !== 'arrow') this.#refresh(arrow);
        changed.add(arrow);
      }
    }
    const area = union([before, this.bounds(changed)].filter((box) => box !== null));
    for (const listener of this.#listeners) listener(changed, area);
  }

  #refresh(id: string): void {
    const previous = this.#placed.get(id);
    if (previous?.kind === 'arrow') this.#attach(previous, false);
    const entity = this.doc.entities.get(id);
    const shape = entity ? readShape(entity) : null;
    if (previous?.z !== shape?.z) this.#ordered = null;
    if (!shape) {
      this.#placed.delete(id);
      this.#boxes.delete(id);
      this.#index.delete(id);
      return;
    }
    if (shape.kind === 'arrow') this.#attach(shape, true);
    const placed = this.#place(shape);
    const box = drawnBox(placed);
    this.#placed.set(id, placed);
    this.#boxes.set(id, box);
    this.#index.set(id, box);
    if (this.#ordered) this.#ordered[this.#ranks.get(id) as number] = placed;
  }

  #place(shape: Shape): Placed {
    if (shape.kind === 'arrow') {
      const route = routeArrow(shape, (id) => this.target(id));
      const { x, y } = curveAt(route.start, route.control, route.end, 0.5);
      const { width: w, height: h } = layoutText(
        shape.text || ' ',
        shape.font,
        LABEL_WIDTH,
        this.#measure,
      );
      return { ...shape, route, label: { x: x - w / 2, y: y - h / 2, w, h } };
    }
    if (shape.kind !== 'text') return shape;
    // Plain text is as large as its words, which depends on the font and so is never stored.
    const { width, height } = layoutText(
      shape.text || ' ',
      shape.font,
      shape.wrap ?? Number.POSITIVE_INFINITY,
      this.#measure,
    );
    return { ...shape, w: shape.wrap ?? Math.max(width, shape.font / 2), h: height } as BoxShape;
  }

  /** A shape that arrows can stick to. */
  target(id: string): Target | null {
    const shape = this.#placed.get(id);
    return shape && shape.kind !== 'arrow' ? shape : null;
  }

  #attach(arrow: ArrowShape, attached: boolean): void {
    for (const { target } of [arrow.from, arrow.to]) {
      if (target === null) continue;
      const arrows = this.#arrows.get(target) ?? new Set();
      if (attached) arrows.add(arrow.id);
      else arrows.delete(arrow.id);
      if (arrows.size > 0) this.#arrows.set(target, arrows);
      else this.#arrows.delete(target);
    }
  }
}

function curvePoints({ start, control, end }: Route): Point[] {
  return Array.from({ length: CURVE_STEPS + 1 }, (_, i) =>
    curveAt(start, control, end, i / CURVE_STEPS),
  );
}

function drawnBox(shape: Placed): Box {
  const line = WEIGHTS[shape.weight];
  if (shape.kind === 'arrow') {
    const box = union(curvePoints(shape.route).map((point) => ({ ...point, w: 0, h: 0 })));
    // The head is wider than the line.
    const drawn = expand(box ?? boxFromPoints(shape.from, shape.to), line * 3 + 6);
    if (!shape.text) return drawn;
    return union([drawn, expand(shape.label, shape.font * 0.15)]) as Box;
  }
  const { x, y, w, h, kind } = shape;
  // Some letters lean a little way out of their line, and a pen pressed hard draws wide.
  const margin = kind === 'text' ? shape.font * 0.15 : kind === 'ink' ? line * 1.25 : line;
  return expand({ x, y, w, h }, margin);
}

function hitShape(shape: Placed, point: Point, tolerance: number): 'solid' | 'hollow' | null {
  const reach = tolerance + WEIGHTS[shape.weight] / 2;
  if (shape.kind === 'arrow' && shape.text && containsPoint(shape.label, point)) return 'solid';
  if (shape.kind === 'arrow') return nearLine(curvePoints(shape.route), point, reach);
  if (shape.kind === 'ink') {
    const local = { x: point.x - shape.origin.x, y: point.y - shape.origin.y };
    return nearLine(shape.points, local, reach);
  }
  if (!isInside(shape, point, tolerance)) return null;
  if (shape.kind === 'text' || shape.kind === 'note' || shape.kind === 'image') return 'solid';
  if (shape.fill !== 'none') return 'solid';
  // Something so small that it is all edge.
  if (Math.min(shape.w, shape.h) < tolerance * 4) return 'solid';
  return isInside(shape, point, -reach) ? 'hollow' : 'solid';
}

function nearLine(points: readonly Point[], point: Point, reach: number): 'solid' | null {
  if (points.length === 1) {
    return containsPoint(expand({ ...(points[0] as Point), w: 0, h: 0 }, reach), point)
      ? 'solid'
      : null;
  }
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1] as Point, points[i] as Point];
    if (distanceToSegment(point, a, b) <= reach) return 'solid';
  }
  return null;
}
