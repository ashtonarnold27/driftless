import { type Doc, keysBetween, type Value } from '@driftless/crdt';
import { type Point, round } from './geometry.ts';
import { toBase64 } from './image.ts';
import type { Placed, Scene } from './scene.ts';
import { readShape, writeEnd } from './shape.ts';

/** Shapes as plain JSON, for the clipboard, duplicates and starter boards. */
export interface Clip {
  readonly type: 'driftless/shapes';
  readonly shapes: readonly ClipShape[];
}

export interface ClipShape {
  readonly id: string;
  readonly fields: Readonly<Record<string, ClipValue>>;
  readonly text?: string;
}

type ClipValue =
  null | boolean | number | string | readonly ClipValue[] | { readonly bytes: string };

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (byte) => ID_LETTERS[byte % ID_LETTERS.length]).join('');
}

const ID_LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';

export function toClip(scene: Scene, shapes: readonly Placed[]): Clip {
  return {
    type: 'driftless/shapes',
    shapes: shapes.map((shape) => {
      const { id } = shape;
      const entity = scene.doc.entities.get(id);
      const fields: Record<string, ClipValue> = {};
      for (const [key, { value }] of entity?.registers ?? []) {
        if (value !== undefined && key !== 'z') fields[key] = encode(value);
      }
      if (shape.kind === 'arrow') {
        // What is stored is where an end was put, and what it sticks to may have moved since.
        const { start, end } = shape.route;
        fields.from = encode(writeEnd({ ...shape.from, x: round(start.x), y: round(start.y) }));
        fields.to = encode(writeEnd({ ...shape.to, x: round(end.x), y: round(end.y) }));
      }
      const text = entity?.texts.get('text')?.toString();
      return text ? { id, fields, text } : { id, fields };
    }),
  };
}

export function parseClip(source: string): Clip | null {
  if (!source.startsWith('{"type":"driftless/shapes"')) return null;
  try {
    const clip = JSON.parse(source) as Clip;
    const valid =
      Array.isArray(clip.shapes) &&
      clip.shapes.every(
        (shape) =>
          typeof shape?.id === 'string' && shape.fields && typeof shape.fields === 'object',
      );
    return valid ? clip : null;
  } catch {
    return null;
  }
}

/**
 * Adds copies of the shapes on top of the stack, moved by `offset`. Arrows between copied shapes are
 * reattached to the copies, and arrows to anything else come loose.
 */
export function insertClip(doc: Doc, scene: Scene, clip: Clip, offset: Point): string[] {
  const ids = new Map(clip.shapes.map(({ id }) => [id, newId()]));
  const keys = keysBetween(scene.ordered().at(-1)?.z ?? null, null, clip.shapes.length);
  const added: string[] = [];
  doc.transact(() => {
    for (const [i, { id: oldId, fields, text }] of clip.shapes.entries()) {
      const id = ids.get(oldId) as string;
      for (const [key, raw] of Object.entries(fields)) {
        const value = decode(raw);
        if (value === undefined || key === 'z') continue;
        if (key === 'at') doc.set(id, key, movePoint(value, offset));
        else if (key === 'from' || key === 'to') doc.set(id, key, moveEnd(value, offset, ids));
        else doc.set(id, key, value);
      }
      doc.set(id, 'z', keys[i] as string);
      if (typeof text === 'string' && text) doc.insertText(id, 'text', 0, text);
      const entity = doc.entities.get(id);
      if (entity && readShape(entity)) added.push(id);
    }
  });
  return added;
}

function movePoint(value: Value, offset: Point): Value {
  if (!Array.isArray(value)) return value;
  const [x, y, ...rest] = value;
  return [round(Number(x) + offset.x), round(Number(y) + offset.y), ...rest];
}

function moveEnd(value: Value, offset: Point, ids: ReadonlyMap<string, string>): Value {
  const moved = movePoint(value, offset);
  if (!Array.isArray(moved)) return moved;
  const [x, y, target, u, v] = moved;
  const copy = typeof target === 'string' ? ids.get(target) : undefined;
  return copy ? [x, y, copy, u, v] : [x, y];
}

function encode(value: Value): ClipValue {
  if (value instanceof Uint8Array) {
    return { bytes: toBase64(value) };
  }
  if (Array.isArray(value)) return value.map(encode);
  return value as ClipValue;
}

function decode(value: ClipValue): Value | undefined {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => decode(item) ?? null);
  const { bytes } = value as { bytes?: unknown };
  if (typeof bytes !== 'string') return undefined;
  return Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0));
}
