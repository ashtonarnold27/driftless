import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Doc, decodeDelta, encodeDelta, type Value, VersionVector } from '../src/index.ts';
import { fingerprint, send } from './helpers.ts';

const { value } = fc.letrec<{ value: Value }>((tie) => ({
  value: fc.oneof(
    { maxDepth: 3 },
    fc.constant(null),
    fc.boolean(),
    fc.integer(),
    fc.double(),
    fc.integer({ min: -1e7, max: 1e7 }).map((n) => n / 100),
    fc.string({ unit: 'binary' }),
    fc.uint8Array({ maxLength: 40 }),
    fc.array(tie('value'), { maxLength: 4 }),
  ),
}));

function sample(): Doc {
  const doc = new Doc(0xabcdef123456);
  doc.set('shape', 'at', [10.5, -3]);
  doc.set('shape', 'points', new Uint8Array([1, 2, 3]));
  doc.insertText('shape', 'text', 0, 'Bluffs above the river');
  doc.removeText('shape', 'text', 3, 6);
  return doc;
}

describe('byte format', async () => {
  it('returns every value exactly', async () => {
    await fc.assert(
      fc.property(value, (v) => {
        const doc = new Doc(7);
        doc.set('e', 'k', v);
        const back = decodeDelta(encodeDelta(doc.deltaSince(new VersionVector())));
        const read = back.entities[0]?.registers[0]?.value;
        // Uint8Array comes back as Uint8Array, and -0, NaN and infinities survive.
        expect(read).toStrictEqual(v);
      }),
      { numRuns: 1000 },
    );
  });

  it('stores typing in about one byte a character', () => {
    const doc = new Doc();
    const text = 'The Driftless Area was never flattened by glaciers. '.repeat(20);
    doc.insertText('note', 'text', 0, text);
    const size = encodeDelta(doc.deltaSince(new VersionVector())).length;
    expect(size).toBeLessThan(text.length + 50);
  });

  it('rejects damage without corrupting the document or running away', async () => {
    const good = encodeDelta(sample().deltaSince(new VersionVector()));
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(good.length - 1), fc.nat(255)), { minLength: 1, maxLength: 4 }),
        fc.nat(good.length),
        (flips, length) => {
          const bytes = good.slice(0, length);
          for (const [at, byte] of flips) if (at < length) bytes[at] = byte;
          const doc = new Doc(5);
          try {
            doc.merge(decodeDelta(bytes));
          } catch (error) {
            expect(error).toBeInstanceOf(Error);
            expect(doc.entities.size).toBe(0);
          }
        },
      ),
      { numRuns: 5000 },
    );
  });

  it('stays whole when damage goes unnoticed', async () => {
    // Two people in one text, so that there are branches, deletions and more than one table entry.
    const [a, b] = [new Doc(11), new Doc(12)];
    a.insertText('e', 't', 0, 'one two three');
    send(a, b);
    a.insertText('e', 't', 3, ' and');
    b.insertText('e', 't', 3, ' or so');
    b.removeText('e', 't', 0, 5);
    b.set('e', 'color', 'red');
    const before = a.vector;
    const base = encodeDelta(a.deltaSince(new VersionVector()));
    send(b, a);
    a.removeText('e', 't', 2, 6);
    const good = encodeDelta(a.deltaSince(before));
    let accepted = 0;
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(good.length - 1), fc.nat(255)), { minLength: 1, maxLength: 3 }),
        (flips) => {
          const bytes = good.slice();
          for (const [at, byte] of flips) bytes[at] = byte;
          const doc = new Doc(5);
          doc.merge(decodeDelta(base));
          const untouched = fingerprint(doc);
          try {
            if (doc.merge(decodeDelta(bytes)) === 'applied') accepted++;
          } catch {
            expect(fingerprint(doc)).toEqual(untouched);
          }
          // Whatever it holds now, it can pass on, and somebody else then holds the same.
          const other = new Doc(6);
          send(doc, other);
          expect(fingerprint(other)).toEqual(fingerprint(doc));
          doc.insertText('e', 't', doc.text('e', 't')?.length ?? 0, '!');
          send(doc, other);
          expect(fingerprint(other)).toEqual(fingerprint(doc));
        },
      ),
      { numRuns: Number(process.env.RUNS ?? 3000) },
    );
    expect(accepted).toBeGreaterThan(100);
  });
});
