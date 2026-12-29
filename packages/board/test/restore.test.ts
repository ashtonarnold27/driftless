import { Doc, encodeDelta } from '@driftless/crdt';
import { describe, expect, it } from 'vitest';
import { Editor, restoreShapes, TOOLS } from '../src/index.ts';
import { createEditor, drag, draw, measure } from './helpers.ts';

function copyOf(doc: Doc): Doc {
  const copy = new Doc();
  copy.merge(doc.deltaSince(copy.vector));
  return copy;
}

describe('restoring', () => {
  it('brings back what was deleted, moved and rewritten, and removes what is new', () => {
    const editor = createEditor();
    const { doc, scene } = editor;
    const note = draw(editor, 'rect', [0, 0], [100, 100]);
    const gone = draw(editor, 'ellipse', [200, 0], [300, 100]);
    doc.insertText(note, 'text', 0, 'first words');
    const past = copyOf(doc);
    const before = [...scene.ordered()];

    editor.setTool('select');
    drag(editor, [50, 50], [400, 400]);
    doc.removeText(note, 'text', 0, 6);
    editor.remove([gone]);
    const added = draw(editor, 'rect', [500, 500], [600, 600]);

    restoreShapes(doc, past);
    expect(scene.ordered()).toEqual(before);
    editor.undo();
    expect(scene.has(added)).toBe(true);
    expect(scene.has(gone)).toBe(false);
    expect(doc.text(note, 'text')?.toString()).toBe('words');
  });

  it('writes nothing if nothing is different', () => {
    const editor = createEditor();
    draw(editor, 'rect', [0, 0], [100, 100]);
    const past = copyOf(editor.doc);
    const before = editor.doc.vector;
    restoreShapes(editor.doc, past);
    expect(encodeDelta(editor.doc.deltaSince(before)).length).toBeLessThan(20);
    expect(editor.doc.vector.equals(before)).toBe(true);
  });

  it('lets somebody else keep what they did at the same time', () => {
    const editor = createEditor();
    const id = draw(editor, 'rect', [0, 0], [100, 100]);
    const past = copyOf(editor.doc);
    editor.doc.set(id, 'at', [500, 500]);
    const other = new Doc(2);
    other.merge(editor.doc.deltaSince(other.vector));
    other.set('new', 'kind', 'rect');
    restoreShapes(editor.doc, past);
    editor.doc.merge(other.deltaSince(editor.doc.vector));
    expect(editor.scene.get(id)).toMatchObject({ x: 0, y: 0 });
    expect(editor.scene.has('new')).toBe(true);
  });
});

describe('a board that is only for looking at', () => {
  it('can be moved around and not changed', () => {
    const doc = new Doc(1);
    doc.transact(() => {
      for (const [key, value] of Object.entries({ kind: 'rect', at: [0, 0], size: [99, 99] })) {
        doc.set('r', key, value);
      }
    });
    const before = doc.vector;
    const editor = new Editor(doc, measure, { isReadOnly: true });
    for (const tool of TOOLS) draw(editor, tool, [10, 10], [80, 80]);
    editor.selectAll();
    editor.select(['r']);
    editor.removeSelected();
    editor.duplicate();
    editor.setStyle({ color: 'red' });
    editor.doubleClick({ x: 50, y: 50 });
    editor.undo();
    expect(doc.vector.equals(before)).toBe(true);
    expect(editor.editing).toBeNull();
    expect(editor.camera).not.toMatchObject({ x: 0, y: 0 });
  });
});
