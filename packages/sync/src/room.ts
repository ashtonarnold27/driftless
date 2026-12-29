import { Doc } from '@driftless/crdt';
import { ByteConnection, type Connection } from './connection.ts';
import { Presence } from './presence.ts';
import type { PresenceUpdate } from './wire.ts';

export interface RoomOptions {
  /** Called with a function to run soon. Everything written before it runs travels together. */
  readonly schedule?: (flush: () => void) => void;
  readonly now?: () => number;
}

/** One copy of a board and everyone it is connected to. */
export class Room {
  readonly doc: Doc;
  readonly presence: Presence;
  readonly #connections = new Set<Connection>();
  readonly #schedule: (flush: () => void) => void;
  readonly #now: () => number;
  readonly #stop: () => void;
  #scheduled = false;

  constructor(
    doc: Doc = new Doc(),
    // Wrapped, because browsers refuse to run it as a method of something else.
    { schedule = (flush) => queueMicrotask(flush), now = Date.now }: RoomOptions = {},
  ) {
    this.doc = doc;
    this.presence = new Presence(doc.replica);
    this.#schedule = schedule;
    this.#now = now;
    this.#stop = doc.onChange(({ entities }) => {
      for (const connection of this.#connections) connection.mark(entities);
      this.#requestFlush();
    });
  }

  get connections(): ReadonlySet<Connection> {
    return this.#connections;
  }

  /**
   * Starts talking to another copy. `send` carries bytes to it, in order if possible. Nothing longer
   * than about `partSize` is passed to it.
   */
  connect(send: (bytes: Uint8Array<ArrayBuffer>) => void, partSize?: number): ByteConnection {
    return this.add(new ByteConnection(this, send, partSize));
  }

  add<T extends Connection>(connection: T): T {
    this.#connections.add(connection);
    connection.probe();
    this.introduce(connection);
    return connection;
  }

  /**
   * Tells the other side of a connection who is here, except for those we know of only through that
   * same connection. Repeating them would make us vouch for people whom we cannot see leave.
   */
  introduce(connection: Connection): void {
    for (const presence of this.presence.snapshot()) {
      if (!connection.replicas.has(presence.replica)) {
        connection.post({ type: 'presence', presence });
      }
    }
  }

  disconnect(connection: Connection): void {
    if (!this.#connections.delete(connection)) return;
    for (const replica of connection.replicas) {
      // Somebody reachable by another route has not left.
      if ([...this.#connections].some((other) => other.replicas.has(replica))) continue;
      const goodbye = this.presence.drop(replica, this.#now());
      if (goodbye) this.#share(goodbye);
    }
  }

  setPresence(state: unknown): void {
    this.#share(this.presence.setLocal(state));
  }

  /** Repairs anything lost on the way. Call it every few seconds. */
  heartbeat(): void {
    this.presence.sweep(this.#now());
    if (!this.presence.isSilent) this.#share(this.presence.announce());
    for (const connection of this.#connections) connection.heartbeat();
  }

  /** Sends what is waiting now, instead of at the next scheduled moment. */
  flush(): void {
    for (const connection of this.#connections) connection.flush();
  }

  dispose(): void {
    this.flush();
    if (!this.presence.isSilent) this.setPresence(null);
    this.#connections.clear();
    this.#stop();
  }

  /** Called by a connection. Passes news on once; a repeat stops here, so nothing circulates. */
  hearPresence(update: PresenceUpdate, from: Connection): void {
    if (this.presence.receive(update, this.#now())) this.#share(update, from);
  }

  #share(presence: PresenceUpdate, except?: Connection): void {
    for (const connection of this.#connections) {
      if (connection !== except) connection.post({ type: 'presence', presence });
    }
  }

  #requestFlush(): void {
    if (this.#scheduled) return;
    this.#scheduled = true;
    this.#schedule(() => {
      this.#scheduled = false;
      this.flush();
    });
  }
}
