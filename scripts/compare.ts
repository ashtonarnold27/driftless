/**
 * The same work done by this project's engine and by Yjs, the library most products would pick.
 * Run it with `npm run compare`. docs/performance.md discusses the result.
 */
import * as Y from 'yjs';
import { Doc, decodeDelta, encodeDelta, VersionVector } from '../packages/crdt/src/index.ts';

const FIELDS = (i: number) => ({
  kind: i % 3 === 0 ? 'note' : 'rect',
  z: `V${String(i).padStart(6, '0')}`,
  color: 'blue',
  at: [(i % 100) * 260, Math.floor(i / 100) * 260],
  size: [200, 200],
});
const LABEL = 'Bring the tent and dry socks';

/** The middle of five runs, after one to warm up. */
function time(work: () => void): number {
  work();
  const runs = Array.from({ length: 5 }, () => {
    const start = performance.now();
    work();
    return performance.now() - start;
  });
  return runs.sort((a, b) => a - b)[2] as number;
}

const everything = (doc: Doc) => encodeDelta(doc.deltaSince(new VersionVector()));

function ourBoard(count: number): Doc {
  const doc = new Doc();
  for (let i = 0; i < count; i++) {
    doc.transact(() => {
      for (const [key, value] of Object.entries(FIELDS(i))) doc.set(`shape${i}`, key, value);
      doc.insertText(`shape${i}`, 'text', 0, LABEL);
    });
  }
  return doc;
}

function theirBoard(count: number): Y.Doc {
  const doc = new Y.Doc();
  const shapes = doc.getMap<Y.Map<unknown>>('shapes');
  for (let i = 0; i < count; i++) {
    doc.transact(() => {
      const shape = new Y.Map<unknown>(Object.entries(FIELDS(i)));
      shape.set('text', new Y.Text(LABEL));
      shapes.set(`shape${i}`, shape);
    });
  }
  return doc;
}

const rows: [string, string, string][] = [];
const ms = (value: number) => `${value.toFixed(1)} ms`;
const kb = (bytes: { length: number }) => `${(bytes.length / 1000).toFixed(1)} KB`;

const ours = ourBoard(5000);
const theirs = theirBoard(5000);
const [ourBytes, theirBytes] = [everything(ours), Y.encodeStateAsUpdate(theirs)];
rows.push(['5,000 labelled shapes: size', kb(ourBytes), kb(theirBytes)]);
rows.push([
  '5,000 labelled shapes: open',
  ms(time(() => new Doc().merge(decodeDelta(ourBytes)))),
  ms(time(() => Y.applyUpdate(new Y.Doc(), theirBytes))),
]);

// One shape dragged through 10,000 positions, and what is left behind once it stops.
for (let i = 0; i < 10_000; i++) {
  ours.set('shape7', 'at', [i, i * 2]);
  theirs
    .getMap<Y.Map<unknown>>('shapes')
    .get('shape7')
    ?.set('at', [i, i * 2]);
}
rows.push([
  'Growth after 10,000 moves',
  `${everything(ours).length - ourBytes.length} B`,
  `${Y.encodeStateAsUpdate(theirs).length - theirBytes.length} B`,
]);

/** Typing with a caret that jumps somewhere else every twenty characters. */
function type(length: number, insert: (at: number, char: string) => void): void {
  let [caret, state] = [0, 1];
  for (let i = 0; i < length; i++) {
    if (i % 20 === 0) {
      state = (state * 48271) % 2147483647;
      caret = state % (i + 1);
    }
    insert(caret++, 'abcdefghij '[i % 11] as string);
  }
}
for (const length of [500, 5000, 100_000]) {
  const typeOurs = () => {
    const doc = new Doc();
    type(length, (at, char) => doc.insertText('n', 'text', at, char));
    return doc;
  };
  const typeTheirs = () => {
    const doc = new Y.Doc();
    type(length, (at, char) => doc.getText('text').insert(at, char));
    return doc;
  };
  const name = `${length.toLocaleString('en')} characters typed in places`;
  rows.push([`${name}: time`, ms(time(typeOurs)), ms(time(typeTheirs))]);
  rows.push([`${name}: size`, kb(everything(typeOurs())), kb(Y.encodeStateAsUpdate(typeTheirs()))]);
}

console.log('| | Driftless | Yjs |\n| --- | ---: | ---: |');
for (const row of rows) console.log(`| ${row.join(' | ')} |`);
