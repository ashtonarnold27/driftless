import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  Doc,
  decodeDelta,
  encodeDelta,
  type Stamp,
  type TextSequence,
  VersionVector,
} from '../src/index.ts';
import { fingerprint, syncAll } from './helpers.ts';
import { LetterTree } from './letter-tree.ts';

const edit = fc.record({
  who: fc.nat(2),
  at: fc.nat({ max: 1000 }),
  // Emoji take two units of a string and are one character.
  text: fc.oneof(
    fc.constant(''),
    fc.string({ maxLength: 6 }),
    fc.constantFrom('🌲', 'a🏕b', '🛶🛶'),
  ),
  remove: fc.nat(8),
  sync: fc.nat(5),
});

const read = (doc: Doc) => doc.text('n', 't') as TextSequence;

function play(edits: (typeof edit extends fc.Arbitrary<infer T> ? T : never)[]): Doc[] {
  const docs = [new Doc(1), new Doc(2), new Doc(3)];
  for (const doc of docs) doc.insertText('n', 't', 0, 'start');
  for (const { who, at, text, remove, sync } of edits) {
    const doc = docs[who] as Doc;
    const offset = at % (read(doc).length + 1);
    doc.insertText('n', 't', offset, text);
    if (remove > 3) doc.removeText('n', 't', Math.max(offset - 3, 0), remove - 3);
    const other = docs[sync];
    if (other) other.merge(decodeDelta(encodeDelta(doc.deltaSince(other.vector))));
  }
  return docs;
}

describe('text kept as runs', () => {
  it('reads the same as a tree of single characters', async () => {
    await fc.assert(
      fc.property(fc.array(edit, { maxLength: 80, size: 'max' }), (edits) => {
        for (const doc of play(edits)) {
          const text = read(doc);
          const letters = LetterTree.copy(text).letters();
          const whole = letters.map(({ char }) => char).join('');
          expect(text.toString()).toBe(whole);
          expect(text.length).toBe(whole.length);
          expect(text.letters(0, whole.length)).toEqual(letters);
        }
      }),
      { numRuns: 800 },
    );
  });

  it('finds every place in the text', async () => {
    await fc.assert(
      fc.property(fc.array(edit, { maxLength: 60, size: 'max' }), fc.nat(9), (edits, span) => {
        const text = read(play(edits)[0] as Doc);
        const letters = LetterTree.copy(text).letters();
        let start = 0;
        const starts = letters.map(({ char }) => {
          start += char.length;
          return start - char.length;
        });
        for (let offset = 0; offset <= text.length; offset++) {
          const before = letters.filter(
            ({ char }, i) => (starts[i] as number) + char.length <= offset,
          );
          const last = before.at(-1);
          expect(text.anchorAt(offset)).toEqual(last?.stamp ?? null);
          expect(text.offsetOf(last?.stamp ?? null)).toBe(
            before.map(({ char }) => char).join('').length,
          );
          expect(text.letters(offset, span)).toEqual(
            letters.filter((_, i) => {
              const at = starts[i] as number;
              return at >= offset && at < offset + span;
            }),
          );
        }
        for (const { stamp, char } of letters) expect(text.char(stamp)).toBe(char);
      }),
      { numRuns: 200 },
    );
  });

  it('agrees with itself however it was cut up on the way', async () => {
    await fc.assert(
      fc.property(fc.array(edit, { maxLength: 80, size: 'max' }), (edits) => {
        const docs = play(edits);
        syncAll(docs);
        const [first, ...rest] = docs.map(fingerprint);
        for (const other of rest) expect(other).toEqual(first);
        const fresh = new Doc(9);
        fresh.merge((docs[0] as Doc).deltaSince(new VersionVector()));
        expect(fingerprint(fresh)).toEqual(first);
      }),
      { numRuns: 500 },
    );
  });

  it('keeps ordinary writing in one piece, and pastes and corrections in few', () => {
    const doc = new Doc(1);
    for (const [i, char] of [...'Typed one letter at a time.'].entries()) {
      doc.insertText('n', 't', i, char);
    }
    expect(read(doc).runCount).toBe(1);
    doc.removeText('n', 't', 6, 4);
    doc.insertText('n', 't', 6, 'two ');
    expect(read(doc).toString()).toBe('Typed two letter at a time.');
    expect(read(doc).runCount).toBe(4);
  });

  it('reads what an older version of the app wrote', () => {
    // Format 1, made by the first release: "hello world" with a tree put in, and some of it deleted.
    const old = [
      1, 0, 1, 7, 2, 4, 107, 105, 110, 100, 1, 116, 1, 0, 17, 1, 1, 110, 1, 0, 0, 17, 9, 4, 110,
      111, 116, 101, 1, 1, 5, 0, 0, 1, 2, 104, 101, 6, 0, 3, 0, 2, 3, 2, 0, 6, 0, 5, 1, 32, 7, 0,
      12, 0, 6, 1, 2, 0, 7, 0, 6, 5, 119, 111, 114, 108, 100, 4, 0, 3, 0, 13, 0, 4, 0, 14, 0, 5, 0,
      15, 0, 12, 0, 16,
    ];
    const doc = new Doc(1);
    doc.merge(decodeDelta(Uint8Array.from(old)));
    expect(read(doc).toString()).toBe('he world');
    expect(doc.get('n', 'kind')).toBe('note');
    doc.insertText('n', 't', 2, 'llo');
    const copy = new Doc(2);
    copy.merge(decodeDelta(encodeDelta(doc.deltaSince(copy.vector))));
    expect(read(copy).toString()).toBe('hello world');
  });

  it('holds up when a text is in thousands of pieces', () => {
    const docs = [new Doc(1), new Doc(2)] as const;
    let state = 7;
    const random = (below: number) => {
      state = (state * 48271) % 2147483647;
      return state % below;
    };
    for (let i = 0; i < 6000; i++) {
      const doc = docs[random(2)] as Doc;
      const length = doc.text('n', 't')?.length ?? 0;
      if (random(4) === 0) doc.removeText('n', 't', random(length + 1), 2);
      else doc.insertText('n', 't', random(length + 1), 'ab');
      if (random(9) === 0) syncAll(docs);
    }
    syncAll(docs);
    const text = read(docs[0]);
    expect(text.runCount).toBeGreaterThan(4000);
    expect(text.toString()).toBe(read(docs[1]).toString());
    const letters = LetterTree.copy(text).letters();
    expect(text.letters(0, text.length)).toEqual(letters);
    for (let i = 0; i < letters.length; i += 97) {
      expect(text.offsetOf((letters[i] as { stamp: Stamp }).stamp)).toBe(i + 1);
      expect(text.anchorAt(i + 1)).toEqual(letters[i]?.stamp);
    }
  });
});
