import { type Entity, isOrderKey, type Value } from '@driftless/crdt';
import type { Box, Point } from './geometry.ts';
import { chunkKey, type InkPoint, inkBounds, unpackPoints } from './ink.ts';
import { COLORS, type ColorName } from './palette.ts';

export const BOX_KINDS = ['rect', 'ellipse', 'diamond', 'note', 'text'] as const;
export type BoxKind = (typeof BOX_KINDS)[number];
export type ShapeKind = BoxKind | 'image' | 'ink' | 'arrow';

export const FILLS = ['none', 'tint'] as const;
export type Fill = (typeof FILLS)[number];

export const WEIGHTS = { thin: 2, medium: 4, thick: 8 } as const;
export type Weight = keyof typeof WEIGHTS;

export const FONT_SIZES = { small: 16, medium: 24, large: 40, huge: 72 } as const;
export type FontSize = keyof typeof FONT_SIZES;

interface Common {
  readonly id: string;
  readonly z: string;
  readonly color: ColorName;
  readonly weight: Weight;
}

export interface BoxShape extends Common, Box {
  readonly kind: BoxKind;
  readonly fill: Fill;
  readonly text: string;
  readonly font: number;
  /** For plain text: the width it wraps at, or null to grow as long as it likes. */
  readonly wrap: number | null;
}

export interface InkShape extends Common, Box {
  readonly kind: 'ink';
  /** Relative to `origin`, already scaled. */
  readonly points: readonly InkPoint[];
  readonly origin: Point;
  readonly scale: Point;
}

export interface ImageShape extends Common, Box {
  readonly kind: 'image';
  /**
   * An encoded picture, exactly as stored. It is a field of its own, so moving a picture sends a few
   * bytes and not the picture. The array stays the same object until somebody replaces it, which
   * makes it a good key for a cache.
   */
  readonly data: Uint8Array<ArrayBuffer>;
}

/** One end of an arrow: a point, and perhaps a shape that it sticks to. */
export interface ArrowEnd extends Point {
  readonly target: string | null;
  /** Where on the target, as a share of its width and height. */
  readonly u: number;
  readonly v: number;
}

export interface ArrowShape extends Common {
  readonly kind: 'arrow';
  readonly from: ArrowEnd;
  readonly to: ArrowEnd;
  /** How far the middle is pushed to the side, as a share of the arrow's length. */
  readonly bend: number;
  /** Words that sit on the middle of the line, and go where it goes. */
  readonly text: string;
  readonly font: number;
}

/** Whether it is a frame with room for words. An arrow can have words too, but holds them itself. */
export function isBox(shape: { readonly kind: ShapeKind }): shape is BoxShape {
  return BOX_KINDS.some((kind) => kind === shape.kind);
}

/** Whether words can be written on it. */
export function isWritable<T extends { readonly kind: ShapeKind }>(
  shape: T,
): shape is Extract<T, { readonly kind: BoxKind | 'arrow' }> {
  return isBox(shape) || shape.kind === 'arrow';
}

export type Shape = BoxShape | ImageShape | InkShape | ArrowShape;

/**
 * Turns replicated fields into a shape, or null if there is none.
 *
 * Fields arrive from other people's machines, so nothing here is trusted: a value of the wrong type
 * falls back to a default. A shape exists while it has a `kind`. Deleting one clears that field and
 * leaves the rest, which is why undoing a deletion keeps the edits others made in the meantime.
 */
export function readShape(entity: Entity): Shape | null {
  const field = (key: string): Value | undefined => entity.registers.get(key)?.value;
  const kind = field('kind');
  const z = field('z');
  const common: Common = {
    id: entity.id,
    z: isOrderKey(z) ? z : '1',
    color: oneOf(COLORS, field('color'), 'black'),
    weight: oneOf(['thin', 'medium', 'thick'], field('weight'), 'medium'),
  };
  const written = {
    font: clamp(number(field('font'), FONT_SIZES.medium), 4, 1000),
    text: entity.texts.get('text')?.toString() ?? '',
  };
  if (kind === 'ink') return readInk(common, field);
  if (kind === 'arrow') {
    return {
      ...common,
      ...written,
      kind,
      from: readEnd(field('from')),
      to: readEnd(field('to')),
      bend: clamp(number(field('bend'), 0), -2, 2),
    };
  }
  if (kind === 'image') {
    const data = field('data');
    if (!(data instanceof Uint8Array)) return null;
    return { ...common, ...readBox(field), kind, data: data as Uint8Array<ArrayBuffer> };
  }
  const boxKind = BOX_KINDS.find((known) => known === kind);
  if (!boxKind) return null;
  const wrap = field('wrap');
  return {
    ...common,
    ...written,
    ...readBox(field),
    kind: boxKind,
    fill: oneOf(FILLS, field('fill'), 'none'),
    wrap: typeof wrap === 'number' && wrap > 0 ? wrap : null,
  };
}

function readBox(field: (key: string) => Value | undefined): Box {
  const size = pair(field('size'), { x: 1, y: 1 });
  return {
    ...pair(field('at'), { x: 0, y: 0 }),
    w: clamp(size.x, 1, 1e6),
    h: clamp(size.y, 1, 1e6),
  };
}

function readInk(common: Common, field: (key: string) => Value | undefined): InkShape {
  const origin = pair(field('at'), { x: 0, y: 0 });
  const raw = pair(field('scale'), { x: 1, y: 1 });
  const scale = { x: clamp(raw.x, 0.01, 1000), y: clamp(raw.y, 0.01, 1000) };
  const points: InkPoint[] = [];
  for (let i = 0; ; i++) {
    const chunk = field(chunkKey(i));
    if (!(chunk instanceof Uint8Array)) break;
    for (const { x, y, pressure } of unpackPoints(chunk)) {
      points.push({ x: x * scale.x, y: y * scale.y, pressure });
    }
  }
  const { x, y, w, h } = inkBounds(points);
  return { ...common, kind: 'ink', points, origin, scale, x: origin.x + x, y: origin.y + y, w, h };
}

export function writeEnd({ x, y, target, u, v }: ArrowEnd): Value {
  return target === null ? [x, y] : [x, y, target, u, v];
}

function readEnd(value: Value | undefined): ArrowEnd {
  const point = pair(value, { x: 0, y: 0 });
  const [target, u, v] = Array.isArray(value) ? value.slice(2) : [];
  return {
    ...point,
    target: typeof target === 'string' ? target : null,
    u: clamp(number(u, 0.5), 0, 1),
    v: clamp(number(v, 0.5), 0, 1),
  };
}

function pair(value: Value | undefined, fallback: Point): Point {
  if (!Array.isArray(value)) return fallback;
  return {
    x: clamp(number(value[0], fallback.x), -1e9, 1e9),
    y: clamp(number(value[1], fallback.y), -1e9, 1e9),
  };
}

function number(value: Value | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

function oneOf<const T>(options: readonly T[], value: unknown, fallback: T): T {
  return options.find((option) => option === value) ?? fallback;
}
