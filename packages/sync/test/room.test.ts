import { Doc } from '@driftless/crdt';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type ByteConnection,
  type Conditions,
  PART_SIZE,
  Room,
  SimulatedWire,
} from '../src/index.ts';

/** Time that only moves when told to, so every run of a test is the same run. */
class FakeTime {
  now = 0;
  #queue: { at: number; order: number; work: () => void }[] = [];
  #order = 0;

  readonly set = (work: () => void, delay: number) => {
    this.#queue.push({ at: this.now + delay, order: this.#order++, work });
  };

  advance(duration: number): void {
    const end = this.now + duration;
    for (;;) {
      this.#queue.sort((a, b) => a.at - b.at || a.order - b.order);
      if (this.#queue.length === 0 || (this.#queue[0]?.at ?? 0) > end) break;
      const next = this.#queue.shift();
      this.now = next?.at ?? this.now;
      next?.work();
    }
    this.now = end;
  }
}

function setup(names: number, seed = 1) {
  const time = new FakeTime();
  let state = seed;
  const random = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  const rooms = Array.from({ length: names }, (_, i) => {
    return new Room(new Doc(i + 1), { schedule: (f) => time.set(f, 5), now: () => time.now });
  });
  const bytes = { sent: 0 };
  const join = (left: Room, right: Room, conditions: Partial<Conditions> = {}) => {
    let onLeft: ByteConnection | null = null;
    let onRight: ByteConnection | null = null;
    const wire = new SimulatedWire({
      conditions,
      clock: { set: time.set, random },
      deliver: { left: (b) => onLeft?.receive(b), right: (b) => onRight?.receive(b) },
      onSend: (_, message) => {
        bytes.sent += message.length;
      },
    });
    onLeft = left.connect((b) => wire.send('right', b));
    onRight = right.connect((b) => wire.send('left', b));
    return { wire, left: onLeft, right: onRight };
  };
  return { time, rooms: rooms as [Room, Room, Room, Room], join, bytes };
}

describe('rooms', () => {
  it('brings a newcomer up to date and then streams changes both ways', () => {
    const { time, rooms, join } = setup(2);
    const [a, b] = rooms;
    a.doc.set('n', 'v', 'before');
    const { left, right } = join(a, b, { latency: 20 });
    time.advance(200);
    expect(b.doc.get('n', 'v')).toBe('before');
    b.doc.set('n', 'v', 'after');
    time.advance(100);
    expect(a.doc.get('n', 'v')).toBe('after');
    expect(left.inSync && right.inSync).toBe(true);
  });

  it('sends what is missing once, however slow the wire', () => {
    const { time, rooms, join, bytes } = setup(2);
    const [a, b] = rooms;
    a.doc.insertText('n', 't', 0, 'x'.repeat(10_000));
    join(a, b, { latency: 200 });
    time.advance(2000);
    expect(b.doc.text('n', 't')?.toString()).toHaveLength(10_000);
    expect(bytes.sent).toBeLessThan(11_000);
  });

  it('merges work done on both sides of a cut wire', () => {
    const { time, rooms, join } = setup(2);
    const [a, b] = rooms;
    const { wire } = join(a, b);
    time.advance(50);
    wire.conditions.online = false;
    a.doc.insertText('n', 't', 0, 'left ');
    b.doc.insertText('n', 't', 0, 'right ');
    time.advance(1000);
    expect(a.doc.text('n', 't')?.toString()).toBe('left ');
    wire.conditions.online = true;
    a.heartbeat();
    b.heartbeat();
    time.advance(50);
    expect(a.doc.text('n', 't')?.toString()).toBe(b.doc.text('n', 't')?.toString());
    expect(a.doc.text('n', 't')?.toString()).toHaveLength(11);
  });

  it('passes changes through a middle copy, with no echo', () => {
    const { time, rooms, join, bytes } = setup(3);
    const [a, relay, c] = rooms;
    join(a, relay);
    join(relay, c);
    time.advance(50);
    bytes.sent = 0;
    a.doc.set('n', 'v', 1);
    time.advance(100);
    expect(c.doc.get('n', 'v')).toBe(1);
    const once = bytes.sent;
    time.advance(1000);
    expect(bytes.sent).toBe(once);
  });

  it('folds a fast drag into a few small messages', () => {
    const { time, rooms, join, bytes } = setup(2);
    const [a, b] = rooms;
    join(a, b);
    time.advance(50);
    bytes.sent = 0;
    for (let i = 0; i < 100; i++) {
      a.doc.set('n', 'at', [i, i]);
      time.advance(1);
    }
    time.advance(50);
    expect(b.doc.get('n', 'at')).toEqual([99, 99]);
    expect(bytes.sent).toBeLessThan(1000);
  });

  it('agrees in the end on any network that is not cut forever', async () => {
    const edit = fc.record({
      by: fc.nat(3),
      wait: fc.nat(60),
      id: fc.constantFrom('a', 'b'),
      at: fc.nat(8),
      cut: fc.option(fc.nat(3), { freq: 6 }),
    });
    await fc.assert(
      fc.property(
        fc.array(edit, { minLength: 5, maxLength: 60, size: 'max' }),
        fc.integer({ min: 1, max: 1e6 }),
        (edits, seed) => {
          const { time, rooms, join } = setup(4, seed);
          const bad = { latency: 30, jitter: 200, loss: 0.3 };
          // A ring, so that every write can reach everyone by two routes.
          const wires = rooms.map((room, i) => {
            return join(room, rooms[(i + 1) % 4] as Room, bad).wire;
          });
          for (const { by, wait, id, at, cut } of edits) {
            const doc = (rooms[by] as Room).doc;
            if (at % 3 === 0) doc.removeText(id, 't', at, 2);
            else doc.insertText(id, 't', at, String(at));
            doc.set(id, 'v', at);
            if (cut !== null) {
              const { conditions } = wires[cut] as SimulatedWire;
              conditions.online = !conditions.online;
            }
            time.advance(wait);
          }
          for (const { conditions } of wires) Object.assign(conditions, { online: true, loss: 0 });
          for (let i = 0; i < 6; i++) {
            for (const room of rooms) room.heartbeat();
            time.advance(1000);
          }
          const read = (room: Room) =>
            ['a', 'b'].map((id) => [room.doc.get(id, 'v'), room.doc.text(id, 't')?.toString()]);
          for (const room of rooms) {
            expect(read(room)).toEqual(read(rooms[0]));
            expect(room.doc.vector.equals(rooms[0].doc.vector)).toBe(true);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('presence', () => {
  it('reaches everyone through a relay and ends when a connection drops', () => {
    const { time, rooms, join } = setup(3);
    const [a, relay, c] = rooms;
    const { right } = join(a, relay);
    join(relay, c);
    a.setPresence({ name: 'Ada' });
    time.advance(50);
    expect(c.presence.others.get(1)).toEqual({ name: 'Ada' });
    relay.disconnect(right);
    time.advance(50);
    expect(c.presence.others.size).toBe(0);
  });

  it('welcomes back somebody whose goodbye was premature', () => {
    const { time, rooms, join } = setup(2);
    const [a, b] = rooms;
    const { right } = join(a, b);
    a.setPresence('here');
    time.advance(50);
    b.disconnect(right);
    expect(b.presence.others.size).toBe(0);
    join(a, b);
    time.advance(50);
    expect(b.presence.others.get(1)).toBe('here');
  });

  it('gives up on somebody who has gone silent', () => {
    const { time, rooms, join } = setup(2);
    const [a, b] = rooms;
    const { wire } = join(a, b);
    a.setPresence('here');
    time.advance(50);
    wire.conditions.online = false;
    time.advance(76_000);
    b.heartbeat();
    expect(b.presence.others.size).toBe(0);
  });
});

describe('long messages', () => {
  const picture = (seed: number) =>
    Uint8Array.from({ length: 1_000_000 }, (_, i) => (i * seed + (i >> 8)) % 251);

  it('travel in parts, so that nothing else waits long for its turn', () => {
    const [toA, toB]: [Uint8Array[], Uint8Array[]] = [[], []];
    const [a, b] = [new Room(new Doc(1)), new Room(new Doc(2))];
    const onA = a.connect((bytes) => toB.push(bytes));
    const onB = b.connect((bytes) => toA.push(bytes));
    a.doc.set('p', 'data', picture(7));
    for (const bytes of toA) onA.receive(bytes);
    for (const bytes of toB) onB.receive(bytes);
    expect(b.doc.get('p', 'data')).toEqual(picture(7));
    expect(Math.max(...toB.map(({ length }) => length))).toBeLessThan(PART_SIZE + 20);
  });

  it('are sent again after a part is lost', () => {
    const { time, rooms, join } = setup(2, 5);
    const [a, b] = rooms;
    const { wire } = join(a, b, { latency: 20, loss: 0.4 });
    a.doc.set('p', 'data', picture(7));
    time.advance(500);
    wire.conditions.loss = 0;
    for (let i = 0; i < 4; i++) {
      a.heartbeat();
      b.heartbeat();
      time.advance(500);
    }
    expect(b.doc.get('p', 'data')).toEqual(picture(7));
  });

  it('are not asked for again while they are still arriving', () => {
    const sent: Uint8Array[] = [];
    const a = new Room(new Doc(1));
    const b = new Room(new Doc(2));
    const fromB: Uint8Array[] = [];
    const onA = a.connect((bytes) => sent.push(bytes.slice()));
    const onB = b.connect((bytes) => fromB.push(bytes.slice()));
    a.doc.set('p', 'data', picture(7));
    for (const bytes of fromB.splice(0)) onA.receive(bytes);
    const [first, ...rest] = sent.splice(0).filter(({ length }) => length > 1000);
    onB.receive(first as Uint8Array);
    fromB.length = 0;
    b.heartbeat();
    expect(fromB).toHaveLength(0);
    // Nothing more came, so something is wrong and it is time to ask.
    b.heartbeat();
    expect(fromB).toHaveLength(1);
    expect(rest.length).toBeGreaterThan(2);
  });
});
