import { Doc } from '@driftless/crdt';
import { describe, expect, it } from 'vitest';
import { diffText, type Editor, type Placed } from '../src/index.ts';
import { createEditor, drag, draw, pointer } from './helpers.ts';

function box(editor: Editor, id: string) {
  const shape = editor.scene.get(id) as Exclude<Placed, { kind: 'arrow' }>;
  return [shape.x, shape.y, shape.w, shape.h];
}

function type(editor: Editor, text: string): void {
  const id = editor.editing as string;
  for (const char of text) {
    const at = editor.doc.text(id, 'text')?.toString().length ?? 0;
    editor.editText(id, { at, removed: 0, inserted: char });
  }
}

describe('drawing', () => {
  it('draws a box from corner to corner, in any direction', () => {
    const editor = createEditor();
    expect(box(editor, draw(editor, 'rect', [100, 100], [300, 220]))).toEqual([100, 100, 200, 120]);
    expect(box(editor, draw(editor, 'ellipse', [600, 400], [500, 350]))).toEqual([
      500, 350, 100, 50,
    ]);
    expect(editor.tool).toBe('select');
  });

  it('gives a sensible size to a shape made with a click', () => {
    const editor = createEditor();
    editor.setTool('rect');
    editor.pointerDown(pointer(300, 300));
    editor.pointerUp();
    expect(box(editor, [...editor.selection][0] as string)).toEqual([200, 240, 200, 120]);
  });

  it('keeps a long stroke in chunks and puts it back together', () => {
    const editor = createEditor();
    editor.setTool('draw');
    editor.pointerDown(pointer(100, 100));
    for (let i = 1; i <= 200; i++)
      editor.pointerMove(pointer(100 + i * 2, 100 + Math.sin(i / 9) * 50));
    editor.pointerUp();
    const [stroke] = editor.scene.ordered();
    expect(stroke?.kind === 'ink' && stroke.points.length).toBe(201);
    expect(editor.doc.entities.get(stroke?.id as string)?.registers.has('p4')).toBe(true);
    expect(editor.tool).toBe('draw');
    editor.undo();
    expect(editor.scene.size).toBe(0);
  });
});

describe('selecting', () => {
  it('reaches a shape through the hollow one around it', () => {
    const editor = createEditor();
    const inner = draw(editor, 'note', [300, 300], [300, 300]);
    editor.stopEditing();
    const outer = draw(editor, 'rect', [50, 50], [600, 600]);
    editor.pointerDown(pointer(300, 300));
    editor.pointerUp();
    expect([...editor.selection]).toEqual([inner]);
    editor.pointerDown(pointer(80, 500));
    editor.pointerUp();
    expect([...editor.selection]).toEqual([outer]);
  });

  it('catches what a marquee touches but not the large shape it is inside', () => {
    const editor = createEditor();
    const frame = draw(editor, 'rect', [10, 10], [900, 650]);
    const a = draw(editor, 'rect', [100, 100], [200, 200]);
    const b = draw(editor, 'rect', [250, 100], [350, 200]);
    editor.select([]);
    drag(editor, [60, 60], [300, 250]);
    expect([...editor.selection].sort()).toEqual([a, b].sort());
    expect(editor.selection.has(frame)).toBe(false);
  });

  it('lets go of a shape that somebody else deletes', () => {
    const editor = createEditor();
    const id = draw(editor, 'rect', [100, 100], [200, 200]);
    const other = new Doc(2);
    other.merge(editor.doc.deltaSince(other.vector));
    other.set(id, 'kind', undefined);
    editor.doc.merge(other.deltaSince(editor.doc.vector));
    expect(editor.selection.size).toBe(0);
  });
});

describe('moving and resizing', () => {
  it('moves the selection, and undoes the whole drag at once', () => {
    const editor = createEditor();
    const id = draw(editor, 'rect', [100, 100], [200, 200]);
    editor.setStyle({ fill: 'tint' });
    drag(editor, [150, 150], [450, 350]);
    expect(box(editor, id)).toEqual([400, 300, 100, 100]);
    editor.undo();
    expect(box(editor, id)).toEqual([100, 100, 100, 100]);
  });

  it('puts everything back when a drag is abandoned', () => {
    const editor = createEditor();
    const id = draw(editor, 'rect', [100, 100], [200, 200]);
    editor.setStyle({ fill: 'tint' });
    editor.pointerDown(pointer(150, 150));
    editor.pointerMove(pointer(400, 400));
    editor.cancel();
    expect(box(editor, id)).toEqual([100, 100, 100, 100]);
  });

  it('snaps into line with a neighbour', () => {
    const editor = createEditor();
    editor.setStyle({ fill: 'tint' });
    draw(editor, 'rect', [100, 100], [200, 200]);
    const id = draw(editor, 'rect', [400, 300], [500, 400]);
    drag(editor, [450, 350], [450, 153]);
    expect(box(editor, id)).toEqual([400, 100, 100, 100]);
  });

  it('resizes from a corner, holding the opposite one still', () => {
    const editor = createEditor();
    const id = draw(editor, 'rect', [100, 100], [200, 200]);
    drag(editor, [200, 200], [300, 250]);
    expect(box(editor, id)).toEqual([100, 100, 200, 150]);
    drag(editor, [100, 100], [900, 900]);
    expect(box(editor, id)).toEqual([292, 242, 8, 8]);
  });

  it('merges a move with a resize that somebody else makes at the same time', () => {
    const a = createEditor(new Doc(1));
    const b = createEditor(new Doc(2));
    const id = draw(a, 'rect', [100, 100], [200, 200]);
    b.doc.merge(a.doc.deltaSince(b.doc.vector));
    a.nudge(50, 0);
    b.doc.set(id, 'size', [300, 300]);
    a.doc.merge(b.doc.deltaSince(a.doc.vector));
    b.doc.merge(a.doc.deltaSince(b.doc.vector));
    expect(box(a, id)).toEqual([150, 100, 300, 300]);
    expect(box(b, id)).toEqual([150, 100, 300, 300]);
  });
});

describe('arrows', () => {
  const connect = () => {
    const editor = createEditor();
    editor.setStyle({ fill: 'tint' });
    const from = draw(editor, 'rect', [100, 100], [200, 200]);
    const to = draw(editor, 'rect', [500, 100], [600, 200]);
    const id = draw(editor, 'arrow', [150, 150], [550, 150]);
    const route = () => {
      const arrow = editor.scene.get(id);
      return arrow?.kind === 'arrow' ? arrow.route : null;
    };
    return { editor, from, to, id, route };
  };

  it('stops at the edges of the shapes it joins', () => {
    const { route } = connect();
    expect(route()?.start.x).toBeCloseTo(207, 1);
    expect(route()?.end.x).toBeCloseTo(493, 1);
  });

  it('follows a shape without being written to', () => {
    const { editor, to, id, route } = connect();
    const before = editor.doc.register(id, 'to');
    editor.select([to]);
    editor.nudge(200, 0);
    expect(route()?.end.x).toBeCloseTo(693, 1);
    expect(editor.doc.register(id, 'to')).toBe(before);
  });

  it('keeps up when several arrows point at one shape', () => {
    const { editor, from, to } = connect();
    editor.setTool('arrow');
    drag(editor, [150, 400], [550, 150]);
    editor.select([to]);
    editor.nudge(0, 300);
    expect(editor.scene.arrowsAt(to).size).toBe(2);
    expect(editor.scene.arrowsAt(from).size).toBe(1);
  });

  it('stays where it was when its target is deleted, and sticks again after undo', () => {
    const { editor, to, route } = connect();
    editor.remove([to]);
    expect(route()?.end.x).toBeCloseTo(493, 1);
    editor.undo();
    editor.select([to]);
    editor.nudge(100, 0);
    expect(route()?.end.x).toBeCloseTo(593, 1);
  });

  it('is reattached to the copies when shapes are duplicated together', () => {
    const { editor } = connect();
    editor.selectAll();
    editor.duplicate();
    const copies = editor.selected();
    const arrow = copies.find(({ kind }) => kind === 'arrow');
    expect(copies).toHaveLength(3);
    expect(arrow?.kind === 'arrow' && editor.selection.has(arrow.from.target ?? '')).toBe(true);
  });
});

describe('text', () => {
  it('makes a note and its first words one step of undo', () => {
    const editor = createEditor();
    draw(editor, 'note', [300, 300], [300, 300]);
    type(editor, 'hello');
    editor.stopEditing();
    expect(editor.scene.ordered()[0]).toMatchObject({ kind: 'note', text: 'hello' });
    editor.undo();
    expect(editor.scene.size).toBe(0);
    editor.redo();
    expect(editor.scene.ordered()[0]).toMatchObject({ kind: 'note', text: 'hello' });
  });

  it('leaves nothing behind when text is started and not written', () => {
    const editor = createEditor();
    editor.doubleClick({ x: 200, y: 200 });
    expect(editor.editing).not.toBeNull();
    editor.stopEditing();
    expect(editor.scene.size).toBe(0);
    expect(editor.undoManager.canUndo).toBe(false);
  });

  it('works out a change from the text before and after', () => {
    expect(diffText('aa', 'aaa', 1)).toEqual({ at: 0, removed: 0, inserted: 'a' });
    expect(diffText('aa', 'aaa', 3)).toEqual({ at: 2, removed: 0, inserted: 'a' });
    expect(diffText('hello world', 'hello there', 11)).toEqual({
      at: 6,
      removed: 5,
      inserted: 'there',
    });
    expect(diffText('a🌲', 'a🌳', 3)).toEqual({ at: 1, removed: 2, inserted: '🌳' });
    expect(diffText('same', 'same', 2)).toBeNull();
  });
});

describe('arranging', () => {
  it('moves shapes through the stack', () => {
    const editor = createEditor();
    const ids = [0, 1, 2, 3].map((i) =>
      draw(editor, 'rect', [100 + i * 10, 100], [200 + i * 10, 200]),
    );
    const order = () => editor.scene.ordered().map(({ id }) => ids.indexOf(id));
    editor.select([ids[0] as string]);
    editor.restack('forward');
    expect(order()).toEqual([1, 0, 2, 3]);
    editor.restack('front');
    expect(order()).toEqual([1, 2, 3, 0]);
    editor.restack('backward');
    expect(order()).toEqual([1, 2, 0, 3]);
    editor.restack('back');
    expect(order()).toEqual([0, 1, 2, 3]);
  });

  it('aligns and evens out', () => {
    const editor = createEditor();
    const ids = [
      draw(editor, 'rect', [100, 100], [200, 200]),
      draw(editor, 'rect', [230, 140], [330, 240]),
      draw(editor, 'rect', [600, 180], [700, 280]),
    ];
    editor.select(ids);
    editor.align('top');
    editor.distribute('x');
    expect(ids.map((id) => box(editor, id).slice(0, 2))).toEqual([
      [100, 100],
      [350, 100],
      [600, 100],
    ]);
  });
});

describe('things that used to go wrong', () => {
  it('drags a copy all the way with alt held down', () => {
    const editor = createEditor();
    const id = draw(editor, 'rect', [100, 100], [200, 200]);
    editor.setStyle({ fill: 'tint' });
    drag(editor, [150, 150], [450, 150], { alt: true });
    expect(box(editor, id)).toEqual([100, 100, 100, 100]);
    expect(box(editor, [...editor.selection][0] as string)).toEqual([400, 100, 100, 100]);
    editor.undo();
    expect(editor.scene.size).toBe(1);
  });

  it('copies an arrow from where it is, not from where it was drawn', () => {
    const editor = createEditor();
    const target = draw(editor, 'rect', [100, 100], [200, 200]);
    editor.setStyle({ fill: 'tint' });
    const arrow = draw(editor, 'arrow', [150, 150], [500, 150]);
    editor.select([target]);
    editor.nudge(0, 1000);
    const before = editor.scene.get(arrow);
    editor.select([arrow]);
    editor.duplicate();
    const [copy] = editor.selected();
    if (before?.kind !== 'arrow' || copy?.kind !== 'arrow') throw new Error('Expected arrows');
    expect(copy.route.start.y).toBeCloseTo(before.route.start.y + 24, 0);
  });

  it('starts a new step of undo when somebody deletes the note being written', () => {
    const editor = createEditor();
    const other = createEditor(new Doc(2));
    const note = draw(editor, 'note', [300, 300], [300, 300]);
    editor.stopEditing();
    const rect = draw(editor, 'rect', [500, 100], [600, 200]);
    other.doc.merge(editor.doc.deltaSince(other.doc.vector));
    editor.startEditing(note);
    other.remove([note]);
    editor.doc.merge(other.doc.deltaSince(editor.doc.vector));
    expect(editor.editing).toBeNull();
    editor.select([rect]);
    editor.nudge(10, 0);
    editor.nudge(10, 0);
    editor.undo();
    expect(box(editor, rect)).toEqual([510, 100, 100, 100]);
  });

  it('keeps what others typed while a word was being composed', () => {
    const editor = createEditor();
    const note = draw(editor, 'note', [300, 300], [300, 300]);
    type(editor, 'plan');
    const letters = editor.letters(note);
    editor.doc.insertText(note, 'text', 4, ' B');
    editor.doc.insertText(note, 'text', 0, 'our ');
    const change = diffText('plan', 'pあn', 2);
    if (!change) throw new Error('Expected a change');
    const caret = editor.editOlderText(note, letters, change);
    const text = editor.doc.text(note, 'text');
    expect(text?.toString()).toBe('our pあn B');
    expect(text?.offsetOf(caret)).toBe(6);
  });
});
