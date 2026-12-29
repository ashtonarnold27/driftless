import { Doc, type ReplicaId, type VersionVector } from '@driftless/crdt';
import { Presence } from './presence.ts';
import {
  decodeMessage,
  encodeMessage,
  type Message,
  PART_SIZE,
  PART_TYPE,
  type Part,
  type PresenceUpdate,
} from './wire.ts';

export interface RoomOptions {
  /** Called with a function to run soon. Everything written before it runs travels together. */
  readonly schedule?: (flush: () => void) => void;
  readonly now?: () => number;
}

/**
 * One copy of a board and everyone it is connected to.
 *
 * A browser tab and the relay server both run this class unchanged. No copy is special: the relay
 * is only a peer that happens to be always on.
 */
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
    { schedule = queueMicrotask, now = Date.now }: RoomOptions = {},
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

  /** Starts talking to another copy. `send` carries bytes to it, in order if possible. */
  connect(send: (bytes: Uint8Array<ArrayBuffer>) => void): Connection {
    const connection = new Connection(this, send);
    this.#connections.add(connection);
    connection.probe();
    for (const presence of this.presence.snapshot())
      connection.post({ type: 'presence', presence });
    return connection;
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

/** One side of a conversation with another copy. */
export class Connection {
  /** Everyone whose presence has arrived over this connection. */
  readonly replicas = new Set<ReplicaId>();
  readonly #room: Room;
  readonly #send: (bytes: Uint8Array<ArrayBuffer>) => void;
  /** What the other side has, as far as we know. Null until it first tells us. */
  #theirs: VersionVector | null = null;
  readonly #changed = new Set<string>();
  #longMessages = 0;
  #arriving: { message: number; parts: Map<number, Uint8Array>; isMoving: boolean } | null = null;

  constructor(room: Room, send: (bytes: Uint8Array<ArrayBuffer>) => void) {
    this.#room = room;
    this.#send = send;
  }

  /** True once both sides hold the same writes, as far as is known here. */
  get inSync(): boolean {
    return this.#theirs?.equals(this.#room.doc.vector) ?? false;
  }

  post(message: Message): void {
    const bytes = encodeMessage(message);
    if (bytes.length <= PART_SIZE) {
      this.#send(bytes);
      return;
    }
    const id = this.#longMessages++;
    const count = Math.ceil(bytes.length / PART_SIZE);
    for (let index = 0; index < count; index++) {
      const part = bytes.subarray(index * PART_SIZE, (index + 1) * PART_SIZE);
      this.#send(encodeMessage({ type: 'part', message: id, index, count, bytes: part }));
    }
  }

  /** Throws if the bytes are not a valid message. The document is left untouched when it does. */
  receive(bytes: Uint8Array): void {
    const message = decodeMessage(bytes);
    if (message.type === 'have') {
      this.#theirs = message.vector;
      this.#sendMissing();
    } else if (message.type === 'delta') {
      const result = this.#room.doc.merge(message.delta, this);
      // Something before this went missing. Saying what we have makes the other side fill it in.
      if (result === 'gap') this.probe();
      else this.#theirs?.merge(message.delta.to);
    } else if (message.type === 'part') {
      const whole = this.#assemble(message);
      if (whole) this.receive(whole);
    } else {
      if (message.presence.state === null) this.replicas.delete(message.presence.replica);
      else this.replicas.add(message.presence.replica);
      this.#room.hearPresence(message.presence, this);
    }
  }

  /** Says what we have. Both sides do this on meeting, and each answers with what the other lacks. */
  probe(): void {
    this.post({ type: 'have', vector: this.#room.doc.vector });
  }

  heartbeat(): void {
    // Halfway through a long message, "this is what I have" would make them start it all again. But
    // if none of it has arrived since the last time, a part was lost and starting again is right.
    if (this.#arriving?.isMoving) {
      this.#arriving.isMoving = false;
      return;
    }
    this.#arriving = null;
    this.probe();
  }

  /** Collects the parts of one long message, and returns it once they are all here. */
  #assemble({ message, index, count, bytes }: Part): Uint8Array | null {
    if (this.#arriving?.message !== message) {
      this.#arriving = { message, parts: new Map(), isMoving: true };
    }
    const { parts } = this.#arriving;
    parts.set(index, bytes.slice());
    this.#arriving.isMoving = true;
    if (parts.size < count) return null;
    this.#arriving = null;
    const whole = new Uint8Array([...parts.values()].reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (let i = 0; i < count; i++) {
      const part = parts.get(i);
      if (!part) throw new Error('Parts do not add up to a message');
      whole.set(part, at);
      at += part.length;
    }
    if (whole[0] === PART_TYPE) throw new Error('A part cannot hold another part');
    return whole;
  }

  mark(entities: ReadonlySet<string>): void {
    for (const id of entities) this.#changed.add(id);
  }

  flush(): void {
    if (this.#theirs) this.#sendMissing(this.#changed);
  }

  #sendMissing(among?: ReadonlySet<string>): void {
    const { doc } = this.#room;
    const theirs = this.#theirs as VersionVector;
    if (!theirs.dominates(doc.vector)) {
      this.post({ type: 'delta', delta: doc.deltaSince(theirs, among) });
      // Assume it arrives. If it does not, the next delta or heartbeat brings the gap to light.
      theirs.merge(doc.vector);
    }
    this.#changed.clear();
  }
}
