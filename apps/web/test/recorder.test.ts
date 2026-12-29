import { Doc, encodeDelta, VersionVector } from '@driftless/crdt';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { Database } from '../src/store/database.ts';
import { Recorder, toTimeline } from '../src/store/recorder.ts';

const open = () => Database.open(new IDBFactory());
const whole = (doc: Doc) => doc.deltaSince(new VersionVector());

describe('recorder', () => {
  it('can show a board as it was', async () => {
    const db = await open();
    const doc = new Doc();
    const recorder = new Recorder(db, 'b', doc);
    for (const value of ['one', 'two', 'three']) {
      doc.set('n', 'v', value);
      await recorder.record();
    }
    const timeline = await recorder.timeline();
    expect(timeline.steps.map((_, i) => timeline.docAt(i).get('n', 'v'))).toEqual([
      'one',
      'two',
      'three',
    ]);
    await recorder.close();
  });

  it('goes on where it stopped, and starts with a board that nobody recorded', async () => {
    const db = await open();
    const doc = new Doc();
    doc.set('old', 'v', 1);
    const first = new Recorder(db, 'b', doc);
    await first.close();
    expect(await db.steps('b')).toHaveLength(1);

    const again = new Doc();
    again.merge(whole(doc));
    const second = new Recorder(db, 'b', again);
    // Changed before the past has even been read.
    again.set('new', 'v', 2);
    const { steps } = await second.timeline();
    expect(steps.map(({ delta }) => delta.entities.map(({ id }) => id))).toEqual([
      ['old'],
      ['new'],
    ]);
    await second.close();
    expect(await db.steps('b')).toHaveLength(2);
  });

  it('gives a composed board a past', async () => {
    const db = await open();
    const doc = new Doc();
    const recorder = new Recorder(db, 'b', doc);
    recorder.compose(() => {
      for (let i = 0; i < 5; i++) doc.set(`n${i}`, 'v', i);
    });
    doc.set('n5', 'v', 5);
    const { steps } = await recorder.timeline();
    expect(steps).toHaveLength(6);
    expect((steps[1]?.at ?? 0) - (steps[0]?.at ?? 0)).toBeGreaterThan(1000);
    await recorder.close();
  });

  it('makes one past out of two tabs that both record', async () => {
    const db = await open();
    const [a, b] = [new Doc(1), new Doc(2)];
    const [first, second] = [new Recorder(db, 'b', a), new Recorder(db, 'b', b)];
    for (let i = 0; i < 20; i++) {
      (i % 2 ? a : b).set(`n${i % 5}`, 'v', i);
      a.merge(b.deltaSince(a.vector));
      b.merge(a.deltaSince(b.vector));
      if (i % 3 === 0) await Promise.all([first.record(), second.record()]);
    }
    const timeline = await first.timeline();
    await second.close();
    const last = timeline.docAt(timeline.steps.length - 1);
    expect(last.vector.equals(a.vector)).toBe(true);
    expect(encodeDelta(whole(last)).length).toBe(encodeDelta(whole(a)).length);
    expect(timeline.steps.length).toBeLessThan((await db.steps('b')).length);
    await first.close();
  });

  it('thins out a long past when a board is opened', async () => {
    const db = await open();
    const doc = new Doc();
    const start = Date.now() - 20 * 24 * 3600e3;
    let before = doc.vector;
    for (let i = 0; i < 400; i++) {
      doc.set('n', 'v', i);
      const bytes = encodeDelta(doc.deltaSince(before));
      before = doc.vector;
      await db.appendStep({ board: 'b', at: start + i * 60_000, bytes });
    }
    const recorder = new Recorder(db, 'b', doc);
    const { steps } = await recorder.timeline();
    expect(steps.length).toBeLessThan(10);
    expect(
      toTimeline(await db.steps('b'))
        .docAt(steps.length - 1)
        .get('n', 'v'),
    ).toBe(399);
    doc.set('n', 'v', 'after');
    expect((await recorder.timeline()).steps).toHaveLength(steps.length + 1);
    await recorder.close();
  });

  it('is forgotten together with the board', async () => {
    const db = await open();
    const doc = new Doc();
    const recorder = new Recorder(db, 'b', doc);
    doc.set('n', 'v', 1);
    await recorder.close();
    await db.deleteBoard('b');
    expect(await db.steps('b')).toEqual([]);
  });
});
