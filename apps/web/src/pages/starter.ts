import {
  CHUNK,
  chunkKey,
  type Editor,
  FONT_SIZES,
  type Point,
  packPoints,
  round,
} from '@driftless/board';
import { contourLines } from '../contours.ts';
import type { BoardSession } from '../session/session.ts';

type Fields = Parameters<Editor['create']>[2];

/** Fills a new board with a trip plan drawn over its own map, using nothing but ordinary shapes. */
export function plantStarter({ editor, doc }: BoardSession): void {
  doc.set('board', 'name', 'A weekend in the Driftless');
  drawHills(editor);
  drawRiver(editor);

  const title = editor.create('text', { x: -40, y: -190 }, { color: 'black', font: 64 });
  doc.insertText(title, 'text', 0, 'A weekend in the Driftless');
  const lead = editor.create('text', { x: -36, y: -98 }, { font: 24, color: 'brown', wrap: 620 });
  doc.insertText(lead, 'text', 0, 'The corner of Wisconsin that the glaciers missed');

  const note = (x: number, y: number, color: string, text: string, size = 190) =>
    box(editor, 'note', { x, y }, { color, size: [size, size], font: 24 }, text);
  const camp = note(20, 90, 'green', 'Friday\nCamp at Wildcat Mountain');
  const paddle = note(880, 400, 'blue', 'Saturday\nPaddle the Kickapoo');
  const cheese = note(880, 90, 'yellow', 'Rainy day plan: cheese in Viroqua');
  const climb = note(1210, 250, 'brown', 'Sunday\nClimb to the overlook before breakfast');
  const rain = box(
    editor,
    'diamond',
    { x: 450, y: 220 },
    { color: 'purple', size: [270, 200], font: 24, fill: 'tint' },
    'Raining?',
  );
  box(
    editor,
    'rect',
    { x: 40, y: 640 },
    { color: 'black', size: [340, 130], font: 20, fill: 'tint', weight: 'thin' },
    'Drag any of these. The arrows follow, and undo only takes back what you did.',
  );

  link(editor, camp, rain, { bend: -0.12 });
  link(editor, rain, cheese, { color: 'purple', bend: -0.1 });
  link(editor, rain, paddle, { color: 'purple', bend: 0.1 });
  link(editor, cheese, climb, { bend: -0.12 });
  link(editor, paddle, climb, { bend: 0.12 });
  for (const [x, y, word] of [
    [752, 196, 'yes'],
    [752, 424, 'no'],
  ] as const) {
    const label = editor.create('text', { x, y }, { font: 24, color: 'purple' });
    doc.insertText(label, 'text', 0, word);
  }
  circle(editor, { x: 474, y: 850 }, 'red');
  const start = editor.create('text', { x: 420, y: 895 }, { font: 24, color: 'red' });
  doc.insertText(start, 'text', 0, 'put in here');
  // The example is where this board begins, so there is nothing before it to undo to.
  editor.undoManager.clear();
}

function box(
  editor: Editor,
  kind: 'note' | 'rect' | 'diamond',
  at: Point,
  fields: Fields,
  text: string,
): string {
  const id = editor.create(kind, at, { font: FONT_SIZES.medium, ...fields });
  editor.doc.insertText(id, 'text', 0, text);
  return id;
}

function link(editor: Editor, from: string, to: string, fields: Fields): void {
  const end = (id: string) => {
    const shape = editor.scene.get(id);
    const at = shape && shape.kind !== 'arrow' ? shape : { x: 0, y: 0 };
    return [at.x, at.y, id, 0.5, 0.5];
  };
  editor.create(
    'arrow',
    { x: 0, y: 0 },
    { color: 'black', from: end(from), to: end(to), ...fields },
  );
}

function ink(editor: Editor, points: readonly Point[], fields: Fields, pressure = 0.45): void {
  const [first] = points;
  if (!first) return;
  const at = { x: round(first.x), y: round(first.y) };
  const local = points.map(({ x, y }) => ({ x: x - at.x, y: y - at.y, pressure }));
  const chunks: Record<string, Uint8Array> = {};
  for (let i = 0; i * CHUNK < local.length; i++) {
    chunks[chunkKey(i)] = packPoints(local.slice(i * CHUNK, (i + 1) * CHUNK));
  }
  editor.create('ink', at, { ...fields, ...chunks });
}

function drawHills(editor: Editor): void {
  const hills = [
    { x: 180, y: 300, r: 250, top: 1 },
    { x: 1260, y: 420, r: 300, top: 1.15 },
    { x: 760, y: 40, r: 170, top: 0.62 },
  ];
  const height = (x: number, y: number) => {
    let sum = 0;
    for (const { x: hx, y: hy, r, top } of hills) {
      const [dx, dy] = [(x - hx) / r, (y - hy) / r];
      const angle = Math.atan2(dy, dx);
      const rough = 1 + 0.16 * Math.sin(angle * 3 + hx) + 0.08 * Math.sin(angle * 5 + hy);
      sum += top * Math.exp(-(dx * dx + dy * dy) * rough);
    }
    return sum;
  };
  const grid = { x: -340, y: -340, columns: 136, rows: 84, step: 16 };
  for (const level of [0.2, 0.34, 0.5, 0.68, 0.88]) {
    for (const line of contourLines(height, grid, level)) {
      ink(editor, line, { color: 'brown', weight: 'thin' }, level === 0.5 ? 0.6 : 0.15);
    }
  }
}

function drawRiver(editor: Editor): void {
  const points: Point[] = [];
  for (let t = 0; t <= 1; t += 0.006) {
    points.push({
      x: 470 + t * 640 + Math.sin(t * 12) * 26,
      y: 850 - t * 240 + Math.sin(t * 17) * 34,
    });
  }
  ink(editor, points, { color: 'blue', weight: 'thick' }, 0.7);
}

function circle(editor: Editor, { x, y }: Point, color: string): void {
  const points: Point[] = [];
  for (let a = -0.4; a < Math.PI * 2 + 0.1; a += 0.22) {
    points.push({ x: x + Math.cos(a) * (26 + a), y: y + Math.sin(a) * (20 + a * 0.6) });
  }
  ink(editor, points, { color, weight: 'medium' });
}
