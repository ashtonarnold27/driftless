import { type Box, containsPoint, curveAt, distance, lerp, type Point } from './geometry.ts';
import type { ArrowEnd, ArrowShape, BoxShape, ImageShape, InkShape } from './shape.ts';

/** The drawn path of an arrow once both ends have found their targets. */
export interface Route {
  readonly start: Point;
  readonly control: Point;
  readonly end: Point;
}

/** Space left between an arrow and the shape it points at. */
const GAP = 7;

export type Target = BoxShape | ImageShape | InkShape;

/**
 * Works out where an arrow runs. This is derived every time and never stored, so an arrow follows a
 * shape that somebody else is dragging without anybody writing to the arrow.
 */
export function routeArrow(arrow: ArrowShape, find: (id: string) => Target | null): Route {
  const fromTarget = arrow.from.target === null ? null : find(arrow.from.target);
  const toTarget = arrow.to.target === null ? null : find(arrow.to.target);
  const from = aim(arrow.from, fromTarget);
  const to = aim(arrow.to, toTarget);
  const control = bendPoint(from, to, arrow.bend);
  const start = fromTarget ? edge(control, from, fromTarget) : from;
  const end = toTarget ? edge(control, to, toTarget) : to;
  // Shapes that touch leave no room for an arrow between their edges.
  if (distance(start, end) < 1) return { start: from, control, end: to };
  return { start, control: bendPoint(start, end, arrow.bend), end };
}

/** The control point that makes a curve pass `bend` of its length to the side of the middle. */
export function bendPoint(from: Point, to: Point, bend: number): Point {
  const middle = lerp(from, to, 0.5);
  return {
    x: middle.x - (to.y - from.y) * bend * 2,
    y: middle.y + (to.x - from.x) * bend * 2,
  };
}

/** The part of a route between two shares of its way. */
export function partOfRoute({ start, control, end }: Route, from: number, to: number): Route {
  const at = (t: number) => curveAt(start, control, end, t);
  // Where the lines that touch the curve at both ends of the part meet.
  const meet = lerp(lerp(start, control, from), lerp(control, end, from), to);
  return { start: at(from), control: meet, end: at(to) };
}

/**
 * The parts of a route on either side of a box in its middle. A side on which the route never comes
 * out from behind the box is left out.
 */
export function aroundBox(route: Route, box: Box): Route[] {
  const { start, control, end } = route;
  const isBehind = (t: number) => containsPoint(box, curveAt(start, control, end, t));
  const leave = (limit: 0 | 1): number | null => {
    if (isBehind(limit)) return null;
    let [behind, clear] = [0.5, limit as number];
    for (let i = 0; i < 16; i++) {
      const middle = (behind + clear) / 2;
      if (isBehind(middle)) behind = middle;
      else clear = middle;
    }
    return clear;
  };
  const [before, after] = [leave(0), leave(1)];
  const parts: Route[] = [];
  if (before !== null) parts.push(partOfRoute(route, 0, before));
  if (after !== null) parts.push(partOfRoute(route, after, 1));
  return parts;
}

/**
 * The bend that brings the middle of an arrow closest to a point. Bending an arrow also moves where it
 * leaves the shapes that it connects, which changes what a bend amounts to, so this closes in on it.
 */
export function bendThrough(
  arrow: ArrowShape,
  find: (id: string) => Target | null,
  point: Point,
): number {
  let { bend } = arrow;
  for (let i = 0; i < 12; i++) {
    const { start, end } = routeArrow({ ...arrow, bend }, find);
    bend = (bend + bendToward(start, end, point)) / 2;
  }
  return bend;
}

function bendToward(from: Point, to: Point, point: Point): number {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const length = dx * dx + dy * dy;
  if (length < 1) return 0;
  const middle = lerp(from, to, 0.5);
  return ((point.y - middle.y) * dx - (point.x - middle.x) * dy) / length;
}

function aim(end: ArrowEnd, target: Box | null): Point {
  if (!target) return end;
  return { x: target.x + target.w * end.u, y: target.y + target.h * end.v };
}

export function isInside(shape: Target, { x, y }: Point, margin = 0): boolean {
  const [rx, ry] = [shape.w / 2 + margin, shape.h / 2 + margin];
  const dx = Math.abs(x - shape.x - shape.w / 2);
  const dy = Math.abs(y - shape.y - shape.h / 2);
  if (shape.kind === 'ellipse') return (dx / rx) ** 2 + (dy / ry) ** 2 <= 1;
  if (shape.kind === 'diamond') return dx / rx + dy / ry <= 1;
  return dx <= rx && dy <= ry;
}

/** Where a line from outside a shape to a point inside it crosses the shape's edge. */
function edge(outside: Point, inside: Point, shape: Target): Point {
  if (isInside(shape, outside, GAP)) return inside;
  let [low, high] = [0, 1];
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (isInside(shape, lerp(outside, inside, middle), GAP)) high = middle;
    else low = middle;
  }
  return lerp(outside, inside, low);
}
