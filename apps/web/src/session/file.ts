import {
  ByteReader,
  ByteWriter,
  type Delta,
  type Doc,
  decodeDelta,
  encodeDelta,
  VersionVector,
} from '@driftless/crdt';

/**
 * A board as a file. It holds the replicated state and the board's id, not a picture of it, so
 * opening a copy that somebody edited elsewhere merges their work in instead of replacing yours.
 */
const MAGIC = 'DRIFTLESS1';
export const FILE_EXTENSION = '.driftless';

export function encodeFile(board: string, doc: Doc): Uint8Array<ArrayBuffer> {
  const out = new ByteWriter();
  out.raw(new TextEncoder().encode(MAGIC));
  out.string(board);
  out.raw(encodeDelta(doc.deltaSince(new VersionVector())));
  return out.finish();
}

export function decodeFile(bytes: Uint8Array): { board: string; delta: Delta } {
  const start = new TextDecoder().decode(bytes.slice(0, MAGIC.length));
  if (start !== MAGIC) throw new Error('This is not a Driftless board');
  const input = new ByteReader(bytes.slice(MAGIC.length));
  const board = input.string();
  if (!isBoardId(board)) throw new Error('This board file is damaged');
  return { board, delta: decodeDelta(input.rest()) };
}

/** Anyone who has the link can join, so an id has to be impossible to guess: 128 random bits. */
export function newBoardId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export function isBoardId(id: string): boolean {
  return /^[\w-]{8,64}$/.test(id);
}
