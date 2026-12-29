import { type ReplicaId, VersionVector } from '@driftless/crdt';
import { Parts } from './parts.ts';
import type { Room } from './room.ts';
import { decodeMessage, encodeMessage, type Message, PART_TYPE, type Statement } from './wire.ts';

/**
 * One side of a conversation with another copy. What is said is decided here. How it travels is up to
 * the class that extends this one.
 */
export abstract class Connection {
  /** Everyone whose presence has arrived over this connection. */
  readonly replicas = new Set<ReplicaId>();
  protected readonly room: Room;
  /** What the other side has, as far as we know. Null until it first tells us. */
  #theirs: VersionVector | null = null;
  readonly #changed = new Set<string>();
  /** Set after asking about a gap, until something fits or enough time has passed. */
  #hasAsked = false;

  constructor(room: Room) {
    this.room = room;
  }

  abstract post(statement: Statement): void;

  /** Whether something long is still arriving, so that asking for it again would be a waste. */
  protected isWaiting(): boolean {
    return false;
  }

  /** True once both sides hold the same writes, as far as is known here. */
  get inSync(): boolean {
    return this.#theirs?.equals(this.room.doc.vector) ?? false;
  }

  protected hear(statement: Statement): void {
    if (statement.type === 'have') {
      this.#theirs = statement.vector;
      this.#sendMissing();
    } else if (statement.type === 'delta') {
      const result = this.room.doc.merge(statement.delta, this);
      if (result !== 'gap') {
        this.#hasAsked = false;
        this.#theirs?.merge(statement.delta.to);
      } else if (!this.#hasAsked) {
        // Something before this went missing. Saying what we have makes the other side fill it in.
        // Once is enough: if the answer does not fit either, asking at once would go on forever.
        this.#hasAsked = true;
        this.probe();
      }
    } else {
      const { replica, state } = statement.presence;
      if (state === null) this.replicas.delete(replica);
      else this.replicas.add(replica);
      this.room.hearPresence(statement.presence, this);
    }
  }

  /** Says what we have. Both sides do this on meeting, and each answers with what the other lacks. */
  probe(): void {
    this.post({ type: 'have', vector: this.room.doc.vector });
  }

  heartbeat(): void {
    if (this.isWaiting()) return;
    this.#hasAsked = false;
    this.probe();
  }

  mark(entities: ReadonlySet<string>): void {
    for (const id of entities) this.#changed.add(id);
  }

  flush(): void {
    if (this.#theirs) this.#sendMissing(this.#changed);
  }

  /** Sends the whole document, whatever the other side already has. */
  protected sendEverything(): void {
    this.post({ type: 'delta', delta: this.room.doc.deltaSince(new VersionVector()) });
    this.#theirs?.merge(this.room.doc.vector);
    this.#changed.clear();
  }

  #sendMissing(among?: ReadonlySet<string>): void {
    const { doc } = this.room;
    const theirs = this.#theirs as VersionVector;
    if (!theirs.dominates(doc.vector)) {
      this.post({ type: 'delta', delta: doc.deltaSince(theirs, among) });
      // Assume it arrives. If it does not, the next delta or heartbeat brings the gap to light.
      theirs.merge(doc.vector);
    }
    this.#changed.clear();
  }
}

/** A conversation in plain bytes, for places that may read it: another tab, or a direct connection. */
export class ByteConnection extends Connection {
  readonly #send: (bytes: Uint8Array<ArrayBuffer>) => void;
  readonly #parts: Parts;

  constructor(room: Room, send: (bytes: Uint8Array<ArrayBuffer>) => void, partSize?: number) {
    super(room);
    this.#send = send;
    this.#parts = new Parts(partSize);
  }

  post(statement: Statement): void {
    const bytes = encodeMessage(statement);
    if (this.#parts.fits(bytes)) {
      this.#send(bytes);
      return;
    }
    for (const part of this.#parts.split(bytes)) {
      this.#send(encodeMessage({ type: 'part', ...part }));
    }
  }

  /** Throws if the bytes are not a valid message. The document is left untouched when it does. */
  receive(bytes: Uint8Array): void {
    const message: Message = decodeMessage(bytes);
    if (message.type !== 'part') {
      this.hear(message);
      return;
    }
    const whole = this.#parts.add(message);
    if (!whole) return;
    if (whole[0] === PART_TYPE) throw new Error('A part cannot hold another part');
    this.receive(whole);
  }

  protected override isWaiting(): boolean {
    return this.#parts.isWaiting();
  }
}
