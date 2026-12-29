import {
  type Anchor,
  type Doc,
  keyBetween,
  keysBetween,
  type Letter,
  type Stamp,
  UndoManager,
} from '@driftless/crdt';
import {
  type Camera,
  clampZoom,
  fitBox,
  type Size,
  toBoard,
  toScreen,
  visibleArea,
  zoomAt,
} from './camera.ts';
import { type Clip, insertClip, newId, toClip } from './clip.ts';
import { readingOrder } from './describe.ts';
import {
  type Box,
  containsPoint,
  curveAt,
  distance,
  type Point,
  round,
  union,
} from './geometry.ts';
import { type Gesture, gestureFor } from './gestures.ts';
import { BOX_HANDLES, type Handle, handlePosition } from './handles.ts';
import { placeImage } from './image.ts';
import type { ColorName } from './palette.ts';
import { type Placed, Scene } from './scene.ts';
import {
  type Fill,
  FONT_SIZES,
  type FontSize,
  isBox,
  isWritable,
  type Weight,
  writeEnd,
} from './shape.ts';
import type { Guide } from './snap.ts';
import type { TextChange } from './text-edit.ts';
import type { Measure } from './text-layout.ts';

export const TOOLS = [
  'select',
  'hand',
  'draw',
  'erase',
  'note',
  'rect',
  'ellipse',
  'diamond',
  'arrow',
  'text',
] as const;
export type Tool = (typeof TOOLS)[number];

export interface Style {
  readonly color: ColorName;
  readonly fill: Fill;
  readonly weight: Weight;
  readonly font: FontSize;
}

/** A pointer event with everything browser-specific taken out. Positions are on the screen. */
export interface PointerInput extends Point {
  readonly pressure: number;
  readonly device: 'mouse' | 'pen' | 'touch';
  readonly shift: boolean;
  readonly alt: boolean;
}

export interface EditorOptions {
  /** For looking at a board without changing it. All that is left is moving around. */
  readonly isReadOnly?: boolean;
}

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/**
 * Everything one person can do to a board, with no browser in it.
 *
 * It owns the state that is private to that person, such as the camera, the tool and the selection,
 * and writes to the document on their behalf. The page only feeds it events and draws what it says.
 */
export class Editor {
  readonly doc: Doc;
  readonly scene: Scene;
  readonly undoManager: UndoManager;
  readonly isReadOnly: boolean;
  readonly #listeners = new Set<() => void>();
  readonly #stops: (() => void)[];
  #camera: Camera = { x: 0, y: 0, zoom: 1 };
  #view: Size = { w: 1000, h: 700 };
  #tool: Tool = 'select';
  #style: Style = { color: 'black', fill: 'none', weight: 'medium', font: 'medium' };
  #selection: ReadonlySet<string> = new Set();
  #editing: string | null = null;
  /** True while the shape being edited was created by the undo group that is still open. */
  #isFresh = false;
  #gesture: Gesture | null = null;
  #marquee: Box | null = null;
  #guides: readonly Guide[] = [];
  #hint: string | null = null;
  #connecting: string | null = null;
  #version = 0;

  constructor(doc: Doc, measure: Measure, { isReadOnly = false }: EditorOptions = {}) {
    this.doc = doc;
    this.isReadOnly = isReadOnly;
    if (isReadOnly) this.#tool = 'hand';
    this.scene = new Scene(doc, measure);
    this.undoManager = new UndoManager(doc);
    this.#stops = [
      this.scene.onChange((changed) => this.#forget(changed)),
      this.undoManager.onChange(() => this.notify()),
    ];
  }

  dispose(): void {
    for (const stop of this.#stops) stop();
    this.scene.dispose();
    this.undoManager.dispose();
    this.#listeners.clear();
  }

  /** Rises on every change, so a view can tell cheaply whether it is out of date. */
  get version(): number {
    return this.#version;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  notify(): void {
    this.#version++;
    for (const listener of this.#listeners) listener();
  }

  // Camera

  get camera(): Camera {
    return this.#camera;
  }

  get view(): Size {
    return this.#view;
  }

  setCamera(camera: Camera): void {
    this.#camera = { ...camera, zoom: clampZoom(camera.zoom) };
    this.notify();
  }

  resize(view: Size): void {
    this.#view = view;
    this.notify();
  }

  panBy(dx: number, dy: number): void {
    const { x, y, zoom } = this.#camera;
    this.setCamera({ x: x - dx / zoom, y: y - dy / zoom, zoom });
  }

  zoomTo(zoom: number, at: Point = { x: this.#view.w / 2, y: this.#view.h / 2 }): void {
    this.setCamera(zoomAt(this.#camera, at, zoom));
  }

  zoomToFit(ids?: Iterable<string>): void {
    const box = this.scene.bounds(ids);
    // A margin that looks right on a monitor would leave a phone with hardly any room.
    const padding = Math.min(this.#view.w, this.#view.h) * 0.08;
    if (box) this.setCamera(fitBox(box, this.#view, padding, ids ? 2 : 1));
    else this.setCamera({ x: -this.#view.w / 2, y: -this.#view.h / 2, zoom: 1 });
  }

  toBoard(point: Point): Point {
    return toBoard(this.#camera, point);
  }

  toScreen(point: Point): Point {
    return toScreen(this.#camera, point);
  }

  get visible(): Box {
    return visibleArea(this.#camera, this.#view);
  }

  // Tool, style and selection

  get tool(): Tool {
    return this.#tool;
  }

  setTool(tool: Tool): void {
    if (this.isReadOnly) return;
    this.stopEditing();
    this.cancel();
    this.#tool = tool;
    if (tool !== 'select' && tool !== 'hand') this.#selection = new Set();
    this.notify();
  }

  get style(): Style {
    return this.#style;
  }

  /** Sets the style for what is drawn next, and for whatever is selected now. */
  setStyle(style: Partial<Style>): void {
    this.#style = { ...this.#style, ...style };
    this.#write(() => {
      for (const shape of this.selected()) {
        if (style.color) this.doc.set(shape.id, 'color', style.color);
        if (style.weight) this.doc.set(shape.id, 'weight', style.weight);
        if (style.fill && isBox(shape)) this.doc.set(shape.id, 'fill', style.fill);
        if (style.font && isWritable(shape)) this.doc.set(shape.id, 'font', FONT_SIZES[style.font]);
      }
    });
    this.notify();
  }

  get selection(): ReadonlySet<string> {
    return this.#selection;
  }

  select(ids: Iterable<string>): void {
    this.#selection = new Set([...ids].filter((id) => this.scene.has(id)));
    this.notify();
  }

  selectAll(): void {
    if (this.isReadOnly) return;
    this.setTool('select');
    this.select(this.scene.ordered().map(({ id }) => id));
  }

  /** Selected shapes, bottom to top. */
  selected(): Placed[] {
    if (this.#selection.size === 0) return [];
    if (this.#selection.size === 1) {
      const [id] = this.#selection;
      const shape = this.scene.get(id as string);
      return shape ? [shape] : [];
    }
    return this.scene.ordered().filter(({ id }) => this.#selection.has(id));
  }

  /** The frame around the selection. */
  selectionBox(): Box | null {
    return union(this.selected().map(frameOf));
  }

  /** The selected arrow, when it is the only thing selected. An arrow has handles of its own. */
  soleArrow(): Extract<Placed, { kind: 'arrow' }> | null {
    const [only, another] = this.selected();
    return only?.kind === 'arrow' && !another ? only : null;
  }

  handleAt(screen: Point, reach = 9): Handle | null {
    if (this.#tool !== 'select' || this.#editing) return null;
    const near = (point: Point) => distance(this.toScreen(point), screen) <= reach;
    const arrow = this.soleArrow();
    if (arrow) {
      const { start, control, end } = arrow.route;
      if (near(end)) return { type: 'arrow', part: 'to' };
      if (near(start)) return { type: 'arrow', part: 'from' };
      // Words cover the middle, and then all of them are the handle.
      if (arrow.text && containsPoint(arrow.label, this.toBoard(screen))) {
        return { type: 'arrow', part: 'bend' };
      }
      if (near(curveAt(start, control, end, 0.5))) return { type: 'arrow', part: 'bend' };
      return null;
    }
    const box = this.selectionBox();
    if (!box) return null;
    const small = Math.min(box.w, box.h) * this.#camera.zoom < 28;
    for (const handle of BOX_HANDLES) {
      // On something tiny the side handles would cover the whole shape.
      if (small && (handle.x === 0 || handle.y === 0)) continue;
      if (near(handlePosition(box, handle))) return { type: 'box', handle };
    }
    return null;
  }

  // Pointer

  get marquee(): Box | null {
    return this.#marquee;
  }

  get guides(): readonly Guide[] {
    return this.#guides;
  }

  /** The shape that an arrow being drawn would stick to, or that the next one will start from. */
  get hint(): string | null {
    return this.#hint ?? this.#connecting;
  }

  get isBusy(): boolean {
    return this.#gesture !== null;
  }

  /** Temporary marks that a gesture shows while it runs. */
  setMarks(marks: { marquee?: Box | null; guides?: readonly Guide[]; hint?: string | null }): void {
    if (marks.marquee !== undefined) this.#marquee = marks.marquee;
    if (marks.guides !== undefined) this.#guides = marks.guides;
    if (marks.hint !== undefined) this.#hint = marks.hint;
  }

  pointerDown(input: PointerInput, tool: Tool = this.#tool): void {
    if (this.#gesture) return;
    this.stopEditing();
    this.undoManager.beginGroup();
    this.#gesture = gestureFor(this, input, tool);
    this.notify();
  }

  pointerMove(input: PointerInput): void {
    if (!this.#gesture) return;
    this.#gesture.move(input);
    this.notify();
  }

  pointerUp(): void {
    const gesture = this.#gesture;
    if (!gesture) return;
    this.#gesture = null;
    gesture.end?.();
    // A new note goes straight into editing, and is one step of undo together with its first words.
    if (!this.#editing) this.undoManager.endGroup();
    this.#clearMarks();
    this.notify();
  }

  /** Abandons the gesture in progress and puts everything back. */
  cancel(): void {
    if (!this.#gesture) return;
    this.#gesture = null;
    this.undoManager.cancelGroup();
    this.#clearMarks();
    this.notify();
  }

  doubleClick(screen: Point): void {
    if (this.#tool !== 'select') return;
    const point = this.toBoard(screen);
    const shape = this.scene.hit(point, 4 / this.#camera.zoom);
    if (!shape) {
      this.undoManager.beginGroup();
      this.startEditing(this.create('text', { ...point, y: point.y - 16 }), true);
    } else if (isWritable(shape)) this.startEditing(shape.id);
  }

  // Without a pointer

  /**
   * Selects the next or previous shape in reading order, and brings it into view. Returns false if
   * there is none, so that the key can go on to whatever comes after the board.
   */
  step(direction: 1 | -1): boolean {
    const shapes = readingOrder(this.scene);
    const at = shapes.findLastIndex(({ id }) => this.#selection.has(id));
    const next = at < 0 && direction < 0 ? undefined : shapes[at + direction];
    if (!next || this.isReadOnly) return false;
    if (this.#tool !== 'select') this.setTool('select');
    this.select([next.id]);
    this.reveal(next.id);
    return true;
  }

  /** Moves the board just far enough to show a shape. */
  reveal(id: string): void {
    const box = this.scene.box(id);
    if (!box) return;
    const { x, y, w, h } = this.visible;
    const margin = 24 / this.#camera.zoom;
    const shift = (start: number, size: number, from: number, room: number) => {
      const [low, high] = [start - margin - from, start + size + margin - (from + room)];
      // What does not fit is shown from its beginning.
      if (low < 0 || size + margin * 2 > room) return low;
      return Math.max(high, 0);
    };
    const { zoom } = this.#camera;
    this.panBy(-shift(box.x, box.w, x, w) * zoom, -shift(box.y, box.h, y, h) * zoom);
  }

  /** Puts down a shape of the current tool, in the middle of the view or as near to it as is free. */
  place(): boolean {
    const tool = this.#tool;
    if (tool !== 'text' && !isBox({ kind: tool as Placed['kind'] })) return false;
    const { w, h } = this.#view;
    const { zoom } = this.#camera;
    const middle = { x: w / 2, y: h / 2 };
    const isFree = (spot: Point) => !this.scene.hit(this.toBoard(spot), 80);
    const spots = [0, 1, -1, 2, -2].flatMap((row) =>
      [0, 1, -1, 2, -2].map((column) => ({
        x: middle.x + column * 240 * zoom,
        y: middle.y + row * 240 * zoom,
      })),
    );
    const spot = spots.find(isFree) ?? middle;
    this.pointerDown({ ...spot, pressure: 0.5, device: 'mouse', shift: false, alt: false });
    this.pointerUp();
    const [id] = this.#selection;
    if (id) this.reveal(id);
    return true;
  }

  /** The shape that the next arrow will start from. */
  get connecting(): string | null {
    return this.#connecting;
  }

  /**
   * Draws an arrow between the two selected shapes, in the order in which they were selected. With
   * one selected, it is remembered as the start, and calling this again with another draws the arrow.
   */
  connect(): boolean {
    if (this.isReadOnly) return false;
    const ends = [...this.#selection].filter((id) => this.scene.get(id)?.kind !== 'arrow');
    const [first, second, more] = ends;
    if (!first || more) return false;
    const start = this.#connecting;
    if (!second && (start === null || start === first)) {
      this.#connecting = start === first ? null : first;
      this.notify();
      return true;
    }
    const [from, to] = second ? [first, second] : [start as string, first];
    const end = (id: string) => {
      const { x, y, w, h } = frameOf(this.scene.get(id) as Placed);
      return writeEnd({ x: round(x + w / 2), y: round(y + h / 2), target: id, u: 0.5, v: 0.5 });
    };
    this.#connecting = null;
    this.select([this.create('arrow', { x: 0, y: 0 }, { from: end(from), to: end(to) })]);
    return true;
  }

  stopConnecting(): void {
    this.#connecting = null;
    this.notify();
  }

  // Text

  get editing(): string | null {
    return this.#editing;
  }

  startEditing(id: string, isFresh = false): void {
    if (this.#editing === id) return;
    this.stopEditing();
    if (!isFresh) this.undoManager.beginGroup();
    this.#isFresh = isFresh;
    this.#editing = id;
    this.#selection = new Set([id]);
    this.notify();
  }

  /** Ends one step of undo and starts the next. Called when somebody pauses while typing. */
  pauseTyping(): void {
    if (this.#editing === null) return;
    this.undoManager.beginGroup();
    this.#isFresh = false;
  }

  stopEditing(): void {
    const id = this.#editing;
    if (id === null) return;
    this.#editing = null;
    const shape = this.scene.get(id);
    if (shape?.kind === 'text' && !shape.text.trim()) {
      // Text that was never written should leave nothing behind, not even in the undo history.
      if (this.#isFresh) this.undoManager.cancelGroup();
      else this.remove([id]);
    }
    this.undoManager.endGroup();
    this.notify();
  }

  editText(id: string, { at, removed, inserted }: TextChange): void {
    this.#write(() => {
      if (removed > 0) this.doc.removeText(id, 'text', at, removed);
      if (inserted) this.doc.insertText(id, 'text', at, inserted);
    });
  }

  /**
   * Applies a change that was worked out against an older state of the text. An input method holds on
   * to the text field while a word is being composed, and others may have typed in the meantime.
   * Returns the place just after the change.
   */
  editOlderText(id: string, older: readonly Letter[], change: TextChange): Anchor {
    const { at, removed, inserted } = change;
    let position = 0;
    let caret: Anchor = null;
    const gone: Stamp[] = [];
    for (const { stamp, char } of older) {
      const size = char.length;
      if (position + size <= at) caret = stamp;
      else if (position < at + removed) gone.push(stamp);
      position += size;
    }
    this.#write(() => {
      this.doc.removeChars(id, 'text', gone);
      const start = caret ?? { clock: 0, replica: 0 };
      if (inserted) caret = this.doc.insertTextBeside(id, 'text', start, inserted).at(-1) ?? caret;
    });
    return caret;
  }

  /** The letters of a text as they are now, for `editOlderText` to refer to later. */
  letters(id: string): Letter[] {
    const text = this.doc.text(id, 'text');
    return text?.letters(0, text.length) ?? [];
  }

  // Changing the board

  undo(): void {
    this.cancel();
    this.undoManager.undo();
    this.pauseTyping();
  }

  redo(): void {
    this.cancel();
    this.undoManager.redo();
    this.pauseTyping();
  }

  /** Adds a shape on top of the stack, in the current style. */
  create(
    kind: Placed['kind'],
    at: Point,
    fields: Record<string, Parameters<Doc['set']>[2]> = {},
  ): string {
    const id = newId();
    const { color, fill, weight, font } = this.#style;
    this.#write(() => {
      const set = (key: string, value: Parameters<Doc['set']>[2]) => this.doc.set(id, key, value);
      set('kind', kind);
      set('z', keyBetween(this.scene.ordered().at(-1)?.z ?? null, null));
      // A note in the default black would be a grey sheet. Nobody reaches for a grey note.
      set('color', kind === 'note' && color === 'black' ? 'yellow' : color);
      if (kind !== 'arrow') set('at', [round(at.x), round(at.y)]);
      if (kind !== 'text' && kind !== 'note' && kind !== 'image') set('weight', weight);
      if (isBox({ kind })) {
        set('font', FONT_SIZES[font]);
        if (kind !== 'text' && kind !== 'note') set('fill', fill);
      }
      for (const [key, value] of Object.entries(fields)) set(key, value);
    });
    return id;
  }

  /** Adds a picture with its middle at a point. */
  addImage(
    data: Uint8Array<ArrayBuffer>,
    pixels: { width: number; height: number },
    center: Point,
  ): string {
    const { at, size } = placeImage(center, pixels);
    return this.create('image', { x: at[0], y: at[1] }, { size, data });
  }

  /** Deletes shapes. Arrows that pointed at them stay, with their ends where they were. */
  remove(ids: Iterable<string>): void {
    const gone = new Set(ids);
    this.#write(() => {
      for (const id of gone) {
        for (const arrowId of this.scene.arrowsAt(id)) {
          const arrow = this.scene.get(arrowId);
          if (arrow?.kind !== 'arrow' || gone.has(arrowId)) continue;
          for (const end of ['from', 'to'] as const) {
            if (arrow[end].target !== id) continue;
            const { x, y } = end === 'from' ? arrow.route.start : arrow.route.end;
            const loose = { x: round(x), y: round(y), target: null, u: 0.5, v: 0.5 };
            this.doc.set(arrowId, end, writeEnd(loose));
          }
        }
      }
      for (const id of gone) {
        this.doc.set(id, 'kind', undefined);
        // A deleted shape is only a few bytes, except for this. Undo still has it, and puts it back.
        if (this.doc.get(id, 'data') !== undefined) this.doc.set(id, 'data', undefined);
      }
    });
  }

  removeSelected(): void {
    if (this.#selection.size > 0) this.remove(this.#selection);
  }

  copy(): Clip | null {
    return this.#selection.size > 0 ? toClip(this.scene, this.selected()) : null;
  }

  paste(clip: Clip, offset: Point = { x: 24, y: 24 }): void {
    this.setTool('select');
    this.insert(clip, offset);
  }

  /** Adds copies and selects them, without disturbing a gesture that is under way. */
  insert(clip: Clip, offset: Point): void {
    if (this.isReadOnly) return;
    this.select(insertClip(this.doc, this.scene, clip, offset));
  }

  duplicate(): void {
    const clip = this.copy();
    if (clip) this.paste(clip);
  }

  nudge(dx: number, dy: number): void {
    const shapes = this.selected();
    this.#write(() => moveShapes(this.doc, shapes, dx, dy));
  }

  /** Moves the selection to the top or bottom of the stack, or past the next shape it overlaps. */
  restack(where: 'front' | 'forward' | 'backward' | 'back'): void {
    const moving = this.selected();
    const ordered = this.scene.ordered();
    const rest = ordered.filter(({ id }) => !this.#selection.has(id));
    if (moving.length === 0 || rest.length === 0) return;
    let place = where === 'front' ? rest.length : 0;
    if (where === 'forward' || where === 'backward') {
      const box = this.scene.bounds(this.#selection) as Box;
      const overlapping = new Set(this.scene.within(box).map(({ id }) => id));
      const edge = ordered.indexOf((where === 'forward' ? moving.at(-1) : moving[0]) as Placed);
      const beyond = (
        where === 'forward' ? ordered.slice(edge + 1) : ordered.slice(0, edge).reverse()
      ).filter(({ id }) => !this.#selection.has(id));
      const next = beyond.find(({ id }) => overlapping.has(id)) ?? beyond[0];
      if (!next) return;
      place = rest.indexOf(next) + (where === 'forward' ? 1 : 0);
    }
    const low = rest[place - 1]?.z ?? null;
    // Two people can end up with equal keys, and nothing fits between those. Look past them.
    const high = rest.slice(place).find(({ z }) => low === null || z > low)?.z ?? null;
    const keys = keysBetween(low, high, moving.length);
    this.#write(() => {
      for (const [i, { id }] of moving.entries()) this.doc.set(id, 'z', keys[i] as string);
    });
  }

  align(to: Alignment): void {
    const shapes = this.selected().filter(({ kind }) => kind !== 'arrow');
    const all = union(shapes.map(frameOf));
    if (!all || shapes.length < 2) return;
    this.#write(() => {
      for (const shape of shapes) {
        const box = frameOf(shape);
        const [spareX, spareY] = [all.w - box.w, all.h - box.h];
        let [x, y] = [box.x, box.y];
        if (to === 'left') x = all.x;
        else if (to === 'center') x = all.x + spareX / 2;
        else if (to === 'right') x = all.x + spareX;
        else if (to === 'top') y = all.y;
        else if (to === 'middle') y = all.y + spareY / 2;
        else y = all.y + spareY;
        moveShapes(this.doc, [shape], x - box.x, y - box.y);
      }
    });
  }

  /** Evens out the gaps between three or more shapes. */
  distribute(axis: 'x' | 'y'): void {
    const size = axis === 'x' ? 'w' : 'h';
    const items = this.selected()
      .filter(({ kind }) => kind !== 'arrow')
      .map((shape) => ({ shape, box: frameOf(shape) }))
      .sort((a, b) => a.box[axis] - b.box[axis]);
    const all = union(items.map(({ box }) => box));
    if (!all || items.length < 3) return;
    const filled = items.reduce((sum, { box }) => sum + box[size], 0);
    const gap = (all[size] - filled) / (items.length - 1);
    let at = all[axis];
    this.#write(() => {
      for (const { shape, box } of items) {
        const by = at - box[axis];
        moveShapes(this.doc, [shape], axis === 'x' ? by : 0, axis === 'y' ? by : 0);
        at += box[size] + gap;
      }
    });
  }

  #write(work: () => void): void {
    if (!this.isReadOnly) this.doc.transact(work);
  }

  #clearMarks(): void {
    this.#marquee = null;
    this.#guides = [];
    this.#hint = null;
  }

  /** Lets go of shapes that no longer exist, whoever deleted them. */
  #forget(changed: ReadonlySet<string>): void {
    for (const id of changed) {
      if (this.scene.has(id)) continue;
      if (this.#connecting === id) this.#connecting = null;
      if (this.#editing === id) {
        this.#editing = null;
        // Otherwise whatever this person does next would be undone together with their typing.
        this.undoManager.endGroup();
      }
      if (this.#selection.has(id)) {
        this.#selection = new Set([...this.#selection].filter((other) => other !== id));
      }
    }
    this.notify();
  }
}

/** The shape's own rectangle, without the margin that its line adds. */
export function frameOf(shape: Placed): Box {
  if (shape.kind !== 'arrow') return { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
  const { start, control, end } = shape.route;
  const middle = curveAt(start, control, end, 0.5);
  return union(
    [start, middle, end].map((point) => ({ x: point.x, y: point.y, w: 0, h: 0 })),
  ) as Box;
}

/** Moves shapes. An arrow end that is stuck to something stays with it. */
export function moveShapes(doc: Doc, shapes: readonly Placed[], dx: number, dy: number): void {
  for (const shape of shapes) {
    if (shape.kind === 'arrow') {
      for (const key of ['from', 'to'] as const) {
        const end = shape[key];
        if (end.target !== null) continue;
        doc.set(shape.id, key, writeEnd({ ...end, x: round(end.x + dx), y: round(end.y + dy) }));
      }
    } else {
      const { x, y } = shape.kind === 'ink' ? shape.origin : shape;
      doc.set(shape.id, 'at', [round(x + dx), round(y + dy)]);
    }
  }
}
