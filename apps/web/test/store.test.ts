import { Doc } from '@driftless/crdt';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { decodeFile, encodeFile, isBoardId, newBoardId } from '../src/session/file.ts';
import { Database } from '../src/store/database.ts';
import { Disk } from '../src/store/disk.ts';

const open = () => Database.open(new IDBFactory());

describe('disk', () => {
  it('returns a board as it was left', async () => {
    const db = await open();
    const doc = new Doc();
    const disk = await Disk.attach(db, 'b', doc);
    doc.set('n', 'at', [1, 2]);
    doc.insertText('n', 'text', 0, 'hello');
    await disk.close();
    const again = new Doc();
    await Disk.attach(db, 'b', again);
    expect(again.get('n', 'at')).toEqual([1, 2]);
    expect(again.text('n', 'text')?.toString()).toBe('hello');
    expect(again.vector.equals(doc.vector)).toBe(true);
  });

  it('stores a long drag as a handful of small rows', async () => {
    const db = await open();
    const doc = new Doc();
    const disk = await Disk.attach(db, 'b', doc);
    for (let i = 0; i < 1000; i++) doc.set('n', 'at', [i, i]);
    await disk.close();
    const rows = await db.deltas('b');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.length).toBeLessThan(60);
  });

  it('loses nothing when two tabs save and tidy up at the same time', async () => {
    const db = await open();
    const [a, b] = [new Doc(1), new Doc(2)];
    const [diskA, diskB] = [await Disk.attach(db, 'b', a), await Disk.attach(db, 'b', b)];
    for (let i = 0; i < 150; i++) {
      a.set(`a${i}`, 'v', i);
      b.set(`b${i}`, 'v', i);
      // Now and then the tabs hear from each other, so their rows build on one another.
      if (i % 7 === 0) a.merge(b.deltaSince(a.vector));
      if (i % 5 === 0) b.merge(a.deltaSince(b.vector));
      await Promise.all([diskA.save(), diskB.save()]);
    }
    expect((await db.deltas('b')).length).toBeLessThan(140);
    const again = new Doc();
    await Disk.attach(db, 'b', again);
    expect(again.entities.size).toBe(300);
  });

  it('tries again with everything after a save fails', async () => {
    const db = await open();
    const doc = new Doc();
    const disk = await Disk.attach(db, 'b', doc);
    const { appendDelta } = db;
    db.appendDelta = () => Promise.reject(new Error('No space'));
    doc.set('first', 'v', 1);
    await disk.save();
    expect(disk.error).toBeInstanceOf(Error);
    expect(disk.isSaved).toBe(false);
    db.appendDelta = appendDelta;
    doc.set('second', 'v', 2);
    await disk.save();
    expect(disk.error).toBeNull();
    const again = new Doc();
    await Disk.attach(db, 'b', again);
    expect([...again.entities.keys()].sort()).toEqual(['first', 'second']);
  });

  it('keeps a board whole when it was deleted in one tab and is still open in another', async () => {
    const db = await open();
    const doc = new Doc();
    const disk = await Disk.attach(db, 'b', doc);
    doc.set('first', 'v', 1);
    await disk.save();
    await db.deleteBoard('b');
    doc.set('second', 'v', 2);
    await disk.save();
    const again = new Doc();
    await Disk.attach(db, 'b', again);
    expect([...again.entities.keys()].sort()).toEqual(['first', 'second']);
  });

  it('forgets a deleted board and leaves the others', async () => {
    const db = await open();
    for (const board of ['one', 'two']) {
      await db.updateBoard(board, { name: board });
      await db.appendDelta(board, new Uint8Array([1]));
    }
    await db.deleteBoard('one');
    expect((await db.boards()).map(({ id }) => id)).toEqual(['two']);
    expect(await db.deltas('one')).toEqual([]);
    expect(await db.deltas('two')).toHaveLength(1);
  });
});

describe('board files', () => {
  it('survive the trip, and refuse anything else', () => {
    const doc = new Doc();
    doc.set('n', 'v', 1);
    const id = newBoardId();
    expect(isBoardId(id)).toBe(true);
    const { board, delta } = decodeFile(encodeFile(id, doc));
    const copy = new Doc();
    copy.merge(delta);
    expect(board).toBe(id);
    expect(copy.get('n', 'v')).toBe(1);
    expect(() => decodeFile(new TextEncoder().encode('%PDF-1.7 something'))).toThrow(
      /not a Driftless/,
    );
  });
});
