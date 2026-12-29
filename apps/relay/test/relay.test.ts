import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Doc } from '@driftless/crdt';
import { Room } from '@driftless/sync';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { type Relay, startRelay } from '../src/server.ts';
import { FileStore } from '../src/store.ts';

const BOARD = 'board-for-tests';
let folder: string;
let relay: Relay;
let clients: WebSocket[] = [];

const start = () =>
  startRelay({
    port: 0,
    webFolder: null,
    store: new FileStore(folder),
    saveDelay: 10,
    lingerDelay: 20,
    log: () => {},
  });

/** Somebody with a copy of their own, connected over a real socket. */
async function enter(
  board = BOARD,
  doc = new Doc(),
): Promise<{ doc: Doc; room: Room; socket: WebSocket }> {
  const room = new Room(doc);
  const socket = new WebSocket(`ws://localhost:${relay.port}/sync/${board}`);
  clients.push(socket);
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
  const connection = room.connect((bytes) => socket.send(bytes));
  socket.on('message', (data) => connection.receive(data as Buffer));
  socket.on('close', () => room.disconnect(connection));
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
});
