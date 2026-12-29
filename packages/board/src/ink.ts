import { type Box, distance, type Point } from './geometry.ts';

/**
 * Freehand strokes.
 *
 * A stroke is stored in chunks, each in a field of its own. While somebody is drawing, only the last
 * chunk is ever rewritten, so others watch the line grow and its cost on the network stays in
 * proportion to its length.
 */
export const CHUNK = 48;

export interface InkPoint extends Point {
  /** From 0 to 1. */
  readonly pressure: number;
}

export function chunkKey(index: number): string {
  return `p${index}`;
}

/** Tenths of a unit, each point written as the step from the one before. */
export function packPoints(points: readonly InkPoint[]): Uint8Array {
  const bytes: number[] = [];
  const signed = (value: number) => {
    let rest = value < 0 ? -value * 2 - 1 : value * 2;
    while (rest > 0x7f) {
      bytes.push((rest % 0x80) | 0x80);
      rest = Math.floor(rest / 0x80);
    }
    bytes.push(rest);
  };
  let [px, py] = [0, 0];
  for (const { x, y, pressure } of points) {
    const [tx, ty] = [Math.round(x * 10), Math.round(y * 10)];
    signed(tx - px);
    signed(ty - py);
    bytes.push(Math.round(Math.min(Math.max(pressure, 0), 1) * 255));
    [px, py] = [tx, ty];
  }
  return Uint8Array.from(bytes);
}

/** Reads as many whole points as there are. Damaged input gives fewer points, never an error. */
export function unpackPoints(bytes: Uint8Array): InkPoint[] {
  const points: InkPoint[] = [];
  let at = 0;
  let [x, y] = [0, 0];
  const signed = (): number | null => {
    let value = 0;
    for (let scale = 1; scale < 2 ** 42; scale *= 0x80) {
      const byte = bytes[at++];
      if (byte === undefined) return null;
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) return value % 2 === 1 ? -(value + 1) / 2 : value / 2;
    }
    return null;
  };
  while (at < bytes.length) {
    const dx = signed();
    const dy = signed();
    const pressure = bytes[at++];
    if (dx === null || dy === null || pressure === undefined) break;
    x += dx;
    y += dy;
    points.push({ x: x / 10, y: y / 10, pressure: pressure / 255 });
  }
  return points;
}

export function inkBounds(points: readonly InkPoint[]): Box {
  let [left, top, right, bottom] = [0, 0, 0, 0];
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * The outline of a stroke whose width follows pressure, as SVG path data.
 *
 * Each point is pushed out to both sides by its radius, and the outline runs up the left side and
 * back down the right. Curves pass through the midpoints between neighbours, which rounds the
 * corners that a mouse makes without moving the line away from the hand.
 */
export function strokeOutline(points: readonly InkPoint[], width: number): string {
  const first = points[0];
  if (!first) return '';
  const radii = strokeRadii(points, width);
  if (points.length === 1 || strokeLength(points) < width / 2) {
    const r = Math.max(...radii);
    return `M${n(first.x - r)} ${n(first.y)}a${n(r)} ${n(r)} 0 1 0 ${n(r * 2)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-r * 2)} 0Z`;
  }

  const left: Point[] = [];
  const right: Point[] = [];
  let normal: Point = { x: 0, y: 0 };
  for (const [i, point] of points.entries()) {
    const before = points[Math.max(i - 1, 0)] as InkPoint;
    const after = points[Math.min(i + 1, points.length - 1)] as InkPoint;
    const span = distance(before, after);
    if (span > 0.01) {
      normal = { x: -(after.y - before.y) / span, y: (after.x - before.x) / span };
    }
    const r = radii[i] as number;
    left.push({ x: point.x + normal.x * r, y: point.y + normal.y * r });
    right.push({ x: point.x - normal.x * r, y: point.y - normal.y * r });
  }

  const start = left[0] as Point;
  const lastRight = right.at(-1) as Point;
  const cap = (r: number, to: Point) => `A${n(r)} ${n(r)} 0 0 0 ${n(to.x)} ${n(to.y)}`;
  return [
    `M${n(start.x)} ${n(start.y)}`,
    smoothThrough(left),
    cap(radii.at(-1) as number, lastRight),
    smoothThrough(right.reverse()),
    cap(radii[0] as number, start),
    'Z',
  ].join('');
}

function strokeRadii(points: readonly InkPoint[], width: number): number[] {
  const radii: number[] = [];
  let smooth = points[0]?.pressure ?? 0.5;
  for (const { pressure } of points) {
    smooth += (pressure - smooth) * 0.3;
    radii.push((width / 2) * (0.45 + smooth * 1.1));
  }
  // A short taper at both ends looks like a pen being set down and lifted.
  const taper = Math.min(4, Math.floor(points.length / 3));
  for (let i = 0; i < taper; i++) {
    const scale = 0.55 + (0.45 * i) / taper;
    radii[i] = (radii[i] as number) * scale;
    radii[radii.length - 1 - i] = (radii[radii.length - 1 - i] as number) * scale;
  }
  return radii;
}

function strokeLength(points: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += distance(points[i - 1] as Point, points[i] as Point);
  }
  return length;
}

function smoothThrough(points: readonly Point[]): string {
  let path = '';
  for (let i = 1; i < points.length - 1; i++) {
    const here = points[i] as Point;
    const next = points[i + 1] as Point;
    path += `Q${n(here.x)} ${n(here.y)} ${n((here.x + next.x) / 2)} ${n((here.y + next.y) / 2)}`;
  }
  const last = points.at(-1) as Point;
  return `${path}L${n(last.x)} ${n(last.y)}`;
}

/** Path data is long, and a hundredth of a unit is finer than any screen can show. */
export function n(value: number): string {
  return String(Math.round(value * 100) / 100);
}
