import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Doc } from '@driftless/crdt';
import { Room } from '@driftless/sync';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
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
  const socket = new WebSocket(`ws://localhost:${relay.port}/sync/${board}`);
  clients.push(socket);
  await new Promise<void>((resolve, reject) => {
    // The first message can follow at once, so be ready for it before doing anything else.
    socket.once('open', () => {
      const connection = room.connect((bytes) => socket.send(bytes));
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
  await rm(folder, { recursive: true });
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

  override async write(board: string, bytes: Uint8Array): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, this.delay));
    if (this.isBroken) throw new Error('Disk full');
    await super.write(board, bytes);
  }
}

describe('hub', () => {
  const options = { saveDelay: 5, lingerDelay: 10, log: () => {} };
  const wait = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

  it('never has two copies of one board', async () => {
    const store = new TestStore(folder);
    const hub = new Hub({ store, ...options });
    store.delay = 40;
    const first = await hub.join(BOARD);
    first.room.doc.set('n', 'v', 1);
    hub.leave(first);
    await wait(20);
    hub.leave(await hub.join(BOARD));
    await wait(35);
    const second = await hub.join(BOARD);
    await wait(60);
    expect(await hub.join(BOARD)).toBe(second);
    await hub.close();
  });

  it('keeps a board in memory until it could be saved', async () => {
    const store = new TestStore(folder);
    const hub = new Hub({ store, ...options });
    store.isBroken = true;
    const board = await hub.join(BOARD);
    board.room.doc.set('n', 'v', 1);
    hub.leave(board);
    await wait(60);
    expect(hub.size).toBe(1);
    store.isBroken = false;
    await vi.waitFor(() => expect(hub.size).toBe(0));
    expect((await hub.join(BOARD)).room.doc.get('n', 'v')).toBe(1);
    await hub.close();
  });

  it('survives a damaged file', async () => {
    const store = new TestStore(folder);
    await store.write(BOARD, new Uint8Array());
    const hub = new Hub({ store, ...options });
    const joining = hub.join(BOARD);
    await hub.heartbeat();
    await expect(joining).rejects.toThrow();
    await hub.close();
  });
});
