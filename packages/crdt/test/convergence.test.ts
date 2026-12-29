import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Doc, decodeDelta, encodeDelta } from '../src/index.ts';
import { fingerprint, send, syncAll } from './helpers.ts';

/**
 * The promise the whole app rests on: whatever people do, in whatever order it arrives, everyone who
 * has seen the same writes holds the same document. fast-check looks for a history that breaks it
 * and shrinks any it finds to the shortest one.
 */

const REPLICAS = 4;
const replica = fc.nat(REPLICAS - 1);
const id = fc.constantFrom('a', 'b');
const key = fc.constantFrom('x', 'y');

const step = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant('set' as const),
      by: replica,
      id,
      key,
      value: fc.oneof(fc.nat(9), fc.constant(undefined)),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('type' as const),
      by: replica,
      id,
      at: fc.nat(6),
      text: fc.string({ unit: 'binary', minLength: 1, maxLength: 5 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant('erase' as const),
      by: replica,
      id,
      at: fc.nat(6),
      length: fc.integer({ min: 1, max: 6 }),
    }),
  },
  // Messages wait in a mailbox and are delivered later in any order, so deltas cross in flight.
  {
    weight: 3,
    arbitrary: fc.record({ do: fc.constant('post' as const), by: replica, to: replica }),
  },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('deliver' as const), pick: fc.nat(20) }) },
);

function play(steps: readonly (typeof step extends fc.Arbitrary<infer S> ? S : never)[]): Doc[] {
  const docs = Array.from({ length: REPLICAS }, (_, index) => new Doc(index + 1));
  const mailbox: { to: Doc; bytes: Uint8Array }[] = [];
  for (const s of steps) {
    if (s.do === 'deliver') {
      const [message] = mailbox.splice(s.pick % Math.max(mailbox.length, 1), 1);
      message?.to.merge(decodeDelta(message.bytes));
      continue;
    }
    const doc = docs[s.by] as Doc;
    if (s.do === 'set') doc.set(s.id, s.key, s.value);
    else if (s.do === 'type') doc.insertText(s.id, 't', s.at, s.text);
    else if (s.do === 'erase') doc.removeText(s.id, 't', s.at, s.length);
    else if (s.to !== s.by) {
      const to = docs[s.to] as Doc;
      mailbox.push({ to, bytes: encodeDelta(doc.deltaSince(to.vector)) });
    }
  }
  return docs;
}

describe('convergence', async () => {
  it('holds for any history of edits and partial syncs', async () => {
    await fc.assert(
      fc.property(fc.array(step, { maxLength: 80, size: 'max' }), (steps) => {
        const docs = play(steps);
        syncAll(docs);
        const [first, ...rest] = docs.map(fingerprint);
        for (const other of rest) expect(other).toEqual(first);
      }),
      { numRuns: 1500 },
    );
  });

  it('does not depend on the order in which deltas arrive', async () => {
    await fc.assert(
      fc.property(
        fc.array(step, { maxLength: 60, size: 'max' }),
        fc.shuffledSubarray([0, 1, 2, 3], { minLength: 4 }),
        fc.shuffledSubarray([0, 1, 2, 3], { minLength: 4 }),
        (steps, orderA, orderB) => {
          const docs = play(steps);
          const [a, b] = [new Doc(101), new Doc(102)];
          for (const i of orderA) send(docs[i] as Doc, a);
          for (const i of orderB) send(docs[i] as Doc, b);
          expect(fingerprint(a)).toEqual(fingerprint(b));
          expect(a.vector.equals(b.vector)).toBe(true);
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('is unmoved by a delta that arrives twice', async () => {
    await fc.assert(
      fc.property(fc.array(step, { maxLength: 60, size: 'max' }), (steps) => {
        const [a] = play(steps) as [Doc];
        const copy = new Doc(100);
        const delta = a.deltaSince(copy.vector);
        copy.merge(delta);
        const before = fingerprint(copy);
        copy.merge(delta);
        expect(fingerprint(copy)).toEqual(before);
        expect(before).toEqual(fingerprint(a));
      }),
    );
  });
});
