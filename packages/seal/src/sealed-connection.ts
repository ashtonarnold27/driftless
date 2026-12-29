import {
  type Delta,
  decodeDelta,
  encodeDelta,
  type ReplicaId,
  VersionVector,
} from '@driftless/crdt';
import {
  advanced,
  Connection,
  decodeFrame,
  decodeMessage,
  encodeFrame,
  encodeMessage,
  encodeRange,
  type Frame,
  Parts,
  type Room,
  type SealedWrite,
  type Statement,
} from '@driftless/sync';
import { open, seal } from './box.ts';

const SIGNAL = new TextEncoder().encode('signal');

/**
 * A conversation with everybody else on the board, by way of a relay that cannot read it.
 *
 * For the document, the relay plays the part of one other copy: it says what it has and is sent what
 * it lacks. For presence it is only a wire, so this keeps track of who came in through it.
 */
export class SealedConnection extends Connection {
  readonly #key: Uint8Array;
  readonly #send: (bytes: Uint8Array<ArrayBuffer>) => void;
  readonly #parts = new Parts();
  /** Whose presence each member has passed on. One member may speak for several tabs. */
  readonly #members = new Map<number, Set<ReplicaId>>();
  readonly #clocks = new Map<ReplicaId, number>();
  #unreadable = 0;

  constructor(room: Room, key: Uint8Array, send: (bytes: Uint8Array<ArrayBuffer>) => void) {
    super(room);
    this.#key = key;
    this.#send = send;
  }

  /** How many boxes did not open. More than none means that the relay or a stranger meddled. */
  get unreadable(): number {
    return this.#unreadable;
  }

  post(statement: Statement): void {
    if (statement.type === 'have') {
      this.#sendFrame(statement);
    } else if (statement.type === 'delta') {
      this.#sendFrame({ type: 'write', ...sealDelta(this.#key, statement.delta) });
    } else {
      const box = seal(this.#key, SIGNAL, encodeMessage(statement));
      this.#sendFrame({ type: 'signal', member: 0, box });
    }
  }

  /** Throws if the bytes are not a frame. A box that does not open is counted and ignored. */
  receive(bytes: Uint8Array): void {
    const frame = decodeFrame(bytes);
    if (frame.type === 'have') {
      this.hear(frame);
    } else if (frame.type === 'write') {
      const delta = openDelta(this.#key, frame);
      if (delta) this.hear({ type: 'delta', delta });
      else this.#unreadable++;
    } else if (frame.type === 'signal') {
      this.#hearSignal(frame.member, frame.box);
    } else if (frame.type === 'joined') {
      this.room.introduce(this);
    } else if (frame.type === 'left') {
      this.#forget(frame.member);
    } else if (frame.type === 'summarize') {
      this.sendEverything();
    } else {
      const whole = this.#parts.add(frame);
      if (whole) this.receive(whole);
    }
  }

  protected override isWaiting(): boolean {
    return this.#parts.isWaiting();
  }

  #hearSignal(member: number, box: Uint8Array): void {
    const content = open(this.#key, SIGNAL, box);
    const message = content && decodeMessage(content);
    if (message?.type !== 'presence') {
      this.#unreadable++;
      return;
    }
    const { replica, clock } = message.presence;
    const known = this.#members.get(member) ?? new Set();
    this.#members.set(member, known.add(replica));
    this.#clocks.set(replica, Math.max(clock, this.#clocks.get(replica) ?? 0));
    this.hear(message);
  }

  #forget(member: number): void {
    const known = this.#members.get(member);
    this.#members.delete(member);
    for (const replica of known ?? []) {
      // Two tabs of one person speak for each other, so closing one leaves the other here.
      if ([...this.#members.values()].some((others) => others.has(replica))) continue;
      const clock = this.#clocks.get(replica) ?? 0;
      this.#clocks.delete(replica);
      this.hear({ type: 'presence', presence: { replica, clock, state: null } });
    }
  }

  #sendFrame(frame: Frame): void {
    const bytes = encodeFrame(frame);
    if (this.#parts.fits(bytes)) {
      this.#send(bytes);
      return;
    }
    for (const part of this.#parts.split(bytes)) {
      this.#send(encodeFrame({ type: 'part', ...part }));
    }
  }
}

export function sealDelta(key: Uint8Array, { base, to, entities }: Delta): SealedWrite {
  // The full vectors are outside the box, so inside only the replicas that wrote something matter.
  const moved = advanced(base, to);
  const inside = {
    base: new VersionVector(moved.map(([replica]) => [replica, base.get(replica)])),
    to: new VersionVector(moved),
    entities,
  };
  return { base, to, box: seal(key, encodeRange({ base, to }), encodeDelta(inside)) };
}

export function openDelta(key: Uint8Array, { base, to, box }: SealedWrite): Delta | null {
  const content = open(key, encodeRange({ base, to }), box);
  return content && { base, to, entities: decodeDelta(content).entities };
}
