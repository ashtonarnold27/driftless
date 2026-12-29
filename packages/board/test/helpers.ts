import { Doc } from '@driftless/crdt';
import { Editor, type Measure, type PointerInput, type Tool } from '../src/index.ts';

/** Every letter half as wide as it is tall. Wrong for any real font, but always the same. */
export const measure: Measure = (text, size) => text.length * size * 0.5;

export function createEditor(doc = new Doc(1)): Editor {
  return new Editor(doc, measure);
}

export function pointer(x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput {
  return { x, y, pressure: 0.5, device: 'mouse', shift: false, alt: false, ...extra };
}

/** Presses, moves in a few steps and lets go. With the camera at rest, screen and board agree. */
export function drag(
  editor: Editor,
  from: readonly [number, number],
  to: readonly [number, number],
  extra: Partial<PointerInput> = {},
): void {
  editor.pointerDown(pointer(from[0], from[1], extra));
  for (const t of [0.25, 0.5, 0.75, 1]) {
    const [x, y] = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
    editor.pointerMove(pointer(x, y, extra));
  }
  editor.pointerUp();
}

/** Draws with a tool and returns the new shape's id. */
export function draw(
  editor: Editor,
  tool: Tool,
  from: readonly [number, number],
  to: readonly [number, number],
): string {
  editor.setTool(tool);
  drag(editor, from, to);
  const [id] = editor.selection;
  return id ?? (editor.scene.ordered().at(-1)?.id as string);
}
