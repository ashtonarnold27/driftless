import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { decodeFrame, encodeFrame, type Frame, Parts } from '@driftless/sync';
import { type RawData, type WebSocket, WebSocketServer } from 'ws';
import { Hub, type HubOptions } from './hub.ts';
import { serveStatic } from './static.ts';
import { isBoardAddress } from './store.ts';

export interface RelayOptions extends HubOptions {
  readonly port: number;
  /** The built web app, or null to run only the relay. */
  readonly webFolder: string | null;
}

export interface Relay {
  readonly port: number;
  readonly hub: Hub;
  close(): Promise<void>;
}

const HEARTBEAT = 20_000;
/** Longer messages arrive in parts, so nobody has a reason to send more than this at once. */
const MAX_MESSAGE = 1024 * 1024;
/** Somebody this far behind is better off reconnecting, which sends only what they still need. */
const MAX_BACKLOG = 64 * 1024 * 1024;
const MAX_PEOPLE = 200;
const CLOSE_GRACE = 1000;
/** What one connection may send: a steady rate, and room for a burst when a long absence ends. */
const BYTES_PER_SECOND = 1024 * 1024;
const BURST = 40 * 1024 * 1024;

const CLOSE = { badMessage: 1007, tooMuch: 1008, full: 1009, tryAgain: 1013 } as const;

export async function startRelay(options: RelayOptions): Promise<Relay> {
  const hub = new Hub(options);
  const { webFolder } = options;
  const http = createServer((request, response) => {
    if (request.url === '/healthz') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ status: 'ok', boards: hub.size }));
    } else if (webFolder) {
      void serveStatic(webFolder, request, response);
    } else {
      response.writeHead(404).end();
    }
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
  http.on('upgrade', (request, socket, head) => {
    socket.on('error', () => socket.destroy());
    // Not parsed as a URL, because parsing throws for some of what a stranger can send.
    const board = /\/sync\/([\w-]+)$/.exec(request.url ?? '')?.[1] ?? '';
    if (!isBoardAddress(board)) {
      socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => void host(hub, board, client));
  });

  const heartbeat = setInterval(() => void hub.heartbeat(), HEARTBEAT);
  const alive = new WeakSet<WebSocket>();
  sockets.on('connection', (client) => {
    alive.add(client);
    client.on('pong', () => alive.add(client));
  });
  // A laptop that goes to sleep leaves its connection looking open for many minutes.
  const sweep = setInterval(() => {
    for (const client of sockets.clients) {
      if (!alive.delete(client)) client.terminate();
      else client.ping();
    }
  }, HEARTBEAT);

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port, resolve);
  });
  return {
    port: (http.address() as AddressInfo).port,
    hub,
    async close() {
      clearInterval(heartbeat);
      clearInterval(sweep);
      for (const client of sockets.clients) client.close(1001);
      const closed = closeServer(http);
      // A laptop that is asleep never answers, and whoever is stopping the relay will not wait long.
      const impatient = setTimeout(() => {
        for (const client of sockets.clients) client.terminate();
      }, CLOSE_GRACE);
      await closed;
      clearTimeout(impatient);
      await hub.close();
    },
  };

  async function host(target: Hub, id: string, client: WebSocket): Promise<void> {
    sockets.emit('connection', client);
    // Messages can arrive before the board has been read from disk, so keep them until it has.
    const early: RawData[] = [];
    let isGone = false;
    let receive = (data: RawData): void => {
      early.push(data);
    };
    client.binaryType = 'nodebuffer';
    client.on('message', (data) => receive(data));
    client.on('error', () => client.terminate());
    client.on('close', () => {
      isGone = true;
    });

    let board: Awaited<ReturnType<Hub['open']>>;
    try {
      board = await target.open(id);
    } catch (error) {
      options.log?.(`Could not open ${id}: ${error}`);
      client.close(CLOSE.tryAgain);
      return;
    }
    if (isGone || board.people >= MAX_PEOPLE) {
      target.release(board);
      client.close(CLOSE.tryAgain);
      return;
    }

    const parts = new Parts();
    const sendBytes = (bytes: Uint8Array) => {
      if (client.readyState !== client.OPEN) return;
      if (client.bufferedAmount > MAX_BACKLOG) client.terminate();
      else client.send(bytes);
    };
    const member = board.join((bytes) => {
      if (parts.fits(bytes)) sendBytes(bytes);
      else for (const part of parts.split(bytes)) sendBytes(encodeFrame({ type: 'part', ...part }));
    });
    client.on('close', () => {
      board.leave(member);
      target.release(board);
    });

    const hear = (bytes: Uint8Array): void => {
      const frame: Frame = decodeFrame(bytes);
      if (frame.type !== 'part') {
        const verdict = board.receive(member, frame, bytes);
        if (verdict === 'full') client.close(CLOSE.full, 'This board is full');
        return;
      }
      const whole = parts.add(frame);
      if (whole) hear(whole);
    };
    const allow = createAllowance();
    receive = (data) => {
      const bytes = data as Buffer;
      if (!allow(bytes.length)) return client.close(CLOSE.tooMuch, 'Sending too fast');
      try {
        hear(bytes);
      } catch {
        // Whatever sent this is broken or hostile. Its own copy is safe, and so is everyone else's.
        client.close(CLOSE.badMessage);
      }
    };
    for (const data of early) receive(data);
  }
}

/** A bucket of bytes that refills at a steady rate. */
function createAllowance(): (bytes: number) => boolean {
  let left = BURST;
  let last = Date.now();
  return (bytes) => {
    const now = Date.now();
    left = Math.min(left + ((now - last) / 1000) * BYTES_PER_SECOND, BURST) - bytes;
    last = now;
    return left >= 0;
  };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}
