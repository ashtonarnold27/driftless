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
 * Everything two copies of a board ever say to each other. There are only three kinds of message,
 * and the same three are used between tabs, to a relay, and between the two halves of the lab.
 */
export type Message =
  /** "This is everything I have." The other side answers with whatever is missing. */
  | { readonly type: 'have'; readonly vector: VersionVector; readonly wantsReply: boolean }
  | { readonly type: 'delta'; readonly delta: Delta }
  | { readonly type: 'presence'; readonly presence: PresenceUpdate };

/** Who is here and what they are pointing at. Never stored, and never part of the document. */
export interface PresenceUpdate {
  readonly replica: ReplicaId;
  /** Rises with each update, so a copy that took a longer route is recognised as old. */
  readonly clock: number;
  /** Null means that this person has left. */
  readonly state: unknown;
}

const TYPE = { have: 1, delta: 2, presence: 3 } as const;
const MAX_PRESENCE = 4096;

export function encodeMessage(message: Message): Uint8Array<ArrayBuffer> {
  const out = new ByteWriter();
  out.byte(TYPE[message.type]);
  if (message.type === 'have') {
    out.byte(message.wantsReply ? 1 : 0);
    writeVector(out, message.vector);
  } else if (message.type === 'delta') {
    out.raw(encodeDelta(message.delta));
  } else {
    out.uint(message.presence.replica);
    out.uint(message.presence.clock);
    out.string(JSON.stringify(message.presence.state));
  }
  return out.finish();
}

export function decodeMessage(bytes: Uint8Array): Message {
  const input = new ByteReader(bytes);
  const type = input.byte();
  if (type === TYPE.have) {
    const wantsReply = input.byte() === 1;
    return { type: 'have', wantsReply, vector: readVector(input) };
  }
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
  throw new Error(`Unknown message type ${type}`);
}
