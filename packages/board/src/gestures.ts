import { bendThrough } from './connector.ts';
import { type Editor, frameOf, moveShapes, type PointerInput, type Tool } from './editor.ts';
import {
  type Box,
  boxFromPoints,
  contains,
  containsPoint,
  curveAt,
  distance,
  lerp,
  type Point,
  round,
  union,
} from './geometry.ts';
import { type BoxHandle, type Handle, resizeBox } from './handles.ts';
import { CHUNK, chunkKey, type InkPoint, packPoints } from './ink.ts';
import type { Placed } from './scene.ts';
import { type ArrowEnd, type BoxKind, writeEnd } from './shape.ts';
import { snapBox } from './snap.ts';

/** What happens between pressing and letting go. Everything it writes is one step of undo. */
export interface Gesture {
  move(input: PointerInput): void;
  end?(): void;
}

/** Screen distance below which a press counts as a click and not a drag. */
const SLOP = 4;
const NOTE_SIZE = 200;

export function gestureFor(editor: Editor, input: PointerInput, tool: Tool): Gesture {
  switch (tool) {
    case 'select':
      return selectGesture(editor, input);
    case 'hand':
      return panGesture(editor, input);
    case 'draw':
      return drawGesture(editor, input);
    case 'erase':
      return eraseGesture(editor, input);
    case 'arrow':
      return arrowGesture(editor, input);
    default:
      return boxGesture(editor, input, tool);
  }
}

function selectGesture(editor: Editor, input: PointerInput): Gesture {
  const reach = input.device === 'touch' ? 18 : 9;
  const handle = editor.handleAt(input, reach);
  if (handle) return handleGesture(editor, handle, input);

  const { zoom } = editor.camera;
  const point = editor.toBoard(input);
  const picked = editor.scene.pick(point, (input.device === 'touch' ? 12 : 5) / zoom);
  const frame = editor.selectionBox();
  if (!picked) {
    // The gaps within a group of shapes still belong to the group.
    if (!input.shift && editor.selection.size > 1 && frame && containsPoint(frame, point)) {
      return moveGesture(editor, input, () => editor.select([]));
    }
    return marqueeGesture(editor, input);
  }
  const { shape: hit, part } = picked;
  const wasSelected = editor.selection.has(hit.id);
  if (part === 'hollow' && !wasSelected) {
    // Dragging across the inside of a frame is for selecting what is in it. A click takes the frame.
    return marqueeGesture(editor, input, () => editor.select([...editor.selection, hit.id]));
  }
  if (input.shift) {
    const next = new Set(editor.selection);
    if (wasSelected) next.delete(hit.id);
    else next.add(hit.id);
    editor.select(next);
    return wasSelected ? { move() {} } : moveGesture(editor, input);
  }
  if (!wasSelected) editor.select([hit.id]);
  return moveGesture(editor, input, () => editor.select([hit.id]));
}

function panGesture(editor: Editor, input: PointerInput): Gesture {
  let last: Point = input;
  return {
    move(now) {
      editor.panBy(now.x - last.x, now.y - last.y);
      last = now;
    },
  };
}

function marqueeGesture(editor: Editor, input: PointerInput, click?: () => void): Gesture {
  let moved = false;
  const start = editor.toBoard(input);
  const kept = input.shift ? new Set(editor.selection) : new Set<string>();
  if (!input.shift) editor.select([]);
  return {
    move(now) {
      moved ||= distance(now, input) >= SLOP;
      if (!moved) return;
      const box = boxFromPoints(start, editor.toBoard(now));
      const caught = editor.scene
        .within(box)
        // Something bigger than the marquee has to be surrounded, or it could never be avoided.
        .filter((shape) => contains(box, frameOf(shape)) || touches(shape, box))
        .map(({ id }) => id);
      editor.setMarks({ marquee: box });
      editor.select([...kept, ...caught]);
    },
    end() {
      if (!moved) click?.();
    },
  };
}

function touches(shape: Placed, box: Box): boolean {
  if (shape.kind === 'ink') {
    return shape.points.some(({ x, y }) =>
      containsPoint(box, { x: x + shape.origin.x, y: y + shape.origin.y }),
    );
  }
  if (shape.kind === 'arrow') {
    const { start, end } = shape.route;
    return containsPoint(box, start) || containsPoint(box, end);
  }
  return !contains(frameOf(shape), box);
}

/** `click` runs if the pointer is let go without having moved. */
function moveGesture(editor: Editor, input: PointerInput, click?: () => void): Gesture {
  const start = editor.toBoard(input);
  let shapes = editor.selected();
  let frame = union(shapes.map(frameOf));
  let neighbours: Box[] = [];
  let moving = false;

  const begin = (copy: boolean) => {
    moving = true;
    if (copy) {
      const clip = editor.copy();
      if (clip) editor.insert(clip, { x: 0, y: 0 });
      shapes = editor.selected();
    }
    frame = union(shapes.map(frameOf));
    neighbours = editor.scene
      .within(editor.visible)
      .filter(({ id, kind }) => kind !== 'arrow' && kind !== 'ink' && !editor.selection.has(id))
      .slice(-200)
      .map(frameOf);
  };

  return {
    move(now) {
      if (!moving) {
        if (distance(now, input) < SLOP) return;
        begin(now.alt);
      }
      const point = editor.toBoard(now);
      let [dx, dy] = [point.x - start.x, point.y - start.y];
      if (now.shift) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      if (frame && !now.shift) {
        const target = { ...frame, x: frame.x + dx, y: frame.y + dy };
        const snap = snapBox(target, neighbours, 6 / editor.camera.zoom);
        dx += snap.dx;
        dy += snap.dy;
        editor.setMarks({ guides: snap.guides });
      }
      editor.doc.transact(() => moveShapes(editor.doc, shapes, dx, dy));
    },
    end() {
      if (!moving) click?.();
    },
  };
}

function handleGesture(editor: Editor, handle: Handle, input: PointerInput): Gesture {
  if (handle.type === 'box') return resizeGesture(editor, handle.handle);
  const { part } = handle;
  const arrow = editor.soleArrow();
  if (!arrow) return { move() {} };
  // Words are picked up anywhere, and should not jump so that their middle is under the pointer.
  const { start, control, end } = arrow.route;
  const middle = curveAt(start, control, end, 0.5);
  const grip = editor.toBoard(input);
  let moved = false;
  return {
    move(now) {
      moved ||= distance(now, input) >= SLOP;
      if (!moved) return;
      const point = editor.toBoard(now);
      if (part === 'bend') {
        const target = {
          x: point.x - grip.x + middle.x,
          y: point.y - grip.y + middle.y,
        };
        const bend = bendThrough(arrow, (id) => editor.scene.target(id), target);
        // A nearly straight arrow was most likely meant to be straight.
        editor.doc.set(arrow.id, 'bend', Math.abs(bend) < 0.03 ? 0 : round(bend));
      } else {
        const other = part === 'from' ? arrow.to : arrow.from;
        editor.doc.set(arrow.id, part, writeEnd(findEnd(editor, point, now.alt, other.target)));
      }
    },
  };
}

function resizeGesture(editor: Editor, handle: BoxHandle): Gesture {
  const shapes = editor.selected();
  const from = union(shapes.map(frameOf)) as Box;
  const isCorner = handle.x !== 0 && handle.y !== 0;
  // Letters cannot be stretched and pictures should not be, so a corner scales these evenly.
  const isRigid = shapes.some(({ kind }) => kind === 'text' || kind === 'image');
  return {
    move(now) {
      const options = {
        keepRatio: now.shift || (isCorner && isRigid),
        fromCenter: now.alt,
      };
      const to = resizeBox(from, handle, editor.toBoard(now), options);
      editor.doc.transact(() => {
        for (const shape of shapes) scaleShape(editor, shape, from, to, isCorner);
      });
    },
  };
}

function scaleShape(editor: Editor, shape: Placed, from: Box, to: Box, isCorner: boolean): void {
  const { doc } = editor;
  const [sx, sy] = [to.w / Math.max(from.w, 0.01), to.h / Math.max(from.h, 0.01)];
  const map = ({ x, y }: Point) => ({
    x: round(to.x + (x - from.x) * sx),
    y: round(to.y + (y - from.y) * sy),
  });
  if (shape.kind === 'arrow') {
    if (shape.from.target === null) {
      doc.set(shape.id, 'from', writeEnd({ ...shape.from, ...map(shape.from) }));
    }
    if (shape.to.target === null) {
      doc.set(shape.id, 'to', writeEnd({ ...shape.to, ...map(shape.to) }));
    }
    return;
  }
  const at = map(shape.kind === 'ink' ? shape.origin : shape);
  doc.set(shape.id, 'at', [at.x, at.y]);
  if (shape.kind === 'ink') {
    doc.set(shape.id, 'scale', [round(shape.scale.x * sx), round(shape.scale.y * sy)]);
  } else if (shape.kind !== 'text') {
    doc.set(shape.id, 'size', [round(shape.w * sx), round(shape.h * sy)]);
  } else if (isCorner) {
    doc.set(shape.id, 'font', round(shape.font * sx));
    if (shape.wrap !== null) doc.set(shape.id, 'wrap', round(shape.wrap * sx));
  } else if (sx !== 1) {
    doc.set(shape.id, 'wrap', round(shape.w * sx));
  }
}

function boxGesture(editor: Editor, input: PointerInput, kind: BoxKind): Gesture {
  const start = editor.toBoard(input);
  if (kind === 'text') {
    const id = editor.create('text', { x: start.x, y: start.y - 16 });
    return { move() {}, end: () => finish(editor, id, true) };
  }
  if (kind === 'note') {
    const at = { x: start.x - NOTE_SIZE / 2, y: start.y - NOTE_SIZE / 2 };
    const id = editor.create('note', at, { size: [NOTE_SIZE, NOTE_SIZE] });
    return {
      move(now) {
        const { x, y } = editor.toBoard(now);
        editor.doc.set(id, 'at', [round(x - NOTE_SIZE / 2), round(y - NOTE_SIZE / 2)]);
      },
      end: () => finish(editor, id, true),
    };
  }
  const id = editor.create(kind, start, { size: [1, 1] });
  let dragged = false;
  return {
    move(now) {
      dragged ||= distance(now, input) >= SLOP;
      if (!dragged) return;
      const point = editor.toBoard(now);
      let [w, h] = [point.x - start.x, point.y - start.y];
      if (now.shift) {
        const side = Math.max(Math.abs(w), Math.abs(h));
        [w, h] = [side * Math.sign(w || 1), side * Math.sign(h || 1)];
      }
      const origin = now.alt ? { x: start.x - w, y: start.y - h } : start;
      const box = boxFromPoints(origin, { x: start.x + w, y: start.y + h });
      editor.doc.transact(() => {
        editor.doc.set(id, 'at', [round(box.x), round(box.y)]);
        editor.doc.set(id, 'size', [round(Math.max(box.w, 1)), round(Math.max(box.h, 1))]);
      });
    },
    end() {
      if (!dragged) {
        const [w, h] = kind === 'rect' ? [200, 120] : [160, 160];
        editor.doc.transact(() => {
          editor.doc.set(id, 'at', [round(start.x - w / 2), round(start.y - h / 2)]);
          editor.doc.set(id, 'size', [w, h]);
        });
      }
      finish(editor, id, false);
    },
  };
}

function finish(editor: Editor, id: string, edit: boolean): void {
  editor.setTool('select');
  if (edit) editor.startEditing(id, true);
  else editor.select([id]);
}

function arrowGesture(editor: Editor, input: PointerInput): Gesture {
  const start = editor.toBoard(input);
  const from = findEnd(editor, start, input.alt, null);
  let id: string | null = null;
  return {
    move(now) {
      const point = editor.toBoard(now);
      if (id === null) {
        if (distance(now, input) < SLOP) return;
        id = editor.create('arrow', start, { from: writeEnd(from), to: [point.x, point.y] });
      }
      editor.doc.set(id, 'to', writeEnd(findEnd(editor, point, now.alt, from.target)));
    },
    end() {
      if (id !== null) finish(editor, id, false);
    },
  };
}

/** Finds what an arrow's end should stick to. Holding alt, or `taken`, leaves it loose. */
function findEnd(editor: Editor, point: Point, loose: boolean, taken: string | null): ArrowEnd {
  const { zoom } = editor.camera;
  const target = loose
    ? null
    : editor.scene.hit(point, 8 / zoom, ({ id, kind }) => kind !== 'arrow' && id !== taken);
  editor.setMarks({ hint: target?.id ?? null });
  const at = { x: round(point.x), y: round(point.y) };
  if (!target || target.kind === 'arrow') return { ...at, target: null, u: 0.5, v: 0.5 };
  const share = (value: number) => {
    const inside = Math.min(Math.max(value, 0), 1);
    // Most arrows mean "to this", not "to this exact spot", so the middle half pulls to the centre.
    return Math.abs(inside - 0.5) < 0.25 ? 0.5 : round(inside);
  };
  const u = share((point.x - target.x) / Math.max(target.w, 1));
  const v = share((point.y - target.y) / Math.max(target.h, 1));
  return { ...at, target: target.id, u, v };
}

function drawGesture(editor: Editor, input: PointerInput): Gesture {
  const origin = editor.toBoard(input);
  const first: InkPoint = { x: 0, y: 0, pressure: input.device === 'pen' ? input.pressure : 0.6 };
  let chunk = [first];
  let index = 0;
  let last = first;
  const at = { x: round(origin.x), y: round(origin.y) };
  const id = editor.create('ink', at, { [chunkKey(0)]: packPoints(chunk) });

  const add = (now: PointerInput) => {
    const { x, y } = editor.toBoard(now);
    const point = { x: x - at.x, y: y - at.y };
    const step = distance(point, last) * editor.camera.zoom;
    if (step < 1.5) return;
    // A mouse has no pressure, so a quick movement stands in for a light one.
    const pressure =
      now.device === 'pen'
        ? now.pressure
        : last.pressure + (0.85 - Math.min(step / 40, 1) * 0.6 - last.pressure) * 0.25;
    if (chunk.length === CHUNK) {
      chunk = [];
      index++;
    }
    last = { ...point, pressure };
    chunk.push(last);
    editor.doc.set(id, chunkKey(index), packPoints(chunk));
  };
  return { move: add };
}

function eraseGesture(editor: Editor, input: PointerInput): Gesture {
  let last: Point = input;
  const erase = (screen: Point) => {
    const { zoom } = editor.camera;
    const hit = editor.scene.hit(editor.toBoard(screen), 8 / zoom);
    if (hit) editor.remove([hit.id]);
  };
  erase(input);
  return {
    move(now) {
      // A fast swipe skips over thin lines, so look along the way as well.
      const steps = Math.ceil(distance(last, now) / 6);
      for (let i = 1; i <= steps; i++) erase(lerp(last, now, i / steps));
      last = now;
    },
  };
}
