import { Doc, encodeDelta, VersionVector } from '@driftless/crdt';
import { describe, expect, it } from 'vitest';
import { imageType, parseClip, THEMES, toSvg } from '../src/index.ts';
import { createEditor, drag, measure } from './helpers.ts';

const PIXELS = { width: 960, height: 480 };

function picture(length = 50_000): Uint8Array<ArrayBuffer> {
  const data = Uint8Array.from({ length }, (_, i) => (i * 31) % 251);
  data.set([...'RIFF1234WEBP'].map((char) => char.charCodeAt(0)));
  return data;
}

describe('pictures', () => {
  it('knows a picture by its first bytes, and does not accept SVG', () => {
    expect(imageType(picture())).toBe('image/webp');
    expect(imageType(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(imageType(new TextEncoder().encode('<svg onload="alert(1)">'))).toBeNull();
    expect(imageType(new Uint8Array())).toBeNull();
  });

  it('appears at a reasonable size with its middle at the point', () => {
    const editor = createEditor();
    const id = editor.addImage(picture(), PIXELS, { x: 300, y: 200 });
    expect(editor.scene.get(id)).toMatchObject({ kind: 'image', x: 60, y: 80, w: 480, h: 240 });
  });

  it('sends only the new position when a picture is moved', () => {
    const editor = createEditor();
    const id = editor.addImage(picture(), PIXELS, { x: 300, y: 200 });
    const before = editor.doc.vector;
    drag(editor, [300, 200], [400, 260]);
    expect(editor.scene.get(id)).toMatchObject({ x: 160, y: 140 });
    expect(encodeDelta(editor.doc.deltaSince(before)).length).toBeLessThan(60);
  });

  it('keeps its proportions when a corner is dragged', () => {
    const editor = createEditor();
    const id = editor.addImage(picture(), PIXELS, { x: 300, y: 200 });
    editor.select([id]);
    drag(editor, [540, 320], [300, 300]);
    const shape = editor.scene.get(id);
    if (shape?.kind !== 'image') throw new Error('Expected a picture');
    expect(shape.w).toBeLessThan(480);
    expect(shape.w / shape.h).toBeCloseTo(2, 1);
  });

  it('gives back the space when a picture is deleted, and undo brings it back', () => {
    const editor = createEditor();
    const data = picture();
    const id = editor.addImage(data, PIXELS, { x: 300, y: 200 });
    const size = () => encodeDelta(editor.doc.deltaSince(new VersionVector())).length;
    editor.remove([id]);
    expect(size()).toBeLessThan(200);
    editor.undo();
    expect(editor.scene.get(id)).toMatchObject({ kind: 'image', data });
  });

  it('survives the clipboard and ends up inside an exported file', () => {
    const editor = createEditor();
    editor.select([editor.addImage(picture(), PIXELS, { x: 300, y: 200 })]);
    const clip = parseClip(JSON.stringify(editor.copy()));
    if (!clip) throw new Error('Expected a clip');
    const other = createEditor(new Doc(2));
    other.paste(clip);
    expect(other.selected()).toMatchObject([{ kind: 'image', data: picture() }]);
    const svg = toSvg(other.scene, other.selected(), {
      theme: THEMES.day,
      measure,
      fontFamily: 'x',
    });
    expect(svg).toContain('href="data:image/webp;base64,UklGR');
  });
});
