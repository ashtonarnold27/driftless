import {
  ByteReader,
  ByteWriter,
  MAX_CLOCK,
  readVector,
  VersionVector,
  writeVector,
} from '@driftless/crdt';
import type { Part } from './parts.ts';
import { readPart, writePart } from './wire.ts';

/**
 * What a copy and a relay say to each other. A `box` is encrypted, and only people with the link to
 * the board can open it. What is outside the boxes is all that a relay needs to do its work, and all
 * that it ever learns.
 */
export type Frame =
  | { readonly type: 'have'; readonly vector: VersionVector }
  /** A sealed delta. The relay keeps it, and sends it to whoever does not have it yet. */
  | ({ readonly type: 'write' } & SealedWrite)
  /** A sealed cursor. The relay passes it on and forgets it. Only the relay fills in the member. */
  | { readonly type: 'signal'; readonly member: number; readonly box: Uint8Array }
  /** Somebody has come in and does not know yet who is here. */
  | { readonly type: 'joined' }
  | { readonly type: 'left'; readonly member: number }
  /** A request from the relay for one write that takes the place of all those it keeps. */
  | { readonly type: 'summarize' }
  | ({ readonly type: 'part' } & Part);

export interface SealedWrite {
  /** Like those of a delta: whoever has everything in `base` will have everything in `to`. */
  readonly base: VersionVector;
  readonly to: VersionVector;
  readonly box: Uint8Array;
}

const TYPE = {
  have: 1,
  write: 2,
  signal: 3,
  part: 4,
  joined: 5,
  left: 6,
  summarize: 7,
} as const;

const MAX_SIGNAL = 5000;

export function encodeFrame(frame: Frame): Uint8Array<ArrayBuffer> {
  const out = new ByteWriter();
  out.byte(TYPE[frame.type]);
  if (frame.type === 'have') {
    writeVector(out, frame.vector);
  } else if (frame.type === 'write') {
    out.raw(encodeRange(frame));
    out.raw(frame.box);
  } else if (frame.type === 'signal') {
    out.uint(frame.member);
    out.raw(frame.box);
  } else if (frame.type === 'left') {
    out.uint(frame.member);
  } else if (frame.type === 'part') {
    writePart(out, frame);
  }
  return out.finish();
}

export function decodeFrame(bytes: Uint8Array): Frame {
  const input = new ByteReader(bytes);
  const type = input.byte();
  if (type === TYPE.have) return { type: 'have', vector: readVector(input) };
  if (type === TYPE.write) return { type: 'write', ...readRange(input), box: input.rest() };
  if (type === TYPE.signal) {
    if (bytes.length > MAX_SIGNAL) throw new Error('Signal is too large');
    return { type: 'signal', member: input.uint(), box: input.rest() };
  }
  if (type === TYPE.part) return { type: 'part', ...readPart(input) };
  if (type === TYPE.joined) return { type: 'joined' };
  if (type === TYPE.left) return { type: 'left', member: input.uint() };
  if (type === TYPE.summarize) return { type: 'summarize' };
  throw new Error(`Unknown frame type ${type}`);
}

/** The part of a write that is not secret. The box is bound to it, so a relay cannot change it. */
export function encodeRange({ base, to }: Pick<SealedWrite, 'base' | 'to'>): Uint8Array {
  const out = new ByteWriter();
  // In a fixed order, so that everyone who writes down the same range gets the same bytes.
  writeVector(out, new VersionVector(sorted([...base.entries()])));
  // Only what moved, since the rest is the same as in `base`.
  writeVector(out, new VersionVector(sorted(advanced(base, to))));
  return out.finish();
}

const sorted = (entries: [number, number][]) => entries.sort(([a], [b]) => a - b);

function readRange(input: ByteReader): Pick<SealedWrite, 'base' | 'to'> {
  const base = readVector(input);
  const to = base.clone();
  to.merge(readVector(input));
  for (const [, clock] of to.entries()) {
    if (clock > MAX_CLOCK) throw new Error('Clock out of range');
  }
  return { base, to };
}

/** The entries of `to` that are ahead of `base`. */
export function advanced(base: VersionVector, to: VersionVector): [number, number][] {
  return [...to.entries()].filter(([replica, clock]) => clock > base.get(replica));
}
