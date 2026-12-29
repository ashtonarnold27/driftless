import { aroundBox, type Route } from './connector.ts';
import { type Box, expand, type Point } from './geometry.ts';
import { n, strokeOutline } from './ink.ts';
import type { BoardTheme } from './palette.ts';
import type { Placed, PlacedArrow } from './scene.ts';
import { type BoxShape, WEIGHTS } from './shape.ts';
import {
  fitText,
  LABEL_WIDTH,
  LINE_HEIGHT,
  layoutText,
  type Measure,
  type TextLayout,
} from './text-layout.ts';

/**
 * What a shape looks like, as SVG path data and lines of text. The canvas and the SVG export both
 * draw from this, so an exported file cannot look different from the screen.
 */
export interface Drawing {
  readonly paths: readonly DrawnPath[];
  readonly text: DrawnText | null;
  readonly image: DrawnImage | null;
  /** Where the paths are drawn relative to. */
  readonly offset: Point;
}

export interface DrawnPath {
  readonly d: string;
  readonly fill: string | null;
  readonly stroke: string | null;
  readonly width: number;
}

export interface DrawnImage extends Box {
  readonly data: Uint8Array<ArrayBuffer>;
}

export interface DrawnText {
  readonly lines: readonly { readonly text: string; readonly x: number; readonly y: number }[];
  readonly size: number;
  readonly color: string;
  readonly align: 'left' | 'center';
}

const NONE: Point = { x: 0, y: 0 };
export const TEXT_PADDING = 14;
const LABEL_GAP = 5;

/** A shape that has words. */
export type Written = BoxShape | PlacedArrow;

export function drawShape(shape: Placed, theme: BoardTheme, measure: Measure): Drawing {
  const swatch = theme.swatches[shape.color];
  const width = WEIGHTS[shape.weight];
  if (shape.kind === 'ink') {
    const d = strokeOutline(shape.points, width * 1.5);
    const paths = [{ d, fill: swatch.ink, stroke: null, width: 0 }];
    return { paths, text: null, image: null, offset: shape.origin };
  }
  if (shape.kind === 'arrow') {
    // The line stops short of its words, so they can be read on any ground.
    const parts = shape.text
      ? aroundBox(shape.route, expand(shape.label, LABEL_GAP + width / 2))
      : [shape.route];
    const curve = parts
      .map(
        ({ start, control, end }) =>
          `M${n(start.x)} ${n(start.y)}Q${n(control.x)} ${n(control.y)} ${n(end.x)} ${n(end.y)}`,
      )
      .join('');
    const line = { fill: null, stroke: swatch.ink, width };
    return {
      paths: [
        { d: curve, ...line },
        { d: arrowHead(shape.route, width), ...line },
      ],
      text: writtenText(shape, theme, measure),
      image: null,
      offset: NONE,
    };
  }
  if (shape.kind === 'image') {
    // The tinted sheet is what shows while the picture is being decoded, or if it cannot be.
    const { x, y, w, h, data } = shape;
    const sheet = { d: `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`, fill: swatch.tint };
    return {
      paths: [{ ...sheet, stroke: null, width: 0 }],
      text: null,
      image: { x, y, w, h, data },
      offset: NONE,
    };
  }
  return {
    paths: boxPaths(shape, theme),
    text: writtenText(shape, theme, measure),
    image: null,
    offset: NONE,
  };
}

function boxPaths(shape: BoxShape, theme: BoardTheme): DrawnPath[] {
  const { kind, x, y, w, h } = shape;
  const swatch = theme.swatches[shape.color];
  if (kind === 'text') return [];
  if (kind === 'note') {
    // The turned-up corner is what says "paper" without needing a shadow.
    const fold = Math.min(w, h) * 0.14;
    const [right, bottom] = [x + w, y + h];
    const sheet = `M${n(x)} ${n(y)}H${n(right)}V${n(bottom - fold)}L${n(right - fold)} ${n(bottom)}H${n(x)}Z`;
    const corner = `M${n(right)} ${n(bottom - fold)}L${n(right - fold)} ${n(bottom)}V${n(bottom - fold)}Z`;
    return [
      { d: sheet, fill: swatch.tint, stroke: null, width: 0 },
      { d: corner, fill: `${swatch.ink}66`, stroke: null, width: 0 },
    ];
  }
  const line = {
    fill: shape.fill === 'tint' ? swatch.tint : null,
    stroke: swatch.ink,
    width: WEIGHTS[shape.weight],
  };
  return [{ d: outline(shape), ...line }];
}

export function outline({
  kind,
  x,
  y,
  w,
  h,
}: Pick<BoxShape, 'kind' | 'x' | 'y' | 'w' | 'h'>): string {
  const [rx, ry] = [w / 2, h / 2];
  if (kind === 'ellipse') {
    return `M${n(x)} ${n(y + ry)}a${n(rx)} ${n(ry)} 0 1 1 ${n(w)} 0a${n(rx)} ${n(ry)} 0 1 1 ${n(-w)} 0Z`;
  }
  if (kind === 'diamond') {
    return `M${n(x + rx)} ${n(y)}L${n(x + w)} ${n(y + ry)}L${n(x + rx)} ${n(y + h)}L${n(x)} ${n(y + ry)}Z`;
  }
  const r = Math.min(8, rx, ry);
  const turn = (dx: number, dy: number) => `a${n(r)} ${n(r)} 0 0 1 ${n(dx)} ${n(dy)}`;
  return `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}${turn(r, r)}v${n(h - 2 * r)}${turn(-r, r)}h${n(2 * r - w)}${turn(-r, -r)}v${n(2 * r - h)}${turn(r, -r)}Z`;
}

/** The part of a shape that text may cover. */
export function textArea(shape: Written): Box {
  if (shape.kind === 'arrow') return shape.label;
  const { x, y, w, h, kind } = shape;
  if (kind === 'text') return { x, y, w, h };
  // The largest rectangle inside a diamond is half as wide, and inside an ellipse 0.7 times.
  const inset = kind === 'diamond' ? 0.25 : kind === 'ellipse' ? 0.146 : 0;
  const pad = Math.min(TEXT_PADDING, w / 6, h / 6);
  const [px, py] = [w * inset + pad, h * inset + pad];
  return { x: x + px, y: y + py, w: Math.max(w - px * 2, 1), h: Math.max(h - py * 2, 1) };
}

export function textSize(shape: Written, measure: Measure): number {
  return layoutOf(shape, measure).size;
}

/** How many lines the text takes up once it is wrapped. */
export function lineCount(shape: Written, measure: Measure): number {
  return layoutOf(shape, measure).lines.length;
}

function layoutOf(shape: Written, measure: Measure): TextLayout {
  const text = shape.text || ' ';
  if (shape.kind === 'arrow') return layoutText(text, shape.font, LABEL_WIDTH, measure);
  if (shape.kind === 'text') {
    return layoutText(text, shape.font, shape.wrap ?? Number.POSITIVE_INFINITY, measure);
  }
  return fitText(text, shape.font, textArea(shape), measure);
}

export function textColor(shape: Written, theme: BoardTheme): string {
  const { ink, onTint } = theme.swatches[shape.color];
  if (shape.kind === 'arrow') return ink;
  return shape.kind === 'note' || (shape.kind !== 'text' && shape.fill === 'tint') ? onTint : ink;
}

function writtenText(shape: Written, theme: BoardTheme, measure: Measure): DrawnText | null {
  if (!shape.text) return null;
  const area = textArea(shape);
  const isPlain = shape.kind === 'text';
  const layout = layoutOf(shape, measure);
  const line = layout.size * LINE_HEIGHT;
  const top = isPlain ? area.y : area.y + (area.h - layout.height) / 2;
  const x = isPlain ? area.x : area.x + area.w / 2;
  return {
    size: layout.size,
    color: textColor(shape, theme),
    align: isPlain ? 'left' : 'center',
    // The baseline, which sits about a quarter of the letter height above the bottom of the line.
    lines: layout.lines.map((text, i) => ({ text, x, y: top + line * i + layout.size * 0.98 })),
  };
}

function arrowHead({ start, control, end }: Route, width: number): string {
  // Follow the curve's direction where it lands. A straight arrow has its control point halfway.
  let [dx, dy] = [end.x - control.x, end.y - control.y];
  if (Math.hypot(dx, dy) < 0.01) [dx, dy] = [end.x - start.x, end.y - start.y];
  const length = Math.hypot(dx, dy) || 1;
  const reach = Math.min(width * 2.4 + 6, Math.hypot(end.x - start.x, end.y - start.y) * 0.5);
  const wing = (angle: number) => {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const x = end.x - ((dx * cos - dy * sin) / length) * reach;
    const y = end.y - ((dx * sin + dy * cos) / length) * reach;
    return `${n(x)} ${n(y)}`;
  };
  return `M${wing(0.5)}L${n(end.x)} ${n(end.y)}L${wing(-0.5)}`;
}
