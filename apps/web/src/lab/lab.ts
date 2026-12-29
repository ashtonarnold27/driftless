import { Editor, FONT_SIZES, writeEnd } from '@driftless/board';
import { Doc, type Stamp } from '@driftless/crdt';
import { type ByteConnection, decodeMessage, Room, SimulatedWire } from '@driftless/sync';
import { PresenceSender } from '../session/presence-sender.ts';
import { measureText } from '../stage/measure.ts';

export type Side = 'left' | 'right';

/** One of the two copies. Both live in this page, but nothing passes between them except bytes. */
export interface Copy {
  readonly letter: 'A' | 'B';
  readonly doc: Doc;
  readonly room: Room;
  readonly editor: Editor;
  readonly presence: PresenceSender;
}

/** A message on its way across, for showing on the wire. */
export interface Packet {
  readonly toward: Side;
  readonly kind: 'have' | 'delta' | 'presence';
  readonly size: number;
  readonly sentAt: number;
  readonly duration: number;
}

const HEARTBEAT = 1500;

export class Lab {
  readonly left: Copy;
  readonly right: Copy;
  readonly wire: SimulatedWire;
  /** Bytes of document changes sent so far. Cursors are left out, since they never stop. */
  bytes = 0;
  readonly packets: Packet[] = [];
  readonly #listeners = new Set<() => void>();
  readonly #timers: ReturnType<typeof setInterval>[] = [];
  #isDisposed = false;

  constructor(latency: number) {
    this.left = createCopy('A', 1, 'blue');
    this.right = createCopy('B', 2, 'red');
    let onLeft: ByteConnection | null = null;
    let onRight: ByteConnection | null = null;
    this.wire = new SimulatedWire({
      conditions: { latency },
      deliver: {
        left: (bytes) => onLeft?.receive(bytes),
        right: (bytes) => onRight?.receive(bytes),
      },
      onSend: (toward, bytes, delay) => this.#track(toward, bytes, delay),
    });
    onLeft = this.left.room.connect((bytes) => this.wire.send('right', bytes));
    onRight = this.right.room.connect((bytes) => this.wire.send('left', bytes));
    this.#timers.push(setInterval(() => this.#beat(), HEARTBEAT));
    for (const { doc } of this.copies) doc.onChange(() => this.#notify());
  }

  get copies(): readonly [Copy, Copy] {
    return [this.left, this.right];
  }

  get isOnline(): boolean {
    return this.wire.conditions.online;
  }

  get isDisposed(): boolean {
    return this.#isDisposed;
  }

  get isSame(): boolean {
    return this.left.doc.vector.equals(this.right.doc.vector);
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  setOnline(online: boolean): void {
    this.wire.conditions.online = online;
    if (online) this.#beat();
    this.#notify();
  }

  dispose(): void {
    this.#isDisposed = true;
    for (const timer of this.#timers) clearInterval(timer);
    for (const { room, editor, presence } of this.copies) {
      presence.stop();
      room.dispose();
      editor.dispose();
    }
    this.#listeners.clear();
  }

  #beat(): void {
    for (const { room } of this.copies) room.heartbeat();
  }

  #track(toward: Side, bytes: Uint8Array, delay: number): void {
    const { type } = decodeMessage(bytes);
    if (type === 'delta' || type === 'part') this.bytes += bytes.length;
    const sentAt = performance.now();
    this.packets.push({
      toward,
      kind: type === 'part' ? 'delta' : type,
      size: bytes.length,
      sentAt,
      duration: Math.max(delay, 220),
    });
    if (this.packets.length > 200) this.packets.shift();
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}

function createCopy(letter: 'A' | 'B', replica: number, color: 'blue' | 'red'): Copy {
  const doc = new Doc(replica);
  const room = new Room(doc, { schedule: (flush) => setTimeout(flush, 33) });
  const editor = new Editor(doc, measureText);
  const presence = new PresenceSender(room, editor, { name: `Copy ${letter}`, color });
  return { letter, doc, room, editor, presence };
}

export interface Experiment {
  readonly id: string;
  readonly title: string;
  /** What each side is doing while the wire is cut. */
  readonly during: string;
  /** What to look for once the copies have merged. */
  readonly after: string;
  /** Lays out the starting board and returns the shape to watch. */
  readonly prepare: (copy: Copy) => string;
  readonly run: (lab: Lab, id: string) => Promise<void>;
}

const CENTER = { x: -110, y: -110 };

function addNote(copy: Copy, text: string, color = 'yellow'): string {
  const id = copy.editor.create('note', CENTER, {
    size: [220, 220],
    color,
    font: FONT_SIZES.medium,
  });
  copy.doc.insertText(id, 'text', 0, text);
  return id;
}

export const EXPERIMENTS: readonly Experiment[] = [
  {
    id: 'type',
    title: 'Write in the same note',
    during: 'Both copies are typing at the end of the same sentence.',
    after:
      'Both sentences survive, whole and in the same order on each side. Letters from one never land inside the other.',
    prepare: (copy) => addNote(copy, 'Bring:'),
    run: async (lab, id) => {
      await Promise.all([
        typeAt(lab, lab.left, id, 6, ' dry socks'),
        typeAt(lab, lab.right, id, 6, ' a tent'),
      ]);
    },
  },
  {
    id: 'move',
    title: 'Move it and recolor it',
    during: 'Copy A drags the note while copy B gives it a new color.',
    after:
      'The note is moved and recolored. Each field is settled on its own, so two different changes to one shape never compete.',
    prepare: (copy) => addNote(copy, 'Meet at the bridge'),
    run: async (lab, id) => {
      await Promise.all([
        glide(lab, lab.left, id, { x: -110, y: -110 }, { x: 60, y: -190 }),
        pause(lab, 700).then(() => lab.right.doc.set(id, 'color', 'purple')),
      ]);
    },
  },
  {
    id: 'clash',
    title: 'Drag it two ways',
    during: 'Both copies are dragging the same note, in opposite directions.',
    after:
      'It cannot be in two places, so one drag wins, and both sides pick the same one: the write with the higher counter, or on a tie the higher copy id.',
    prepare: (copy) => addNote(copy, 'Campsite'),
    run: async (lab, id) => {
      await Promise.all([
        glide(lab, lab.left, id, CENTER, { x: -300, y: -160 }),
        glide(lab, lab.right, id, CENTER, { x: 80, y: 0 }),
      ]);
    },
  },
  {
    id: 'delete',
    title: 'Delete what they edit',
    during: 'Copy A deletes the note while copy B is still writing in it.',
    after:
      'The deletion holds, but nothing is lost. Click on copy A and press Ctrl+Z: the note returns with everything copy B wrote.',
    prepare: (copy) => addNote(copy, 'Old plan', 'green'),
    run: async (lab, id) => {
      await Promise.all([
        pause(lab, 500).then(() => lab.left.editor.remove([id])),
        typeAt(lab, lab.right, id, 8, ', now with a canoe'),
      ]);
    },
  },
  {
    id: 'arrow',
    title: 'Pull an arrow apart',
    during: 'Each copy moves the shape at one end of the arrow.',
    after:
      'The arrow joins the shapes where both people left them. It is worked out from the shapes each time it is drawn, so there was nothing to conflict.',
    prepare: (copy) => {
      const make = (x: number, word: string, color: string) => {
        const id = copy.editor.create(
          'ellipse',
          { x, y: -60 },
          { size: [150, 120], color, fill: 'tint', font: 24 },
        );
        copy.doc.insertText(id, 'text', 0, word);
        return id;
      };
      const [from, to] = [make(-260, 'Put in', 'blue'), make(110, 'Take out', 'green')];
      const end = (target: string) => writeEnd({ x: 0, y: 0, target, u: 0.5, v: 0.5 });
      copy.editor.create('arrow', CENTER, { from: end(from), to: end(to) });
      return from;
    },
    run: async (lab, id) => {
      const other = lab.right.editor.scene
        .ordered()
        .find(({ kind, id: it }) => kind === 'ellipse' && it !== id);
      await Promise.all([
        glide(lab, lab.left, id, { x: -260, y: -60 }, { x: -230, y: -220 }),
        other ? glide(lab, lab.right, other.id, { x: 110, y: -60 }, { x: 60, y: 110 }) : null,
      ]);
    },
  },
];

function pause(lab: Lab, duration: number): Promise<void> {
  return new Promise((resolve) => {
    // Never resolved after the lab is closed, which quietly ends whatever was waiting.
    setTimeout(() => !lab.isDisposed && resolve(), duration);
  });
}

async function typeAt(
  lab: Lab,
  copy: Copy,
  id: string,
  start: number,
  text: string,
): Promise<void> {
  copy.editor.select([id]);
  copy.editor.undoManager.beginGroup();
  for (const [i, char] of [...text].entries()) {
    copy.doc.insertText(id, 'text', start + i, char);
    await pause(lab, 95);
  }
  copy.editor.undoManager.endGroup();
}

async function glide(
  lab: Lab,
  copy: Copy,
  id: string,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  const duration = 1100;
  const start = performance.now();
  copy.editor.select([id]);
  copy.editor.undoManager.beginGroup();
  // Paced by the clock and not by a number of steps, so a slow computer takes no longer over it.
  for (let t = 0; t < 1; ) {
    await pause(lab, 24);
    t = Math.min((performance.now() - start) / duration, 1);
    const eased = t * t * (3 - 2 * t);
    const at = { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased };
    copy.doc.set(id, 'at', [Math.round(at.x), Math.round(at.y)]);
    copy.presence.setCursor({ x: at.x + 120, y: at.y + 130 });
  }
  copy.editor.undoManager.endGroup();
}

/** Which copy made a write, and its counter. */
export function describeStamp({ clock, replica }: Stamp): string {
  return `${replica === 1 ? 'A' : 'B'} ${clock}`;
}
