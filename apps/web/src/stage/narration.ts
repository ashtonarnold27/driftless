import { describeShape, type Editor, frameOf, isBox, readingOrder } from '@driftless/board';

/** What the editor looked like when it was last put into words. */
export interface Moment {
  readonly selection: ReadonlySet<string>;
  /** Each selected shape in words, for when it is gone and can no longer be asked. */
  readonly words: readonly string[];
  readonly place: string;
  readonly tool: string;
  readonly connecting: string | null;
  readonly editing: string | null;
}

export function momentOf(editor: Editor): Moment {
  const { scene, selection, tool, connecting, editing } = editor;
  const shapes = editor.selected();
  const box = shapes[0] && frameOf(shapes[0]);
  return {
    selection,
    // Beyond a few, only the number is said.
    words: shapes.slice(0, 2).map((shape) => describeShape(scene, shape)),
    place: box ? `${Math.round(box.x)} across, ${Math.round(box.y)} down` : '',
    tool,
    connecting,
    editing,
  };
}

/** What to say about the difference between two moments, or null if it is not worth interrupting for. */
export function narrate(before: Moment, now: Moment, editor: Editor): string | null {
  // The text field speaks for itself while somebody is writing in it.
  if (now.editing) return null;
  const { size } = now.selection;
  if (now.connecting && now.connecting !== before.connecting) {
    return 'Connecting from here. Go to another shape and press C.';
  }
  const isSame =
    size === before.selection.size && [...now.selection].every((id) => before.selection.has(id));
  if (!isSame || before.editing) {
    const isGone = [...before.selection].some((id) => !editor.scene.has(id));
    if (isGone && size === 0) {
      return before.words.length === 1 && before.selection.size === 1
        ? `Deleted: ${before.words[0]}`
        : `Deleted ${before.selection.size} shapes`;
    }
    if (size > 1) return `${size} shapes selected`;
    if (size === 1) {
      const [id] = now.selection;
      const order = readingOrder(editor.scene);
      const at = order.findIndex((shape) => shape.id === id) + 1;
      return `${now.words[0]}. ${at} of ${order.length}`;
    }
  }
  if (now.tool !== before.tool && now.tool !== 'select') {
    const canPlace = now.tool === 'text' || isBox({ kind: now.tool as 'note' });
    return canPlace ? `${now.tool} tool. Press Enter to put one down.` : `${now.tool} tool`;
  }
  if (!isSame) return 'Nothing selected';
  if (size > 0 && now.words.join() !== before.words.join()) return now.words.join(', ');
  if (now.place !== before.place) return now.place;
  return null;
}
