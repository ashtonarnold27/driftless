import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, stat, truncate } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Doc, VersionVector } from '@driftless/crdt';
import { deriveKeys, SealedConnection } from '@driftless/seal';
import { decodeFrame, encodeFrame, type Frame, Room } from '@driftless/sync';
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { type Member, SealedBoard } from '../src/board.ts';
import { Hub } from '../src/hub.ts';
import { type Relay, type RelayOptions, startRelay } from '../src/server.ts';
import { FileStore } from '../src/store.ts';

const BOARD = 'board-for-tests';
let folder: string;
let relay: Relay;
let clients: WebSocket[] = [];

const start = (options: Partial<RelayOptions> = {}) =>
  startRelay({
    port: 0,
    webFolder: null,
    store: new FileStore(folder),
    saveDelay: 10,
    lingerDelay: 20,
    log: () => {},
    ...options,
  });

/** Somebody with a copy of their own, connected over a real socket. */
async function enter(
  board = BOARD,
  doc = new Doc(),
): Promise<{ doc: Doc; room: Room; socket: WebSocket }> {
  const room = new Room(doc);
  const { address, key } = deriveKeys(board);
  const socket = new WebSocket(`ws://localhost:${relay.port}/sync/${address}`);
  clients.push(socket);
  await new Promise<void>((resolve, reject) => {
    // The first message can follow at once, so be ready for it before doing anything else.
    socket.once('open', () => {
      const connection = room.add(new SealedConnection(room, key, (bytes) => socket.send(bytes)));
      socket.on('message', (data) => connection.receive(data as Buffer));
      socket.on('close', () => room.disconnect(connection));
      resolve();
    });
    socket.once('error', reject);
  });
  return { doc, room, socket };
}

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'driftless-'));
  relay = await start();
});

afterEach(async () => {
  for (const client of clients) client.terminate();
  clients = [];
  await relay.close();
  await rm(folder, { recursive: true, force: true });
});

describe('relay', () => {
  it('passes changes and presence between people', async () => {
    const [a, b] = [await enter(), await enter()];
    a.room.setPresence({ name: 'Ada' });
    a.doc.insertText('n', 't', 0, 'hello');
    await vi.waitFor(() => {
      expect(b.doc.text('n', 't')?.toString()).toBe('hello');
      expect([...b.room.presence.others.values()]).toEqual([{ name: 'Ada' }]);
    });
    a.socket.terminate();
    await vi.waitFor(() => expect(b.room.presence.others.size).toBe(0));
  });

  it('stores and passes on nothing that it could read', async () => {
    const heard: Uint8Array[] = [];
    const spy = new WebSocket(`ws://localhost:${relay.port}/sync/${deriveKeys(BOARD).address}`);
    clients.push(spy);
    await once(spy, 'open');
    spy.on('message', (data) => heard.push(data as Buffer));
    spy.send(encodeFrame({ type: 'have', vector: new VersionVector() }));
    const [a, b] = [await enter(), await enter()];
    a.room.setPresence({ name: 'Grace Hopper' });
    a.doc.set('some-shape', 'secret-field', 'a secret value');
    await vi.waitFor(() => {
      expect(b.doc.get('some-shape', 'secret-field')).toBe('a secret value');
      expect(b.room.presence.others.size).toBe(1);
    });
    await vi.waitFor(async () => expect(await readdir(folder)).toHaveLength(1));
    const [name] = await readdir(folder);
    const everything = Buffer.concat([
      await readFile(join(folder, name as string)),
      ...heard,
      Buffer.from(name as string),
    ]).toString('latin1');
    expect(heard.length).toBeGreaterThan(2);
    for (const word of ['Grace', 'some-shape', 'secret', 'value', BOARD]) {
      expect(everything).not.toContain(word);
    }
  });

  it('keeps boards apart', async () => {
    const [a, b] = [await enter(), await enter('another-board')];
    a.doc.set('n', 'v', 1);
    b.doc.set('n', 'v', 2);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(b.doc.get('n', 'v')).toBe(2);
    expect(a.doc.get('n', 'v')).toBe(1);
  });

  it('brings together two people who are never online at the same time', async () => {
    const a = await enter();
    a.doc.set('n', 'v', 'from a');
    await vi.waitFor(() => expect(relay.hub.size).toBe(1));
    await vi.waitFor(async () => expect(await readdir(folder)).toHaveLength(1));
    a.socket.close();
    await vi.waitFor(() => expect(relay.hub.size).toBe(0));
    const b = await enter();
    await vi.waitFor(() => expect(b.doc.get('n', 'v')).toBe('from a'));
  });

  it('remembers boards when it is restarted at once', async () => {
    const a = await enter();
    a.doc.set('n', 'v', 'kept');
    await vi.waitFor(() => expect(a.room.connections.size).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 40));
    await relay.close();
    relay = await start();
    const b = await enter();
    await vi.waitFor(() => expect(b.doc.get('n', 'v')).toBe('kept'));
  });

  it('gets back from its visitors what it has lost', async () => {
    const a = await enter();
    a.doc.set('n', 'v', 'safe');
    await vi.waitFor(async () => expect(await readdir(folder)).toHaveLength(1));
    await relay.close();
    await rm(folder, { recursive: true });
    relay = await start();
    await enter(BOARD, a.doc);
    const b = await enter();
    await vi.waitFor(() => expect(b.doc.get('n', 'v')).toBe('safe'));
  });

  it('hangs up on nonsense without disturbing anyone else', async () => {
    const [a, b, bad] = [await enter(), await enter(), await enter()];
    const closed = new Promise((resolve) => bad.socket.once('close', resolve));
    bad.socket.send(new Uint8Array([2, 1, 255, 255, 255]));
    expect(await closed).toBe(1007);
    a.doc.set('n', 'v', 1);
    await vi.waitFor(() => expect(b.doc.get('n', 'v')).toBe(1));
  });

  it('refuses a board id that could name another file', async () => {
    const socket = new WebSocket(`ws://localhost:${relay.port}/sync/..%2F..%2Fetc`);
    clients.push(socket);
    const error = await new Promise<Error>((resolve) => socket.once('error', resolve));
    expect(error.message).toContain('404');
  });

  it('shrugs off a request that is not even an address', async () => {
    const socket = connect(relay.port, 'localhost');
    socket.on('error', () => {});
    socket.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
    const [answer] = await once(socket, 'data');
    expect(String(answer)).toContain('404');
    socket.destroy();
    await enter();
  });

  it('lets people read a full board, and delete things until it is not full', async () => {
    await relay.close();
    relay = await start({ maxBoardBytes: 50_000 });
    const a = await enter();
    a.doc.set('p', 'data', new Uint8Array(60_000));
    await vi.waitFor(async () => expect(await readdir(folder)).toHaveLength(1));
    const b = await enter();
    await vi.waitFor(() => expect(b.doc.get('p', 'data')).toHaveLength(60_000));
    const closed = new Promise((resolve) => a.socket.once('close', resolve));
    a.doc.set('q', 'data', new Uint8Array(60_000));
    expect(await closed).toBe(1009);
    b.doc.set('p', 'data', undefined);
    await new Promise((resolve) => setTimeout(resolve, 60));
    b.doc.set('q', 'data', new Uint8Array(40_000));
    const c = await enter();
    await vi.waitFor(() => expect(c.doc.get('q', 'data')).toHaveLength(40_000));
  });

  it('does not wait long for somebody who never answers', async () => {
    const a = await enter();
    a.socket.pause();
    const before = Date.now();
    await relay.close();
    expect(Date.now() - before).toBeLessThan(3000);
    relay = await start();
  });
});

/** A disk that can be made slow or broken. */
class TestStore extends FileStore {
  delay = 0;
  isBroken = false;

  override async append(board: string, records: readonly Uint8Array[]): Promise<void> {
    await this.#struggle();
    await super.append(board, records);
  }

  override async replace(board: string, records: readonly Uint8Array[]): Promise<void> {
    await this.#struggle();
    await super.replace(board, records);
  }

  async #struggle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, this.delay));
    if (this.isBroken) throw new Error('Disk full');
  }
}

const BOX = new Uint8Array(40);
/** A write by one replica, from one of its counters to a later one. */
const write = (from: number, to: number, box = BOX): Frame => ({
  type: 'write',
  base: new VersionVector(from > 0 ? [[1, from]] : []),
  to: new VersionVector([[1, to]]),
  box,
});

/** Joins a board without a socket, and writes down what the board says. */
function visit(board: SealedBoard) {
  const heard: Frame[] = [];
  const member = board.join((bytes) => heard.push(decodeFrame(bytes)));
  const say = (frame: Frame) => board.receive(member, frame, encodeFrame(frame));
  return { member, heard, say, types: () => heard.map(({ type }) => type) };
}

describe('sealed board', () => {
  const options = {
    saveDelay: 5,
    maxBoardBytes: 100_000,
    tailBytes: 1000,
    log: () => {},
  };
  const load = (store = new FileStore(folder)) => SealedBoard.load(BOARD, { store, ...options });

  it('sends a newcomer what is missing and nothing else', async () => {
    const board = await load();
    const a = visit(board);
    for (let i = 0; i < 5; i++) expect(a.say(write(i, i + 1))).toBe('kept');
    const b = visit(board);
    b.say({ type: 'have', vector: new VersionVector([[1, 3]]) });
    expect(b.heard.slice(1)).toEqual([write(3, 4), write(4, 5)]);
  });

  it('refuses a write that something is missing under', async () => {
    const board = await load();
    const a = visit(board);
    expect(a.say(write(2, 3))).toBe('gap');
    expect(a.types()).toEqual(['have', 'have']);
    expect(a.say(write(0, 1))).toBe('kept');
    expect(a.say(write(0, 1))).toBe('known');
    expect(board.length).toBe(1);
  });

  it('asks for a summary once, and lets it replace what it covers', async () => {
    const board = await load();
    const [a, b] = [visit(board), visit(board)];
    a.say(write(0, 1));
    for (let i = 1; i < 60; i++) a.say(write(i, i + 1));
    expect(a.types().filter((type) => type === 'summarize')).toHaveLength(1);
    // This one was on its way while the summary was being made.
    b.say({
      type: 'write',
      base: new VersionVector([[1, 60]]),
      to: new VersionVector([
        [1, 60],
        [2, 61],
      ]),
      box: BOX,
    });
    expect(a.say(write(0, 60))).toBe('kept');
    expect(board.length).toBe(2);
    await board.save();
    const again = await load();
    expect(again.length).toBe(2);
    const c = visit(again);
    c.say({ type: 'have', vector: new VersionVector() });
    expect(c.types()).toEqual(['have', 'write', 'write']);
    expect(c.heard[1]).toEqual(write(0, 60));
  });

  it('loses only the last write when a crash cuts the file short', async () => {
    const board = await load();
    const a = visit(board);
    for (let i = 0; i < 3; i++) a.say(write(i, i + 1));
    await board.save();
    const [name] = await readdir(folder);
    const path = join(folder, name as string);
    await truncate(path, (await stat(path)).size - 7);
    const again = await load();
    expect(again.length).toBe(2);
    expect(visit(again).say(write(2, 3))).toBe('kept');
    await again.save();
    expect((await load()).length).toBe(3);
  });

  it('keeps the right writes, however they arrive and however often it restarts', async () => {
    const step = fc.oneof(
      { weight: 6, arbitrary: fc.record({ type: fc.constant('edit' as const), by: fc.nat(2) }) },
      { weight: 2, arbitrary: fc.record({ type: fc.constant('sum' as const), by: fc.nat(2) }) },
      { weight: 1, arbitrary: fc.record({ type: fc.constant('restart' as const) }) },
      { weight: 1, arbitrary: fc.record({ type: fc.constant('break' as const) }) },
    );
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 40 }), async (steps) => {
        await rm(folder, { recursive: true, force: true });
        const store = new TestStore(folder);
        let board = await load(store);
        const keys = deriveKeys(BOARD);
        const people = [new Doc(1), new Doc(2), new Doc(3)].map((doc) => new Room(doc));
        const connect = () =>
          people.map((room) => {
            // Bytes go straight across, so everything has arrived when a call returns.
            const link: SealedConnection = new SealedConnection(room, keys.key, (bytes) => {
              const deliver = () => board.receive(member, decodeFrame(bytes), bytes);
              if (member) deliver();
              else waiting.push(deliver);
            });
            const waiting: (() => void)[] = [];
            let member: Member;
            // Declared first, because joining is answered at once.
            const early: Uint8Array[] = [];
            let isReady = false;
            member = board.join((bytes) => (isReady ? link.receive(bytes) : early.push(bytes)));
            room.add(link);
            isReady = true;
            for (const bytes of early) link.receive(bytes);
            for (const deliver of waiting) deliver();
            return link;
          });
        let links = connect();
        let count = 0;
        for (const each of steps) {
          if (each.type === 'edit') {
            const room = people[each.by] as Room;
            room.doc.insertText('n', 't', count % 7, String(count % 10));
            room.doc.set('n', 'v', count++);
            room.flush();
          } else if (each.type === 'sum') {
            links[each.by]?.receive(encodeFrame({ type: 'summarize' }));
          } else if (each.type === 'break') {
            store.isBroken = true;
            await board.save();
            store.isBroken = false;
          } else {
            await board.save();
            await board.save();
            expect(board.isSaved).toBe(true);
            board.dispose();
            for (const [i, room] of people.entries()) {
              room.disconnect(links[i] as SealedConnection);
            }
            board = await load(store);
            links = connect();
          }
        }
        await board.save();
        await board.save();
        board.dispose();
        // Somebody who has never been here, served by a relay that has just started.
        const fresh = new Room(new Doc(9));
        const last = await load(store);
        const link = new SealedConnection(fresh, keys.key, () => {});
        const member = last.join((bytes) => link.receive(bytes));
        const hello: Frame = { type: 'have', vector: new VersionVector() };
        last.receive(member, hello, encodeFrame(hello));
        for (const { doc } of people) {
          expect(fresh.doc.get('n', 'v')).toBe(doc.get('n', 'v'));
          expect(fresh.doc.text('n', 't')?.toString()).toBe(doc.text('n', 't')?.toString());
        }
        last.dispose();
      }),
      { numRuns: 60 },
    );
  });
});

describe('hub', () => {
  const options = { saveDelay: 5, lingerDelay: 10, log: () => {} };
  const wait = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

  it('never has two copies of one board', async () => {
    const store = new TestStore(folder);
    const hub = new Hub({ store, ...options });
    store.delay = 40;
    const first = await hub.open(BOARD);
    visit(first).say(write(0, 1));
    hub.release(first);
    await wait(20);
    hub.release(await hub.open(BOARD));
    await wait(35);
    const second = await hub.open(BOARD);
    await wait(60);
    expect(await hub.open(BOARD)).toBe(second);
    await hub.close();
  });

  it('keeps a board in memory until it could be saved', async () => {
    const store = new TestStore(folder);
    const hub = new Hub({ store, ...options });
    store.isBroken = true;
    const board = await hub.open(BOARD);
    visit(board).say(write(0, 1));
    hub.release(board);
    await wait(60);
    expect(hub.size).toBe(1);
    store.isBroken = false;
    await vi.waitFor(() => expect(hub.size).toBe(0));
    expect((await hub.open(BOARD)).length).toBe(1);
    await hub.close();
  });

  it('survives a damaged file', async () => {
    const store = new TestStore(folder);
    await store.replace(BOARD, [new Uint8Array([99])]);
    const hub = new Hub({ store, ...options });
    const joining = hub.open(BOARD);
    await hub.heartbeat();
    await expect(joining).rejects.toThrow();
    expect(hub.size).toBe(0);
    await hub.close();
  });
});
