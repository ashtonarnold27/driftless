/** Gives the width of a line of text at a font size. The browser and the tests each bring their own. */
export type Measure = (text: string, size: number) => number;

export const LINE_HEIGHT = 1.3;
/** Words on an arrow start a new line beyond this. */
export const LABEL_WIDTH = 240;

export interface TextLayout {
  readonly lines: readonly string[];
  readonly size: number;
  readonly width: number;
  readonly height: number;
}

/** Breaks text at spaces, and inside a word only when the word alone is wider than a line. */
export function layoutText(
  text: string,
  size: number,
  maxWidth: number,
  measure: Measure,
): TextLayout {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/(?<= )/)) {
      if (measure((line + word).trimEnd(), size) <= maxWidth) {
        line += word;
        continue;
      }
      if (line) lines.push(line.trimEnd());
      line = word;
      while (line.length > 1 && measure(line.trimEnd(), size) > maxWidth) {
        const fit = longestFit(line, size, maxWidth, measure);
        lines.push(line.slice(0, fit));
        line = line.slice(fit);
      }
    }
    lines.push(line.trimEnd());
  }
  const width = Math.max(...lines.map((line) => measure(line, size)));
  return { lines, size, width, height: lines.length * size * LINE_HEIGHT };
}

/** The largest size, no bigger than `size`, at which the text fits its box. */
export function fitText(
  text: string,
  size: number,
  box: { readonly w: number; readonly h: number },
  measure: Measure,
): TextLayout {
  let layout = layoutText(text, size, box.w, measure);
  while (layout.size > 6 && (layout.height > box.h || layout.width > box.w)) {
    layout = layoutText(text, layout.size * 0.9, box.w, measure);
  }
  return layout;
}

function longestFit(line: string, size: number, maxWidth: number, measure: Measure): number {
  let [low, high] = [1, line.length];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(line.slice(0, middle), size) <= maxWidth) low = middle;
    else high = middle - 1;
  }
  // Never cut between the two halves of an emoji.
  const code = line.charCodeAt(low - 1);
  return code >= 0xd800 && code < 0xdc00 ? Math.max(low + (low > 1 ? -1 : 1), 1) : low;
}
