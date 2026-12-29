import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { Doc, decodeDelta, encodeDelta, VersionVector } from '../src/index.ts';

const edit = fc.record({
  who: fc.nat(1),
  at: fc.nat(60),
  text: fc.string({ maxLength: 4 }),
  remove: fc.nat(3),
  sync: fc.boolean(),
});

it('keeps the same order as a copy that reads the whole tree afresh', async () => {
  await fc.assert(
    fc.property(fc.array(edit, { maxLength: 60 }), (edits) => {
      const docs = [new Doc(1), new Doc(2)] as const;
      for (const { who, at, text, remove, sync } of edits) {
        const [mine, other] = who === 0 ? docs : ([docs[1], docs[0]] as const);
        const length = mine.text('n', 't')?.toString().length ?? 0;
        mine.insertText('n', 't', Math.min(at, length), text);
        mine.removeText('n', 't', at, remove);
        // Reading the text is what fills the cache that this test is about.
        mine.text('n', 't')?.toString();
        if (sync) other.merge(mine.deltaSince(other.vector));
      }
      for (const doc of docs) {
        const fresh = new Doc(3);
        fresh.merge(decodeDelta(encodeDelta(doc.deltaSince(new VersionVector()))));
        expect(fresh.text('n', 't')?.toString() ?? '').toBe(doc.text('n', 't')?.toString() ?? '');
      }
    }),
    { numRuns: 500 },
  );
});
