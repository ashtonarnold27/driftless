import { type Editor, THEMES, type ThemeName, toSvg } from '@driftless/board';
import { BOARD_FONT, measureText } from '../stage/measure.ts';
import { renderImage } from '../stage/painter.ts';
import { loadPictures } from '../stage/pictures.ts';

export function saveFile(content: BlobPart, type: string, name: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // The download has only been asked for at this point, so give it time to start.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A name that every operating system accepts. */
export function fileName(name: string, extension: string): string {
  const safe = name.replaceAll(/[^\p{L}\p{N} _-]/gu, '').trim();
  return `${safe || 'Untitled board'}${extension}`;
}

/** The selection if there is one, and otherwise the whole board. */
function subject(editor: Editor) {
  return editor.selection.size > 0 ? editor.selected() : editor.scene.ordered();
}

export function exportSvg(editor: Editor, theme: ThemeName, name: string): boolean {
  const options = { theme: THEMES[theme], measure: measureText, fontFamily: BOARD_FONT };
  const svg = toSvg(editor.scene, subject(editor), options);
  if (svg) saveFile(svg, 'image/svg+xml', fileName(name, '.svg'));
  return svg !== null;
}

export async function exportPng(editor: Editor, theme: ThemeName, name: string): Promise<boolean> {
  const shapes = subject(editor);
  await loadPictures(shapes);
  const canvas = renderImage(editor.scene, shapes, THEMES[theme], {
    maxSide: 8000,
    scale: 2,
  });
  if (!canvas) return false;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (blob) saveFile(blob, 'image/png', fileName(name, '.png'));
  return blob !== null;
}

export async function thumbnail(editor: Editor): Promise<Blob | null> {
  const canvas = renderImage(editor.scene, editor.scene.ordered(), THEMES.day, { maxSide: 520 });
  if (!canvas) return null;
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
}
