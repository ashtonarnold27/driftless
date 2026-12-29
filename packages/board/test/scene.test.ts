import { Doc, type Value } from '@driftless/crdt';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type Box,
  drawShape,
  intersects,
  layoutText,
  packPoints,
  parseClip,
  Scene,
  SpatialIndex,
  strokeOutline,
  THEMES,
  toClip,
  toSvg,
  unpackPoints,
} from '../src/index.ts';
import { createEditor, draw, measure } from './helpers.ts';

describe('spatial index', () => {
  it('finds exactly what a full search finds, at every scale', async () => {
    const size = fc.oneof(fc.nat(50), fc.nat(5000), fc.nat(200_000));
    const at = fc.integer({ min: -20_000, max: 20_000 });
    const box = fc.record({ x: at, y: at, w: size, h: size });
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(30), fc.option(box)), { maxLength: 80 }),
        box,
        (steps, area) => {
          const index = new SpatialIndex();
          const all = new Map<string, Box>();
          for (const [n, b] of steps) {
            if (b) {
              index.set(String(n), b);
              all.set(String(n), b);
            } else {
              index.delete(String(n));
              all.delete(String(n));
            }
          }
          const expected = [...all].filter(([, b]) => intersects(b, area)).map(([id]) => id);
          expect([...index.query(area)].sort()).toEqual(expected.sort());
          expect(index.size).toBe(all.size);
        },
      ),
    );
  });
});

describe('scene', () => {
  it('survives whatever a hostile or broken copy puts in the fields', async () => {
    const value: fc.Arbitrary<Value | undefined> = fc.oneof(
      fc.constantFrom<Value | undefined>(
        undefined,
        null,
        true,
        'x',
        '',
        '0',
        [1],
        ['a', {} as Value],
      ),
      fc.double(),
      fc.uint8Array({ maxLength: 30 }),
      fc.array(fc.oneof(fc.double(), fc.string()), { maxLength: 6 }),
    );
    const key = fc.constantFrom(
      ...[
        'at',
        'size',
        'z',
        'color',
        'fill',
        'weight',
        'font',
        'wrap',
        'scale',
        'p0',
        'p1',
        'from',
        'to',
        'bend',
      ],
    );
    const kind = fc.constantFrom(
      'rect',
      'ellipse',
      'diamond',
      'note',
      'text',
      'ink',
      'arrow',
      'nonsense',
    );
    await fc.assert(
      fc.property(kind, fc.array(fc.tuple(key, value), { maxLength: 14 }), (k, fields) => {
        const doc = new Doc(1);
        doc.set('s', 'kind', k);
        doc.insertText('s', 'text', 0, 'some words');
        for (const [name, v] of fields) doc.set('s', name, v);
        const scene = new Scene(doc, measure);
        for (const shape of scene.ordered()) {
          for (const { d } of drawShape(shape, THEMES.day, measure).paths) {
            expect(d).not.toMatch(/NaN|Infinity|undefined/);
          }
        }
        scene.within({ x: 0, y: 0, w: 100, h: 100 });
      }),
      { numRuns: 1000 },
    );
  });

  it('keeps arrows that point at each other from looping forever', () => {
    const doc = new Doc(1);
    doc.transact(() => {
      doc.set('a', 'kind', 'arrow');
      doc.set('b', 'kind', 'arrow');
      doc.set('a', 'to', [1, 1, 'b', 0.5, 0.5]);
      doc.set('b', 'to', [2, 2, 'a', 0.5, 0.5]);
    });
    const scene = new Scene(doc, measure);
    doc.set('a', 'color', 'red');
    expect(scene.size).toBe(2);
  });
});

describe('ink', () => {
  it('stores points to a tenth of a unit in about three bytes each', () => {
    const points = Array.from({ length: 200 }, (_, i) => ({
      x: i * 2.5,
      y: Math.sin(i) * 3,
      pressure: 0.6,
    }));
    const bytes = packPoints(points);
    expect(bytes.length).toBeLessThan(200 * 3.5);
    for (const [i, { x, y }] of unpackPoints(bytes).entries()) {
      expect(x).toBeCloseTo(points[i]?.x ?? 0, 0);
      expect(Math.abs(y - (points[i]?.y ?? 0))).toBeLessThanOrEqual(0.051);
    }
  });

  it('draws a dot for a single point', () => {
    expect(strokeOutline([{ x: 5, y: 5, pressure: 0.5 }], 4)).toMatch(/^M.*Z$/);
  });
});

describe('text layout', () => {
  it('breaks at spaces, and inside a word only when it must', () => {
    expect(layoutText('one two three', 10, 40, measure).lines).toEqual(['one two', 'three']);
    expect(layoutText('abcdefghijkl', 10, 25, measure).lines).toEqual(['abcde', 'fghij', 'kl']);
    expect(layoutText('a\n\nb', 10, 100, measure).lines).toEqual(['a', '', 'b']);
  });
});

describe('export', () => {
  it('writes text safely into SVG', () => {
    const editor = createEditor();
    const id = draw(editor, 'note', [300, 300], [300, 300]);
    editor.doc.insertText(id, 'text', 0, '<script>&"');
    const svg = toSvg(editor.scene, editor.scene.ordered(), {
      theme: THEMES.day,
      measure,
      fontFamily: 'x',
    });
    expect(svg).toContain('&lt;script&gt;&amp;&quot;');
    expect(svg).not.toContain('<script>');
  });

  it('carries shapes through the clipboard as text', () => {
    const editor = createEditor();
    draw(editor, 'draw', [10, 10], [80, 90]);
    draw(editor, 'rect', [100, 100], [200, 200]);
    const clip = parseClip(JSON.stringify(toClip(editor.scene, editor.scene.ordered())));
    expect(clip).not.toBeNull();
    const other = createEditor(new Doc(2));
    if (clip) other.paste(clip, { x: 0, y: 0 });
    expect(other.scene.bounds()).toEqual(editor.scene.bounds());
    expect(parseClip('hello')).toBeNull();
  });
});
