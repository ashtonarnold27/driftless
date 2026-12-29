import {
  type Editor,
  handleCursor,
  type Point,
  type PointerInput,
  type Tool,
} from '@driftless/board';

/** Turns browser pointer and wheel events into calls on an editor. */
export class PointerControls {
  /** Held down, the space bar turns any tool into the hand. */
  isSpaceDown = false;
  readonly #editor: Editor;
  readonly #element: HTMLElement;
  readonly #onHover: (point: Point | null) => void;
  readonly #touches = new Map<number, Point>();
  readonly #abort = new AbortController();
  #active: number | null = null;
  #pinch: { distance: number; middle: Point } | null = null;
  #hasPen = false;
  #lastPointer = '';
  #lastTap: (Point & { time: number }) | null = null;

  constructor(editor: Editor, element: HTMLElement, onHover: (point: Point | null) => void) {
    this.#editor = editor;
    this.#element = element;
    this.#onHover = onHover;
    const { signal } = this.#abort;
    element.addEventListener('pointerdown', this.#down, { signal });
    element.addEventListener('pointermove', this.#move, { signal });
    element.addEventListener('pointerup', this.#up, { signal });
    element.addEventListener('pointercancel', this.#cancel, { signal });
    element.addEventListener('pointerleave', () => onHover(null), { signal });
    element.addEventListener('dblclick', this.#double, { signal });
    // After a tap, browsers imitate a mouse, and that would take the focus from a field just opened.
    const keepFocus = (event: MouseEvent) => {
      if (this.#lastPointer === 'touch' && !isInTextField(event)) event.preventDefault();
    };
    element.addEventListener('mousedown', keepFocus, { signal });
    element.addEventListener('wheel', this.#wheel, { signal, passive: false });
    // Safari would otherwise zoom the whole page on a trackpad pinch.
    element.addEventListener('gesturestart', (event) => event.preventDefault(), { signal });
  }

  dispose(): void {
    this.#abort.abort();
  }

  updateCursor(hover?: PointerInput): void {
    const { tool, isBusy } = this.#editor;
    let cursor = 'crosshair';
    if (this.isSpaceDown || tool === 'hand') cursor = isBusy ? 'grabbing' : 'grab';
    else if (tool === 'text') cursor = 'text';
    else if (tool === 'select') {
      const handle = hover && !isBusy ? this.#editor.handleAt(hover) : null;
      if (isBusy) return;
      const over =
        hover && this.#editor.scene.hit(this.#editor.toBoard(hover), 5 / this.#editor.camera.zoom);
      cursor = handle ? handleCursor(handle) : over ? 'move' : 'default';
    }
    this.#element.style.cursor = cursor;
  }

  #read(event: PointerEvent | MouseEvent): PointerInput {
    const frame = this.#element.getBoundingClientRect();
    const pointer = event as Partial<PointerEvent>;
    return {
      x: event.clientX - frame.left,
      y: event.clientY - frame.top,
      pressure: pointer.pressure ?? 0.5,
      device:
        pointer.pointerType === 'pen' || pointer.pointerType === 'touch'
          ? pointer.pointerType
          : 'mouse',
      shift: event.shiftKey,
      alt: event.altKey,
    };
  }

  readonly #down = (event: PointerEvent) => {
    if (isInTextField(event)) return;
    const input = this.#read(event);
    this.#lastPointer = event.pointerType;
    if (event.pointerType === 'pen') this.#hasPen = true;
    if (event.pointerType === 'touch') {
      // A hand resting beside the pen, or a third finger during a pinch, is not meant as anything.
      const isOtherDevice = this.#active !== null && !this.#touches.has(this.#active);
      if (isOtherDevice || this.#pinch) return;
      this.#touches.set(event.pointerId, input);
      if (this.#touches.size === 2) {
        // A second finger means the first one was the start of a pinch and not of a drawing.
        this.#editor.cancel();
        this.#active = null;
        this.#pinch = this.#measurePinch();
        return;
      }
    }
    if (this.#active !== null || event.button > 1) return;
    // Keeps a text field that is open from losing its focus before its text is stored.
    this.#element.focus({ preventScroll: true });
    this.#element.setPointerCapture(event.pointerId);
    this.#active = event.pointerId;
    // Someone who draws with a pen rests a hand on the glass, so fingers only move the paper.
    const isPalm = event.pointerType === 'touch' && this.#hasPen;
    const pans = this.isSpaceDown || event.button === 1 || isPalm;
    const tool: Tool = pans ? 'hand' : this.#editor.tool;
    this.#editor.pointerDown(input, tool);
    if (pans) this.#element.style.cursor = 'grabbing';
  };

  readonly #move = (event: PointerEvent) => {
    const input = this.#read(event);
    this.#onHover(input);
    if (this.#touches.has(event.pointerId)) this.#touches.set(event.pointerId, input);
    if (this.#pinch) {
      this.#applyPinch();
      return;
    }
    if (event.pointerId !== this.#active) {
      if (this.#active === null) this.updateCursor(input);
      return;
    }
    // A fast pen reports several positions per frame. Using them all keeps curves round.
    const events = event.getCoalescedEvents?.() ?? [];
    if (events.length > 1 && this.#editor.tool === 'draw') {
      for (const each of events) this.#editor.pointerMove(this.#read(each));
    } else {
      this.#editor.pointerMove(input);
    }
  };

  readonly #up = (event: PointerEvent) => {
    this.#touches.delete(event.pointerId);
    if (this.#touches.size < 2) this.#pinch = null;
    if (event.pointerId !== this.#active) return;
    this.#active = null;
    this.#editor.pointerUp();
    this.updateCursor(this.#read(event));
    if (event.pointerType === 'touch') this.#tap(event);
  };

  /** Not every browser reports a double click for two taps on something that handles touch itself. */
  #tap(event: PointerEvent): void {
    const { x, y } = this.#read(event);
    const last = this.#lastTap;
    this.#lastTap = { x, y, time: event.timeStamp };
    if (!last || event.timeStamp - last.time > 350) return;
    if (Math.hypot(x - last.x, y - last.y) > 24) return;
    this.#lastTap = null;
    this.#editor.doubleClick({ x, y });
  }

  readonly #cancel = (event: PointerEvent) => {
    this.#touches.delete(event.pointerId);
    if (this.#touches.size < 2) this.#pinch = null;
    if (event.pointerId !== this.#active) return;
    this.#active = null;
    this.#editor.cancel();
  };

  readonly #double = (event: MouseEvent) => {
    // Two taps have been dealt with already.
    if (isInTextField(event) || this.#lastPointer === 'touch') return;
    this.#editor.doubleClick(this.#read(event));
  };

  readonly #wheel = (event: WheelEvent) => {
    event.preventDefault();
    const { x, y } = this.#read(event);
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    if (event.ctrlKey || event.metaKey) {
      const step = Math.min(Math.max(event.deltaY * unit, -60), 60);
      this.#editor.zoomTo(this.#editor.camera.zoom * Math.exp(-step * 0.01), { x, y });
      return;
    }
    const isSideways = event.shiftKey && event.deltaX === 0;
    const [dx, dy] = isSideways ? [event.deltaY, 0] : [event.deltaX, event.deltaY];
    this.#editor.panBy(-dx * unit, -dy * unit);
  };

  #measurePinch(): { distance: number; middle: Point } {
    const [a, b] = [...this.#touches.values()] as [Point, Point];
    return {
      distance: Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1),
      middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  }

  #applyPinch(): void {
    const before = this.#pinch as { distance: number; middle: Point };
    const now = this.#measurePinch();
    this.#editor.panBy(now.middle.x - before.middle.x, now.middle.y - before.middle.y);
    this.#editor.zoomTo((this.#editor.camera.zoom * now.distance) / before.distance, now.middle);
    this.#pinch = now;
  }
}

/** The text field lies inside the surface, and there the pointer is for placing the caret. */
function isInTextField(event: Event): boolean {
  return event.target instanceof HTMLTextAreaElement;
}
