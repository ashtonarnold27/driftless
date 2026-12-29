import type { Box } from './geometry.ts';
import type { Placed, Scene } from './scene.ts';

const NAMES: Readonly<Record<Placed['kind'], string>> = {
  rect: 'rectangle',
  ellipse: 'ellipse',
  diamond: 'diamond',
  note: 'note',
  text: 'text',
  image: 'picture',
  ink: 'drawing',
  arrow: 'arrow',
};

/** Words quoted from a shape are cut to this length when they only serve to say which shape is meant. */
const SHORT = 40;

/** A shape in words, for somebody who cannot see it. */
export function describeShape(scene: Scene, shape: Placed): string {
  const words = 'text' in shape ? shape.text.trim().replace(/\s+/g, ' ') : '';
  const name = `${shape.color} ${NAMES[shape.kind]}`;
  if (shape.kind === 'image') return 'Picture';
  if (shape.kind !== 'arrow') return capital(words ? `${name}: ${words}` : name);
  const [from, to] = [shape.from, shape.to].map(({ target }) => {
    const end = target === null ? undefined : scene.get(target);
    return end && nameOf(end);
  });
  if (from && to) return capital(`${name} from ${from} to ${to}`);
  if (from) return capital(`${name} from ${from}`);
  if (to) return capital(`${name} to ${to}`);
  return capital(name);
}

function nameOf(shape: Placed): string {
  const words = 'text' in shape ? shape.text.trim().replace(/\s+/g, ' ') : '';
  if (!words) return `a ${shape.color} ${NAMES[shape.kind]}`;
  const chars = [...words];
  return chars.length > SHORT ? `${chars.slice(0, SHORT).join('').trim()}…` : words;
}

/**
 * The shapes in the order in which somebody would read them out: by rows from the top, each from left
 * to right, and every arrow right after the shape it leaves.
 */
export function readingOrder(scene: Scene): Placed[] {
  const arrows = new Map<string, Placed[]>();
  const standing: { shape: Placed; box: Box }[] = [];
  for (const shape of scene.ordered()) {
    const source = shape.kind === 'arrow' ? shape.from.target : null;
    if (source !== null && scene.has(source)) {
      const others = arrows.get(source);
      if (others) others.push(shape);
      else arrows.set(source, [shape]);
    } else standing.push({ shape, box: scene.box(shape.id) as Box });
  }
  standing.sort((a, b) => a.box.y - b.box.y);

  const read: Placed[] = [];
  for (let at = 0; at < standing.length; ) {
    // Whoever starts above the middle of the first in a row stands beside it, and not below it.
    const { box } = standing[at] as { box: Box };
    let end = at + 1;
    while (end < standing.length && (standing[end]?.box.y ?? 0) < box.y + box.h / 2) end++;
    const row = standing.slice(at, end).sort((a, b) => a.box.x - b.box.x);
    for (const { shape } of row) read.push(shape, ...(arrows.get(shape.id) ?? []));
    at = end;
  }
  return read;
}

function capital(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}
