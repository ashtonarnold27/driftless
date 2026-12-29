import { deriveKeys, SealedConnection } from '@driftless/seal';
import type { Room } from '@driftless/sync';

export type RelayState = 'connecting' | 'online' | 'offline';

const FIRST_RETRY = 500;
const LAST_RETRY = 30_000;
/** A relay that turns somebody away does so at once, after the connection has opened. */
const SETTLED = 10_000;

/**
 * Connects a room to a relay and keeps trying for as long as the board is open. There is nothing to
 * replay after a break: both sides say what they have, and the difference is sent.
 */
export class RelayLink {
  readonly #url: string;
  readonly #key: Uint8Array;
  readonly #room: Room;
  readonly #onChange: (state: RelayState) => void;
  #socket: WebSocket | null = null;
  #connection: SealedConnection | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #delay = FIRST_RETRY;
  #closed = false;
  #state: RelayState = 'connecting';

  /** `board` never leaves this browser. The relay is told a name made from it, and gets no key. */
  constructor(relay: string, board: string, room: Room, onChange: (state: RelayState) => void) {
    const { address, key } = deriveKeys(board);
    this.#url = `${relay}/sync/${address}`;
    this.#key = key;
    this.#room = room;
    this.#onChange = onChange;
    window.addEventListener('online', this.#wake);
    this.#open();
  }

  get state(): RelayState {
    return this.#state;
  }

  get inSync(): boolean {
    return this.#connection?.inSync ?? false;
  }

  close(): void {
    this.#closed = true;
    window.removeEventListener('online', this.#wake);
    if (this.#retry !== null) clearTimeout(this.#retry);
    this.#drop();
    this.#socket?.close();
  }

  readonly #wake = () => {
    if (this.#state === 'online' || this.#closed) return;
    this.#delay = FIRST_RETRY;
    this.#open();
  };

  #open(): void {
    if (this.#retry !== null) clearTimeout(this.#retry);
    this.#retry = null;
    this.#socket?.close();
    const socket = new WebSocket(this.#url);
    socket.binaryType = 'arraybuffer';
    this.#socket = socket;
    let settled: ReturnType<typeof setTimeout> | undefined;
    socket.onopen = () => {
      settled = setTimeout(() => {
        this.#delay = FIRST_RETRY;
      }, SETTLED);
      const connection = new SealedConnection(this.#room, this.#key, (bytes) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(bytes);
      });
      this.#connection = this.#room.add(connection);
      this.#set('online');
    };
    socket.onmessage = ({ data }) => {
      try {
        this.#connection?.receive(new Uint8Array(data as ArrayBuffer));
      } catch (error) {
        console.warn('Ignored a message from the relay that could not be read', error);
      }
    };
    // An error is always followed by a close, so this is the only place that needs to react.
    socket.onclose = () => {
      clearTimeout(settled);
      if (socket !== this.#socket) return;
      this.#drop();
      if (this.#closed) return;
      this.#set('offline');
      // Spread out, so that a relay coming back is not met by everyone in the same instant.
      this.#retry = setTimeout(() => this.#open(), this.#delay * (0.5 + Math.random() / 2));
      this.#delay = Math.min(this.#delay * 2, LAST_RETRY);
    };
  }

  #drop(): void {
    if (this.#connection) this.#room.disconnect(this.#connection);
    this.#connection = null;
  }

  #set(state: RelayState): void {
    this.#state = state;
    this.#onChange(state);
  }
}

/** The relay for this copy of the app, or null when it is served as plain files. */
export function defaultRelay(): string | null {
  const configured = import.meta.env.VITE_RELAY as string | undefined;
  if (configured) return configured;
  // The relay adds this tag to the page when it is also the one serving it.
  const tag = document.querySelector('meta[name="driftless-relay"]');
  if (!tag) return null;
  const url = new URL('.', location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.hash = '';
  return url.href.replace(/\/$/, '');
}
