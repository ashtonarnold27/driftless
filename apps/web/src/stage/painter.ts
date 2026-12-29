import {
  type BoardTheme,
  type Box,
  type Camera,
  type Drawing,
  drawShape,
  type Placed,
  type Scene,
  type Size,
  visibleArea,
} from '@driftless/board';
import { BOARD_FONT, measureText } from './measure.ts';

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

/** Draws the shapes. Each shape's paths are built once and kept until that shape changes. */
export class Painter {
  readonly #context: CanvasRenderingContext2D;
  #prepared = new WeakMap<Placed, Prepared>();

  constructor(canvas: HTMLCanvasElement) {
    this.#context = canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D;
  }

  /** Forgets everything drawn so far. Needed when the font changes. */
  reset(): void {
    this.#prepared = new WeakMap();
  }

  paint(scene: Scene, frame: Frame, pixelRatio: number): number {
    const { camera, view, theme } = frame;
    const context = this.#context;
    const scale = camera.zoom * pixelRatio;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.fillStyle = theme.paper;
    context.fillRect(0, 0, view.w, view.h);
    if (frame.showGrid) paintGrid(context, frame);

    context.setTransform(scale, 0, 0, scale, -camera.x * scale, -camera.y * scale);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    const visible = scene.within(visibleArea(camera, view));
    for (const shape of visible) this.#paintShape(shape, frame, shape.id !== frame.editing);
    return visible.length;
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
    const { offset, text } = drawing;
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

function paintGrid(context: CanvasRenderingContext2D, { camera, view, theme }: Frame): void {
  let step = GRID * camera.zoom;
  while (step < 18) step *= 4;
  const size = Math.min(Math.max(camera.zoom * 1.6, 1.2), 2.5);
  const phase = (at: number) => (((-at * camera.zoom) % step) + step) % step;
  context.fillStyle = theme.grid;
  for (let y = phase(camera.y); y < view.h; y += step) {
    for (let x = phase(camera.x); x < view.w; x += step) context.fillRect(x, y, size, size);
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
