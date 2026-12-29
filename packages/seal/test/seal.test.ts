import { Doc, VersionVector } from '@driftless/crdt';
import { encodeFrame, type Frame, Room } from '@driftless/sync';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fingerprint } from '../../crdt/test/helpers.ts';
import { deriveKeys, open, openDelta, SealedConnection, seal, sealDelta } from '../src/index.ts';

const { key } = deriveKeys('a board');
const bytes = (text: string) => new TextEncoder().encode(text);

describe('keys', () => {
  it('are the same for everybody with the link, and different for every board', () => {
    expect(deriveKeys('a board')).toEqual(deriveKeys('a board'));
    const other = deriveKeys('another board');
    expect(other.address).not.toBe(deriveKeys('a board').address);
    expect(other.key).not.toEqual(key);
    expect(other.address).toMatch(/^[\w-]{22}$/);
  });

  it('never change between versions, or shared boards would be lost', () => {
    const { address, key: secret } = deriveKeys('AAAAAAAAAAAAAAAAAAAAAA');
    expect([address, Buffer.from(secret).toString('hex')]).toMatchInlineSnapshot(`
      [
        "03S8E6oV0X9nsY3-9x2BEA",
        "208c6dee9dc202a14486a560bf9a77c00c3958c779c7b5d2cced7e0fb0d07dde",
      ]
    `);
  });
});

describe('boxes', () => {
  it('open with the right key next to the right label, and not otherwise', () => {
    const box = seal(key, bytes('label'), bytes('hello'));
    expect(open(key, bytes('label'), box)).toEqual(bytes('hello'));
    expect(open(key, bytes('other'), box)).toBeNull();
    expect(open(deriveKeys('b').key, bytes('label'), box)).toBeNull();
    for (const i of [0, 30, box.length - 1]) {
      const changed = box.slice();
      changed[i] = (changed[i] as number) ^ 1;
      expect(open(key, bytes('label'), changed)).toBeNull();
    }
    expect(open(key, bytes('label'), new Uint8Array(10))).toBeNull();
  });

  it('never look the same twice', () => {
    const [a, b] = [seal(key, bytes(''), bytes('x')), seal(key, bytes(''), bytes('x'))];
    expect(a).not.toEqual(b);
  });
});

describe('sealed deltas', () => {
  const doc = new Doc(7);
  doc.set('n', 'v', 1);
  const first = doc.vector;
  doc.set('n', 'v', 2);
  doc.insertText('n', 't', 0, 'words');

  it('come out as they went in', () => {
    const delta = doc.deltaSince(first);
    expect(openDelta(key, sealDelta(key, delta))).toEqual(delta);
  });

  it('do not open if the relay lies about what they cover', () => {
    const sealed = sealDelta(key, doc.deltaSince(first));
    expect(openDelta(key, { ...sealed, base: new VersionVector() })).toBeNull();
    expect(openDelta(key, { ...sealed, to: new VersionVector([[7, 99]]) })).toBeNull();
  });

  it('do not mind in which order the copies are listed', () => {
    const wide = {
      ...doc.deltaSince(first),
      base: new VersionVector([
        [9, 1],
        [7, 1],
        [8, 1],
      ]),
    };
    const sealed = sealDelta(key, {
      ...wide,
      to: new VersionVector([
        [8, 3],
        [7, 7],
        [9, 2],
      ]),
    });
    const base = new VersionVector([
      [7, 1],
      [8, 1],
      [9, 1],
    ]);
    const to = new VersionVector([
      [7, 7],
      [8, 3],
      [9, 2],
    ]);
    expect(openDelta(key, { ...sealed, base, to })).not.toBeNull();
  });
});

describe('a sealed connection', () => {
  function meet(replica: number) {
    const sent: Uint8Array[] = [];
    const room = new Room(new Doc(replica));
    const link = room.add(new SealedConnection(room, key, (each) => sent.push(each)));
    return { room, link, sent };
  }
  const signal = (member: number, replica: number, state: unknown, clock = 1): Uint8Array => {
    const other = meet(replica);
    for (let i = 1; i < clock; i++) other.room.setPresence(i);
    other.sent.length = 0;
    other.room.setPresence(state);
    const box = (other.sent[0] as Uint8Array).slice(2);
    return encodeFrame({ type: 'signal', member, box });
  };

  it('sees people come and go through the relay', () => {
    const { room, link } = meet(1);
    link.receive(signal(5, 2, 'Ada'));
    link.receive(signal(6, 3, 'Bo'));
    expect([...room.presence.others.values()]).toEqual(['Ada', 'Bo']);
    link.receive(encodeFrame({ type: 'left', member: 5 }));
    expect([...room.presence.others.values()]).toEqual(['Bo']);
  });

  it('does not vouch for people it knows only through the relay', () => {
    const { room, link, sent } = meet(1);
    room.setPresence('Me');
    link.receive(signal(5, 2, 'Ada'));
    sent.length = 0;
    link.receive(encodeFrame({ type: 'joined' }));
    expect(sent).toHaveLength(1);
  });

  it('knows that closing one of two tabs is not leaving', () => {
    const { room, link } = meet(1);
    link.receive(signal(5, 2, 'Ada'));
    link.receive(signal(6, 2, 'Ada', 2));
    link.receive(encodeFrame({ type: 'left', member: 6 }));
    expect(room.presence.others.size).toBe(1);
    link.receive(encodeFrame({ type: 'left', member: 5 }));
    expect(room.presence.others.size).toBe(0);
  });

  it('ignores what a stranger put on the relay, and does not keep asking', () => {
    const { room, link, sent } = meet(1);
    const theirs = new Doc(2);
    theirs.set('n', 'v', 'forged');
    const forged: Frame = {
      type: 'write',
      ...sealDelta(deriveKeys('guess').key, theirs.deltaSince(new VersionVector())),
    };
    link.receive(encodeFrame({ type: 'have', vector: theirs.vector }));
    link.receive(encodeFrame(forged));
    expect(room.doc.get('n', 'v')).toBeUndefined();
    expect(link.unreadable).toBe(1);
    // A good write on top of the forged one can never fit.
    const before = theirs.vector;
    theirs.set('n', 'v', 'good');
    const good = encodeFrame({ type: 'write', ...sealDelta(key, theirs.deltaSince(before)) });
    sent.length = 0;
    for (let i = 0; i < 5; i++) link.receive(good);
    expect(sent).toHaveLength(1);
  });
});

describe('a hostile relay', () => {
  /** Two people write, now and then in step with each other. Everything they sealed is on record. */
  function overhear(): { truth: Doc; heard: Frame[] } {
    const [a, b] = [new Doc(1), new Doc(2)];
    const heard: Frame[] = [];
    const say = (from: Doc, since: VersionVector) =>
      heard.push({ type: 'write', ...sealDelta(key, from.deltaSince(since)) });
    for (let round = 0; round < 6; round++) {
      for (const doc of [a, b]) {
        const before = doc.vector;
        doc.set('n', `f${round % 3}`, `${doc.replica} in ${round}`);
        doc.insertText('n', 't', 0, `${round}`);
        if (round % 2) doc.removeText('n', 't', 1, 1);
        say(doc, before);
      }
      if (round % 2) {
        a.merge(b.deltaSince(a.vector));
        b.merge(a.deltaSince(b.vector));
        say(a, new VersionVector());
      }
    }
    heard.push({ type: 'have', vector: new VersionVector([[1, 9999]]) });
    heard.push({ type: 'left', member: 1 }, { type: 'joined' }, { type: 'summarize' });
    const elsewhere = new Doc(1);
    elsewhere.set('n', 'f0', 'from another board');
    const other = sealDelta(deriveKeys('b').key, elsewhere.deltaSince(new VersionVector()));
    heard.push({ type: 'write', ...other });
    return { truth: a, heard };
  }

  it('can hold things back, but not change what anybody believes', async () => {
    const { truth, heard } = overhear();
    const plain = heard.map(encodeFrame);
    const trick = fc.record({
      frame: fc.nat(plain.length - 1),
      // Mostly left alone, and otherwise with one byte changed or the head of another write.
      damage: fc.option(fc.tuple(fc.nat(200), fc.integer({ min: 1, max: 255 })), { freq: 3 }),
      swap: fc.option(fc.nat(plain.length - 1), { freq: 5 }),
    });
    let believed = 0;
    await fc.assert(
      fc.property(fc.array(trick, { maxLength: 40 }), (tricks) => {
        const room = new Room(new Doc(9));
        const link = room.add(new SealedConnection(room, key, () => {}));
        for (const { frame, damage, swap } of tricks) {
          let sent = (plain[frame] as Uint8Array).slice();
          const [mine, theirs] = [heard[frame], heard[swap ?? 0]];
          if (swap !== null && mine?.type === 'write' && theirs?.type === 'write') {
            sent = encodeFrame({ ...mine, base: theirs.base, to: theirs.to });
          }
          if (damage && damage[0] < sent.length) {
            sent[damage[0]] = (sent[damage[0]] as number) ^ damage[1];
          }
          try {
            link.receive(sent);
          } catch {
            // Not a frame at all.
          }
        }
        // It holds nothing that nobody wrote, and says so little that one honest answer completes it.
        expect(truth.vector.dominates(room.doc.vector)).toBe(true);
        if (room.doc.vector.size > 0) believed++;
        const honest = truth.deltaSince(room.doc.vector);
        if (!room.doc.vector.equals(truth.vector)) expect(room.doc.merge(honest)).toBe('applied');
        expect(fingerprint(room.doc)).toEqual(fingerprint(truth));
      }),
      { numRuns: Number(process.env.RUNS ?? 400) },
    );
    expect(believed).toBeGreaterThan(50);
  });
});
