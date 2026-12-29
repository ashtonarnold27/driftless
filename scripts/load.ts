/**
 * Fills a relay with people who all move their cursors and drag things, and times how long a change
 * takes to reach the others. Run it with `npm run load`. docs/performance.md has the results.
 */
import { fork } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { Doc } from '../packages/crdt/src/index.ts';
import { deriveKeys, SealedConnection } from '../packages/seal/src/index.ts';
import { Room } from '../packages/sync/src/index.ts';

const PORT = 8799;
const SECONDS = 6;
/** Boards, and people on each. */
const CROWDS = [
  [10, 5],
  [50, 5],
  [100, 5],
  [1, 25],
  [1, 50],
] as const;

const folder = await mkdtemp(join(tmpdir(), 'driftless-load-'));
const relay = fork('apps/relay/src/main.ts', {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: folder },
  silent: true,
});
await new Promise((resolve) => relay.stdout?.once('data', resolve));

const sleep = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

/** Processor time the relay has used, in seconds. */
async function relayTime(): Promise<number> {
  const { readFile } = await import('node:fs/promises');
  const fields = (await readFile(`/proc/${relay.pid}/stat`, 'utf8')).split(') ')[1]?.split(' ');
  return (Number(fields?.[11]) + Number(fields?.[12])) / 100;
}

console.log('| Boards | People on each | Half arrive within | 99% arrive within | Relay is busy |');
console.log('| ---: | ---: | ---: | ---: | ---: |');
for (const [boards, people] of CROWDS) {
  const delays: number[] = [];
  const stops: (() => void)[] = [];
  let isMeasuring = false;
  for (let i = 0; i < boards * people; i++) {
    const board = `load-${boards}-${people}-${i % boards}`;
    const room = new Room(new Doc(), { schedule: (flush) => setTimeout(flush, 33) });
    const { address, key } = deriveKeys(board);
    const socket = new WebSocket(`ws://localhost:${PORT}/sync/${address}`);
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.once('open', () => {
        const connection = room.add(new SealedConnection(room, key, (bytes) => socket.send(bytes)));
        socket.on('message', (data) => connection.receive(data as Buffer));
        resolve();
      });
    });
    const id = `shape-${i}`;
    room.doc.onChange(({ entities, origin }) => {
      if (origin === 'local' || !isMeasuring) return;
      for (const other of entities) {
        const sentAt = room.doc.get(other, 'sentAt');
        if (typeof sentAt === 'number') delays.push(performance.now() - sentAt);
      }
    });
    // Everybody points 25 times a second, and one person on each board is dragging something.
    const timer = setInterval(() => {
      const [x, y] = [Math.random() * 1000, Math.random() * 1000];
      room.setPresence({ name: 'Somebody', color: 'blue', cursor: { x, y } });
      if (i >= boards) return;
      room.doc.transact(() => {
        room.doc.set(id, 'at', [x, y]);
        room.doc.set(id, 'sentAt', performance.now());
      });
    }, 40);
    stops.push(() => {
      clearInterval(timer);
      socket.terminate();
    });
  }
  await sleep(1000);
  isMeasuring = true;
  const before = await relayTime();
  await sleep(SECONDS * 1000);
  const busy = (await relayTime()) - before;
  for (const stop of stops) stop();
  delays.sort((a, b) => a - b);
  const at = (share: number) => `${(delays[Math.floor(delays.length * share)] ?? 0).toFixed(0)} ms`;
  console.log(
    `| ${boards} | ${people} | ${at(0.5)} | ${at(0.99)} | ${Math.round((busy / SECONDS) * 100)}% |`,
  );
  await sleep(300);
}
relay.kill('SIGTERM');
await new Promise((resolve) => relay.once('exit', resolve));
await rm(folder, { recursive: true, force: true });
