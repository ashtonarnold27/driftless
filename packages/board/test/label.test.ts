import { describe, expect, it } from 'vitest';
import { aroundBox, partOfRoute } from '../src/connector.ts';
import {
  curveAt,
  describeShape,
  drawShape,
  type Editor,
  type PlacedArrow,
  THEMES,
} from '../src/index.ts';
import { createEditor, drag, draw, measure, pointer } from './helpers.ts';

const arrowOf = (editor: Editor, id: string) => editor.scene.get(id) as PlacedArrow;
const middleOf = ({ label: { x, y, w, h } }: PlacedArrow) => ({ x: x + w / 2, y: y + h / 2 });

function labelled(words: string): { editor: Editor; id: string } {
  const editor = createEditor();
  draw(editor, 'rect', [0, 0], [100, 100]);
  draw(editor, 'rect', [500, 0], [600, 100]);
  const id = draw(editor, 'arrow', [50, 50], [550, 50]);
  editor.select([]);
  editor.doubleClick({ x: 300, y: 50 });
  expect(editor.editing).toBe(id);
  editor.editText(id, { at: 0, removed: 0, inserted: words });
  editor.stopEditing();
  return { editor, id };
}

describe('words on an arrow', () => {
  it('stay on the middle of the line when what it points at moves', () => {
    const { editor, id } = labelled('yes');
    expect(middleOf(arrowOf(editor, id))).toEqual({ x: 300, y: 50 });
    drag(editor, [500, 80], [500, 480]);
    const { route } = arrowOf(editor, id);
    const middle = curveAt(route.start, route.control, route.end, 0.5);
    expect(middleOf(arrowOf(editor, id)).y).toBeCloseTo(middle.y);
    expect(middle.y).toBeGreaterThan(200);
  });

  it('leave a gap in the line, and hide it if there is no room beside them', () => {
    const { editor, id } = labelled('yes');
    const curve = () => drawShape(arrowOf(editor, id), THEMES.day, measure).paths[0]?.d ?? '';
    expect(curve().match(/M/g)).toHaveLength(2);
    editor.editText(id, { at: 0, removed: 3, inserted: '' });
    expect(curve().match(/M/g)).toHaveLength(1);
    // Wider than the arrow is long.
    editor.nudge(0, 0);
    editor.doc.set(id, 'font', 72);
    editor.editText(id, { at: 0, removed: 0, inserted: 'several words that wrap' });
    editor.doc.set(id, 'from', [280, 50]);
    editor.doc.set(id, 'to', [320, 50]);
    expect(curve()).toBe('');
  });

  it('cuts a route without changing its shape', () => {
    const route = { start: { x: 0, y: 0 }, control: { x: 80, y: 90 }, end: { x: 200, y: 10 } };
    const part = partOfRoute(route, 0.3, 0.8);
    for (const t of [0, 0.25, 0.5, 1]) {
      const [a, b] = [
        curveAt(part.start, part.control, part.end, t),
        curveAt(route.start, route.control, route.end, 0.3 + t * 0.5),
      ];
      expect(a.x).toBeCloseTo(b.x);
      expect(a.y).toBeCloseTo(b.y);
    }
    const parts = aroundBox(route, { x: 70, y: 20, w: 60, h: 60 });
    expect(parts.map(({ end }) => end.x)[0]).toBeCloseTo(70, 1);
    expect(parts.map(({ start }) => start.x)[1]).toBeCloseTo(130, 1);
  });

  it('are a handle for the bend, without a jump when they are picked up at their edge', () => {
    const { editor, id } = labelled('a longer label');
    const { label } = arrowOf(editor, id);
    const edge = { x: label.x + 4, y: label.y + 3 };
    editor.pointerDown(pointer(edge.x, edge.y));
    editor.pointerUp();
    expect([...editor.selection]).toEqual([id]);
    editor.pointerDown(pointer(edge.x, edge.y));
    editor.pointerMove(pointer(edge.x, edge.y + 2));
    expect(arrowOf(editor, id).bend).toBe(0);
    editor.pointerMove(pointer(edge.x, edge.y + 80));
    editor.pointerUp();
    expect(middleOf(arrowOf(editor, id)).y).toBeCloseTo(130, 0);
  });

  it('are read out, copied and restyled with it', () => {
    const { editor, id } = labelled('yes');
    expect(describeShape(editor.scene, arrowOf(editor, id))).toMatch(/^Black arrow from .*: yes$/);
    editor.select([id]);
    editor.setStyle({ font: 'large' });
    editor.duplicate();
    const [copy] = editor.selection;
    expect(arrowOf(editor, copy as string)).toMatchObject({ text: 'yes', font: 40 });
  });
});
