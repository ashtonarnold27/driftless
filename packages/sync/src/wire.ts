import {
  ByteReader,
  ByteWriter,
  type Delta,
  decodeDelta,
  encodeDelta,
  MAX_REPLICA,
  type ReplicaId,
  readVector,
  type VersionVector,
  writeVector,
} from '@driftless/crdt';

/**
 * Everything two copies of a board ever say to each other. There are only four kinds of message,
 * and the same four are used between tabs, to a relay, and between the two halves of the lab.
 */
export type Message =
  /** "This is everything I have." The other side answers with whatever is missing. */
  | { readonly type: 'have'; readonly vector: VersionVector }
  | { readonly type: 'delta'; readonly delta: Delta }
  | { readonly type: 'presence'; readonly presence: PresenceUpdate }
  /** A piece of a message that was too long to send in one go. */
  | ({ readonly type: 'part' } & Part);

export interface Part {
  /** The same for every piece of one message. */
  readonly message: number;
  readonly index: number;
  readonly count: number;
  readonly bytes: Uint8Array;
}

/** Who is here and what they are pointing at. Never stored, and never part of the document. */
export interface PresenceUpdate {
  readonly replica: ReplicaId;
  /** Rises with each update, so a copy that took a longer route is recognised as old. */
  readonly clock: number;
  /** Null means that this person has left. */
  readonly state: unknown;
}

const TYPE = { have: 1, delta: 2, presence: 3, part: 4 } as const;
const MAX_PRESENCE = 4096;
/** The longest message sent whole. Small enough that a cursor never waits long behind a picture. */
export const PART_SIZE = 256 * 1024;
export const PART_TYPE = TYPE.part;
const MAX_PARTS = 256;

export function encodeMessage(message: Message): Uint8Array<ArrayBuffer> {
  const out = new ByteWriter();
  out.byte(TYPE[message.type]);
  if (message.type === 'have') {
    writeVector(out, message.vector);
  } else if (message.type === 'delta') {
    out.raw(encodeDelta(message.delta));
  } else if (message.type === 'part') {
    out.uint(message.message);
    out.uint(message.index);
    out.uint(message.count);
    out.raw(message.bytes);
  } else {
    out.uint(message.presence.replica);
    out.uint(message.presence.clock);
    out.string(JSON.stringify(message.presence.state));
  }
  return out.finish();
}

/** Whether a message brings anything that has to be stored, without reading all of it. */
export function carriesChanges(bytes: Uint8Array): boolean {
  return bytes[0] === TYPE.delta || bytes[0] === TYPE.part;
}

export function decodeMessage(bytes: Uint8Array): Message {
  const input = new ByteReader(bytes);
  const type = input.byte();
  if (type === TYPE.have) return { type: 'have', vector: readVector(input) };
  if (type === TYPE.delta) return { type: 'delta', delta: decodeDelta(input.rest()) };
  if (type === TYPE.presence) {
    if (bytes.length > MAX_PRESENCE) throw new Error('Presence is too large');
    const replica = input.uint();
    if (replica === 0 || replica > MAX_REPLICA) throw new Error('Replica id out of range');
    return {
      type: 'presence',
      presence: { replica, clock: input.uint(), state: JSON.parse(input.string()) },
    };
  }
  if (type === TYPE.part) {
    const [message, index, count] = [input.uint(), input.uint(), input.uint()];
    if (count > MAX_PARTS || index >= count) throw new Error('Part out of range');
    if (input.remaining > PART_SIZE) throw new Error('Part is too long');
    return { type: 'part', message, index, count, bytes: input.rest() };
  }
  throw new Error(`Unknown message type ${type}`);
}
