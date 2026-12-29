import {
  BOX_HANDLES,
  type Box,
  curveAt,
  type Editor,
  frameOf,
  handlePosition,
  type Point,
  THEMES,
  type ThemeName,
} from '@driftless/board';
import type { Person } from '../session/people.ts';

/**
 * Everything drawn on top of the board that is not part of it: selections, guides and other
 * people's cursors. It has a canvas of its own, so a cursor moving never redraws the shapes.
 */
export class Overlay {
  readonly #context: CanvasRenderingContext2D;
  /** Where each cursor is drawn now, on its way to where it was last heard to be. */
  readonly #cursors = new Map<number, { x: number; y: number }>();

  constructor(canvas: HTMLCanvasElement) {
    this.#context = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  /** Returns true while something is still gliding and another frame is needed. */
  paint(
    editor: Editor,
    people: readonly Person[],
    theme: ThemeName,
    pixelRatio: number,
    elapsed: number,
  ): boolean {
    const context = this.#context;
    const { w, h } = editor.view;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, w, h);
    context.lineJoin = 'round';
    const accent = theme === 'day' ? '#1f7a5c' : '#6fd3ae';

    for (const person of people) this.#paintTheirSelection(editor, person, theme);
    this.#paintGuides(editor, theme === 'day' ? '#c93a32' : '#f2776c');
    this.#paintSelection(editor, accent, THEMES[theme].paper);
    if (editor.marquee) {
      const box = toScreenBox(editor, editor.marquee);
      context.fillStyle = `${accent}1a`;
      context.strokeStyle = accent;
      context.lineWidth = 1;
      context.fillRect(box.x, box.y, box.w, box.h);
      context.strokeRect(box.x, box.y, box.w, box.h);
    }
    return this.#paintCursors(editor, people, theme, elapsed);
  }

  #paintSelection(editor: Editor, accent: string, paper: string): void {
    const context = this.#context;
    context.strokeStyle = accent;
    const hinted = editor.hint ? editor.scene.get(editor.hint) : undefined;
    if (hinted) {
      const box = toScreenBox(editor, frameOf(hinted), 5);
      context.lineWidth = 2.5;
      context.beginPath();
      context.roundRect(box.x, box.y, box.w, box.h, 8);
      context.stroke();
    }
    if (editor.editing) return;

    const arrow = editor.soleArrow();
    if (arrow) {
      const { start, control, end } = arrow.route;
      this.#knob(editor.toScreen(start), accent, paper);
      this.#knob(editor.toScreen(end), accent, paper);
      if (arrow.text) {
        const { x, y, w, h } = toScreenBox(editor, arrow.label, 4);
        context.lineWidth = 1.25;
        context.beginPath();
        context.roundRect(x, y, w, h, 5);
        context.stroke();
      } else this.#knob(editor.toScreen(curveAt(start, control, end, 0.5)), paper, accent);
      return;
    }
    context.lineWidth = 1.25;
    const shapes = editor.selected();
    if (shapes.length > 1) {
      context.globalAlpha = 0.5;
      for (const shape of shapes) {
        const box = toScreenBox(editor, frameOf(shape));
        context.strokeRect(box.x, box.y, box.w, box.h);
      }
      context.globalAlpha = 1;
    }
    const frame = editor.selectionBox();
    if (!frame) return;
    const box = toScreenBox(editor, frame);
    context.strokeRect(box.x, box.y, box.w, box.h);
    if (editor.isBusy && editor.guides.length > 0) return;
    const isSmall = Math.min(box.w, box.h) < 28;
    for (const handle of BOX_HANDLES) {
      // The side handles work without being drawn. Eight dots around every shape is a lot of dots.
      if (handle.x === 0 || handle.y === 0) continue;
      const { x, y } = handlePosition(box, handle);
      const size = isSmall ? 6 : 8;
      context.fillStyle = paper;
      context.beginPath();
      context.rect(x - size / 2, y - size / 2, size, size);
      context.fill();
      context.stroke();
    }
  }

  #knob({ x, y }: Point, line: string, fill: string): void {
    const context = this.#context;
    context.beginPath();
    context.arc(x, y, 5, 0, Math.PI * 2);
    context.fillStyle = fill;
    context.strokeStyle = line;
    context.lineWidth = 1.5;
    context.fill();
    context.stroke();
  }

  #paintGuides(editor: Editor, color: string): void {
    const context = this.#context;
    context.strokeStyle = color;
    context.lineWidth = 1;
    for (const { axis, at, from, to } of editor.guides) {
      const a = editor.toScreen(axis === 'x' ? { x: at, y: from } : { x: from, y: at });
      const b = editor.toScreen(axis === 'x' ? { x: at, y: to } : { x: to, y: at });
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.stroke();
    }
  }

  #paintTheirSelection(editor: Editor, person: Person, theme: ThemeName): void {
    const context = this.#context;
    context.strokeStyle = THEMES[theme].swatches[person.color].ink;
    context.lineWidth = 2;
    for (const id of person.selection) {
      const shape = editor.scene.get(id);
      if (!shape) continue;
      const box = toScreenBox(editor, frameOf(shape), 3);
      context.setLineDash(person.editing === id ? [5, 4] : []);
      context.beginPath();
      context.roundRect(box.x, box.y, box.w, box.h, 4);
      context.stroke();
    }
    context.setLineDash([]);
  }

  #paintCursors(
    editor: Editor,
    people: readonly Person[],
    theme: ThemeName,
    elapsed: number,
  ): boolean {
    let isMoving = false;
    const here = new Set(people.map(({ replica }) => replica));
    for (const replica of this.#cursors.keys())
      if (!here.has(replica)) this.#cursors.delete(replica);
    for (const { replica, cursor, name, color } of people) {
      if (!cursor) {
        this.#cursors.delete(replica);
        continue;
      }
      let shown = this.#cursors.get(replica);
      if (!shown) {
        shown = { ...cursor };
        this.#cursors.set(replica, shown);
      }
      // Updates come 25 times a second. Closing part of the gap each frame hides the steps.
      const share = 1 - Math.exp(-elapsed / 45);
      shown.x += (cursor.x - shown.x) * share;
      shown.y += (cursor.y - shown.y) * share;
      const gap = Math.hypot(cursor.x - shown.x, cursor.y - shown.y) * editor.camera.zoom;
      if (gap > 0.3) isMoving = true;
      else Object.assign(shown, cursor);
      this.#paintCursor(editor.toScreen(shown), name, THEMES[theme].swatches[color].ink, theme);
    }
    return isMoving;
  }

  #paintCursor({ x, y }: Point, name: string, color: string, theme: ThemeName): void {
    const context = this.#context;
    const paper = theme === 'day' ? '#ffffff' : '#0c1412';
    context.save();
    context.translate(x, y);
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(4.5, 16);
    context.lineTo(8, 9.5);
    context.lineTo(15, 7.5);
    context.closePath();
    context.fillStyle = color;
    context.strokeStyle = paper;
    context.lineWidth = 3;
    context.stroke();
    context.fill();
    context.font = "600 12px 'Overpass Variable', sans-serif";
    const width = context.measureText(name).width;
    context.beginPath();
    context.roundRect(12, 15, width + 14, 20, 4);
    context.fill();
    context.fillStyle = paper;
    context.textBaseline = 'middle';
    context.fillText(name, 19, 26);
    context.restore();
  }
}

function toScreenBox(editor: Editor, box: Box, margin = 0): Box {
  const { x, y } = editor.toScreen(box);
  const { zoom } = editor.camera;
  return {
    x: x - margin,
    y: y - margin,
    w: box.w * zoom + margin * 2,
    h: box.h * zoom + margin * 2,
  };
}
