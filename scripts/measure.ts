/**
 * Times the engine and weighs what it sends, on boards of realistic shape.
 * Run it with `npm run measure`. The figures in docs/performance.md came from here.
 */
import { newId, Scene } from '../packages/board/src/index.ts';
import {
  Doc,
  decodeDelta,
  encodeDelta,
  keyBetween,
  VersionVector,
} from '../packages/crdt/src/index.ts';
import { Room } from '../packages/sync/src/index.ts';

const measure = (text: string, size: number) => text.length * size * 0.5;

function time(work: () => void, least = 200): number {
  work();
  const start = performance.now();
  let runs = 0;
  do {
    work();
    runs++;
  } while (performance.now() - start < least);
  return (performance.now() - start) / runs;
}

function fill(count: number): Doc {
  const doc = new Doc();
  let z: string | null = null;
  const side = Math.ceil(Math.sqrt(count));
  for (let i = 0; i < count; i++) {
    const id = newId();
    z = keyBetween(z, null);
    doc.transact(() => {
      doc.set(id, 'kind', i % 3 === 0 ? 'note' : 'rect');
      doc.set(id, 'z', z as string);
      doc.set(id, 'color', 'blue');
      doc.set(id, 'at', [(i % side) * 260, Math.floor(i / side) * 260]);
      doc.set(id, 'size', [200, 200]);
      doc.set(id, 'font', 24);
      doc.insertText(id, 'text', 0, `Card number ${i}, with a few words`);
    });
  }
  return doc;
}

const ms = (value: number) =>
  value < 0.1 ? `${(value * 1000).toFixed(1)} µs` : `${value.toFixed(2)} ms`;
const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
const nothing = new VersionVector();

console.log(
  '| Shapes | Size | Encode | Decode and merge | Build scene | Move one shape | Find 50 in view |',
);
console.log('| ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const count of [100, 1000, 10_000]) {
  const doc = fill(count);
  const bytes = encodeDelta(doc.deltaSince(nothing));
  const encode = time(() => encodeDelta(doc.deltaSince(nothing)));
  const load = time(() => new Doc().merge(decodeDelta(bytes)));
  const build = time(() => new Scene(doc, measure).dispose());
  const scene = new Scene(doc, measure);
  const id = scene.ordered()[Math.floor(count / 2)]?.id as string;
  let x = 0;
  const move = time(() => doc.set(id, 'at', [x++ % 5000, 0]));
  const find = time(() => scene.within({ x: 0, y: 0, w: 1800, h: 1200 }));
  console.log(
    `| ${count.toLocaleString('en')} | ${kb(bytes.length)} | ${ms(encode)} | ${ms(load)} | ${ms(build)} | ${ms(move)} | ${ms(find)} |`,
  );
}

console.log('\n| What happened | Sent |');
console.log('| --- | ---: |');
for (const [name, work] of [
  [
    'A shape was dragged for 5 seconds, 600 positions',
    (doc: Doc, step: number) => doc.set('s', 'at', [step, step * 2]),
  ],
  [
    '600 characters were typed, 120 a second',
    (doc: Doc, step: number) => doc.insertText('s', 'text', step, 'a'),
  ],
] as const) {
  // Flushed 30 times a second, as the app does.
  const flushes: (() => void)[] = [];
  const [a, b] = [new Room(new Doc(), { schedule: (f) => flushes.push(f) }), new Room(new Doc())];
  let sent = 0;
  // Neither side can deliver until both exist, so whatever they say first waits its turn.
  const waiting: (() => void)[] = [];
  const toB = a.connect((bytes) => {
    sent += bytes.length;
    waiting.push(() => toA.receive(bytes));
  });
  const toA = b.connect((bytes) => waiting.push(() => toB.receive(bytes)));
  const deliver = () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) next();
  };
  deliver();
  sent = 0;
  for (let step = 0; step < 600; step++) {
    work(a.doc, step);
    if (step % 4 !== 3) continue;
    for (const flush of flushes.splice(0)) flush();
    deliver();
  }
  const offline = encodeDelta(a.doc.deltaSince(nothing)).length;
  console.log(`| ${name}, live | ${kb(sent)} |`);
  console.log(`| The same, done offline and sent afterwards | ${offline} B |`);
}

const text = new Doc();
const typed = time(() => {
  const doc = new Doc();
  doc.insertText('n', 't', 0, 'x'.repeat(5000));
});
text.insertText('n', 't', 0, 'x'.repeat(5000));
const middle = time(() => {
  text.insertText('n', 't', 2500, 'y');
  text.text('n', 't')?.toString();
});
console.log(
  `\nPasting 5,000 characters: ${ms(typed)}. Typing one into the middle of them: ${ms(middle)}.`,
);
