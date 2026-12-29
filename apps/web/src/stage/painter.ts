import {
  type BoardTheme,
  type Box,
  type Camera,
  type Drawing,
  drawShape,
  type Placed,
  type Scene,
  type Size,
  union,
} from '@driftless/board';
import { BOARD_FONT, measureText } from './measure.ts';
import { pictureOf } from './pictures.ts';

interface Prepared {
  readonly theme: BoardTheme;
  readonly drawing: Drawing;
  readonly paths: readonly Path2D[];
}

export interface Frame {
  readonly camera: Camera;
  readonly view: Size;
  readonly theme: BoardTheme;
  readonly showGrid: boolean;
  /** Its words are drawn by the text field instead. */
  readonly editing: string | null;
}

/** Below this height on screen, letters are a blur and a bar says as much for far less work. */
const SMALLEST_TEXT = 3.5;
const GRID = 24;

/** A rectangle of the canvas, in whole device pixels. */
interface Patch {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Draws the shapes, and as few of them as it can.
 *
 * Panning slides the picture that is already there and draws only the strips that come into view.
 * Editing redraws only the area that looks different. What has to be drawn comes from paths that are
 * built once and kept until their shape changes.
 */
export class Painter {
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  #prepared = new WeakMap<Placed, Prepared>();
  /** What is on the canvas now, or null if that can no longer be relied on. */
  #shown: { key: string; left: number; top: number } | null = null;
  #changed: Box | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    this.#context = canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D;
  }

  /** Forgets everything drawn so far. Needed when the font or the size of the canvas changes. */
  reset(): void {
    this.#prepared = new WeakMap();
    this.#shown = null;
  }

  /** Notes a part of the board that looks different since the last frame. */
  invalidate(area: Box | null): void {
    if (area) this.#changed = this.#changed ? union([this.#changed, area]) : area;
  }

  paint(scene: Scene, frame: Frame, pixelRatio: number): void {
    const { camera, theme, showGrid, editing } = frame;
    const scale = camera.zoom * pixelRatio;
    // The board always starts on a whole pixel, so that a pan can move the old picture exactly.
    const [left, top] = [Math.round(camera.x * scale), Math.round(camera.y * scale)];
    const key = [scale, theme.paper, showGrid, editing].join();
    const { width, height } = this.#canvas;
    const whole = { x: 0, y: 0, w: width, h: height };
    let patches: Patch[] = [whole];
    const shown = this.#shown;
    if (shown?.key === key) {
      const [dx, dy] = [shown.left - left, shown.top - top];
      if (Math.abs(dx) < width && Math.abs(dy) < height) {
        patches = this.#slide(dx, dy);
        if (this.#changed) patches.push(toPatch(this.#changed, scale, left, top, whole));
      }
    }
    for (const patch of patches) {
      if (patch.w > 0 && patch.h > 0) this.#paintPatch(patch, scene, frame, pixelRatio, left, top);
    }
    this.#shown = { key, left, top };
    this.#changed = null;
  }

  /** Moves the picture, and returns the strips along two sides that this uncovers. */
  #slide(dx: number, dy: number): Patch[] {
    if (dx === 0 && dy === 0) return [];
    const { width: w, height: h } = this.#canvas;
    this.#context.setTransform(1, 0, 0, 1, 0, 0);
    this.#context.drawImage(this.#canvas, dx, dy);
    return [
      { x: dx > 0 ? 0 : w + dx, y: 0, w: Math.abs(dx), h },
      { x: 0, y: dy > 0 ? 0 : h + dy, w, h: Math.abs(dy) },
    ];
  }

  #paintPatch(
    patch: Patch,
    scene: Scene,
    frame: Frame,
    pixelRatio: number,
    left: number,
    top: number,
  ): void {
    const context = this.#context;
    const scale = frame.camera.zoom * pixelRatio;
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.beginPath();
    context.rect(patch.x, patch.y, patch.w, patch.h);
    context.clip();
    context.fillStyle = frame.theme.paper;
    context.fillRect(patch.x, patch.y, patch.w, patch.h);
    if (frame.showGrid) paintGrid(context, frame, patch, pixelRatio, left, top);
    context.setTransform(scale, 0, 0, scale, -left, -top);
    context.imageSmoothingQuality = 'high';
    context.lineCap = 'round';
    context.lineJoin = 'round';
    const area = {
      x: (patch.x + left) / scale,
      y: (patch.y + top) / scale,
      w: patch.w / scale,
      h: patch.h / scale,
    };
    for (const shape of scene.within(area)) {
      this.#paintShape(shape, frame, shape.id !== frame.editing);
    }
    context.restore();
  }

  #paintShape(shape: Placed, { theme, camera }: Frame, withText: boolean): void {
    const context = this.#context;
    let prepared = this.#prepared.get(shape);
    if (prepared?.theme !== theme) {
      const drawing = drawShape(shape, theme, measureText);
      prepared = { theme, drawing, paths: drawing.paths.map(({ d }) => new Path2D(d)) };
      this.#prepared.set(shape, prepared);
    }
    const { drawing, paths } = prepared;
    const { offset, text, image } = drawing;
    const isMoved = offset.x !== 0 || offset.y !== 0;
    if (isMoved) context.translate(offset.x, offset.y);
    for (const [i, { fill, stroke, width }] of drawing.paths.entries()) {
      const path = paths[i] as Path2D;
      if (fill) {
        context.fillStyle = fill;
        context.fill(path);
      }
      if (stroke) {
        context.strokeStyle = stroke;
        // Zoomed far out, a true-width line would fade away to nothing.
        context.lineWidth = Math.max(width, 0.8 / camera.zoom);
        context.stroke(path);
      }
    }
    if (image) {
      const picture = pictureOf(image.data);
      if (picture) context.drawImage(picture, image.x, image.y, image.w, image.h);
    }
    if (isMoved) context.translate(-offset.x, -offset.y);
    if (!text || !withText) return;

    context.fillStyle = text.color;
    if (text.size * camera.zoom < SMALLEST_TEXT) {
      context.globalAlpha = 0.35;
      for (const { text: line, x, y } of text.lines) {
        const width = measureText(line, text.size);
        const left = text.align === 'center' ? x - width / 2 : x;
        context.fillRect(left, y - text.size * 0.55, width, text.size * 0.5);
      }
      context.globalAlpha = 1;
      return;
    }
    context.font = `${text.size}px ${BOARD_FONT}`;
    context.textAlign = text.align;
    for (const { text: line, x, y } of text.lines) context.fillText(line, x, y);
  }
}

/** The pixels that an area of the board covers, with room for the soft edges of its lines. */
function toPatch(
  { x, y, w, h }: Box,
  scale: number,
  left: number,
  top: number,
  limit: Patch,
): Patch {
  const margin = 2;
  const x0 = Math.max(Math.floor(x * scale - left) - margin, 0);
  const y0 = Math.max(Math.floor(y * scale - top) - margin, 0);
  const x1 = Math.min(Math.ceil((x + w) * scale - left) + margin, limit.w);
  const y1 = Math.min(Math.ceil((y + h) * scale - top) + margin, limit.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function paintGrid(
  context: CanvasRenderingContext2D,
  { camera, theme }: Frame,
  patch: Patch,
  pixelRatio: number,
  left: number,
  top: number,
): void {
  let step = GRID * camera.zoom * pixelRatio;
  while (step < 18 * pixelRatio) step *= 4;
  const size = Math.min(Math.max(camera.zoom * 1.6, 1.2), 2.5) * pixelRatio;
  // One dot further back than the patch, since a dot can straddle its edge.
  const first = (start: number, origin: number) =>
    (Math.ceil((start + origin) / step) - 1) * step - origin;
  context.fillStyle = theme.grid;
  for (let y = first(patch.y, top); y < patch.y + patch.h; y += step) {
    for (let x = first(patch.x, left); x < patch.x + patch.w; x += step) {
      context.fillRect(x, y, size, size);
    }
  }
}

/** Draws shapes into a new canvas, for pictures of a board. */
export function renderImage(
  scene: Scene,
  shapes: readonly Placed[],
  theme: BoardTheme,
  {
    maxSide,
    scale: wanted = 1,
    padding = 32,
  }: { maxSide: number; scale?: number; padding?: number },
): HTMLCanvasElement | null {
  const box: Box | null = scene.bounds(shapes.map(({ id }) => id));
  if (!box) return null;
  const [w, h] = [box.w + padding * 2, box.h + padding * 2];
  const zoom = Math.min(wanted, maxSide / w, maxSide / h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(Math.round(w * zoom), 1);
  canvas.height = Math.max(Math.round(h * zoom), 1);
  const camera = { x: box.x - padding, y: box.y - padding, zoom };
  const view = { w: canvas.width, h: canvas.height };
  new Painter(canvas).paint(scene, { camera, view, theme, showGrid: false, editing: null }, 1);
  return canvas;
}
