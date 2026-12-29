import { drawShape } from './drawing.ts';
import { expand } from './geometry.ts';
import { imageType, toBase64 } from './image.ts';
import { n } from './ink.ts';
import type { BoardTheme } from './palette.ts';
import type { Placed, Scene } from './scene.ts';
import type { Measure } from './text-layout.ts';

export interface SvgOptions {
  readonly theme: BoardTheme;
  readonly measure: Measure;
  readonly fontFamily: string;
  readonly padding?: number;
  readonly background?: boolean;
}

/** A standalone SVG file of some shapes, or null if there are none. */
export function toSvg(scene: Scene, shapes: readonly Placed[], options: SvgOptions): string | null {
  const { theme, measure, fontFamily, padding = 32, background = true } = options;
  const bounds = scene.bounds(shapes.map(({ id }) => id));
  if (!bounds) return null;
  const view = expand(bounds, padding);
  const parts: string[] = [];
  if (background) {
    parts.push(
      `<rect x="${n(view.x)}" y="${n(view.y)}" width="${n(view.w)}" height="${n(view.h)}" fill="${theme.paper}"/>`,
    );
  }
  for (const shape of shapes) {
    const { paths, text, image, offset } = drawShape(shape, theme, measure);
    const moved =
      offset.x || offset.y ? ` transform="translate(${n(offset.x)} ${n(offset.y)})"` : '';
    for (const { d, fill, stroke, width } of paths) {
      const line = stroke
        ? ` stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`
        : '';
      parts.push(`<path d="${d}" fill="${fill ?? 'none'}"${line}${moved}/>`);
    }
    const type = image && imageType(image.data);
    if (type) {
      const { x, y, w, h, data } = image;
      parts.push(
        `<image x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="none" href="data:${type};base64,${toBase64(data)}"/>`,
      );
    }
    if (text) {
      const anchor = text.align === 'center' ? ' text-anchor="middle"' : '';
      const spans = text.lines
        .map(({ text: line, x, y }) => `<tspan x="${n(x)}" y="${n(y)}">${escapeXml(line)}</tspan>`)
        .join('');
      parts.push(
        `<text font-family="${escapeXml(fontFamily)}" font-size="${n(text.size)}" fill="${text.color}"${anchor} xml:space="preserve">${spans}</text>`,
      );
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(view.x)} ${n(view.y)} ${n(view.w)} ${n(view.h)}" width="${n(view.w)}" height="${n(view.h)}">${parts.join('')}</svg>`;
}

function escapeXml(text: string): string {
  return (
    text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      // XML has no way to write most control characters, even escaped.
      .replaceAll(/[\p{Cc}--[\t\n\r]]/gv, '')
  );
}
