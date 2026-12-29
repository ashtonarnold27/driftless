import { describe, expect, it } from 'vitest';
import { describeShape, type Editor, readingOrder } from '../src/index.ts';
import { createEditor } from './helpers.ts';

function note(editor: Editor, x: number, y: number, text: string): string {
  const id = editor.create('note', { x, y }, { size: [100, 100] });
  editor.editText(id, { at: 0, removed: 0, inserted: text });
  return id;
}

const read = (editor: Editor) =>
  readingOrder(editor.scene).map((shape) => describeShape(editor.scene, shape));

describe('a board in words', () => {
  it('reads by rows, with each arrow after the shape it leaves', () => {
    const editor = createEditor();
    note(editor, 300, 220, 'below');
    const right = note(editor, 300, 10, 'right');
    const left = note(editor, 0, 30, 'left');
    editor.select([left, right]);
    editor.connect();
    editor.create('image', { x: 0, y: 500 }, { size: [10, 10], data: new Uint8Array([1]) });
    expect(read(editor)).toEqual([
      'Yellow note: left',
      'Black arrow from left to right',
      'Yellow note: right',
      'Yellow note: below',
      'Picture',
    ]);
  });

  it('names a shape without words by what it is, and cuts long words', () => {
    const editor = createEditor();
    const empty = editor.create('rect', { x: 0, y: 0 }, { size: [100, 100] });
    const long = note(editor, 200, 0, 'a very long note\nthat somebody wrote on a long evening');
    editor.select([empty, long]);
    editor.connect();
    const arrow = read(editor)[1];
    expect(arrow).toBe(
      'Black arrow from a black rectangle to a very long note that somebody wrote on…',
    );
    editor.remove([long]);
    expect(read(editor)[1]).toBe('Black arrow from a black rectangle');
  });
});

describe('working without a pointer', () => {
  it('steps through the shapes and brings each into view', () => {
    const editor = createEditor();
    editor.resize({ w: 400, h: 300 });
    const ids = [note(editor, 0, 0, 'a'), note(editor, 5000, 0, 'b'), note(editor, 0, 4000, 'c')];
    const seen = [];
    while (editor.step(1)) {
      const [id] = editor.selection;
      seen.push(id);
      const box = editor.scene.box(id as string);
      expect(editor.scene.within(editor.visible).map((shape) => shape.id)).toContain(id);
      expect((box?.x ?? 0) >= editor.visible.x).toBe(true);
    }
    expect(seen).toEqual(ids);
    expect([...editor.selection]).toEqual([ids[2]]);
    expect(editor.step(-1)).toBe(true);
    expect([...editor.selection]).toEqual([ids[1]]);
    editor.select([]);
    expect(editor.step(-1)).toBe(false);
  });

  it('places shapes in the middle, and the next one beside what is there', () => {
    const editor = createEditor();
    for (let i = 0; i < 3; i++) {
      editor.setTool('note');
      expect(editor.place()).toBe(true);
      expect(editor.editing).not.toBeNull();
      editor.stopEditing();
    }
    const boxes = editor.scene.ordered().map(({ id }) => editor.scene.box(id));
    expect(new Set(boxes.map((box) => `${box?.x},${box?.y}`)).size).toBe(3);
    expect(boxes[0]?.x).toBeCloseTo(500 - 104, -1);
    editor.setTool('draw');
    expect(editor.place()).toBe(false);
  });

  it('connects two shapes, by selecting both or one after the other', () => {
    const editor = createEditor();
    const [a, b] = [note(editor, 0, 0, 'a'), note(editor, 300, 0, 'b')];
    editor.select([b, a]);
    editor.connect();
    expect(read(editor)).toContain('Black arrow from b to a');

    editor.select([a]);
    editor.connect();
    expect(editor.connecting).toBe(a);
    expect(editor.hint).toBe(a);
    editor.select([b]);
    editor.connect();
    expect(read(editor)).toContain('Black arrow from a to b');
    expect(editor.connecting).toBeNull();

    editor.undo();
    expect(editor.scene.size).toBe(3);
    editor.select([a]);
    editor.connect();
    editor.remove([a]);
    expect(editor.connecting).toBeNull();
  });
});
