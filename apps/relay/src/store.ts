import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const LENGTH = 4;

/** What a relay needs from wherever it keeps its boards. */
export interface Store {
  read(board: string): Promise<{ records: Uint8Array[]; isWhole: boolean }>;
  append(board: string, records: readonly Uint8Array[]): Promise<void>;
  replace(board: string, records: readonly Uint8Array[]): Promise<void>;
}

/**
 * Keeps one file for each board: records one after another, each with its length in front. New ones go
 * on the end, so saving a change costs the same however large the board is.
 */
export class FileStore implements Store {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  /** `isWhole` is false when a crash cut the last record short. Everything before it is returned. */
  async read(board: string): Promise<{ records: Uint8Array[]; isWhole: boolean }> {
    let file: Buffer;
    try {
      file = await readFile(this.#path(board));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { records: [], isWhole: true };
      throw error;
    }
    const records: Uint8Array[] = [];
    let at = 0;
    while (at + LENGTH <= file.length) {
      const end = at + LENGTH + file.readUInt32LE(at);
      if (end > file.length) break;
      records.push(file.subarray(at + LENGTH, end));
      at = end;
    }
    return { records, isWhole: at === file.length };
  }

  async append(board: string, records: readonly Uint8Array[]): Promise<void> {
    await mkdir(this.#folder, { recursive: true });
    await appendFile(this.#path(board), frame(records));
  }

  async replace(board: string, records: readonly Uint8Array[]): Promise<void> {
    await mkdir(this.#folder, { recursive: true });
    // A rename either happens or does not, so a crash cannot leave half a board behind.
    const draft = `${this.#path(board)}.new`;
    await writeFile(draft, frame(records));
    await rename(draft, this.#path(board));
  }

  #path(board: string): string {
    if (!isBoardAddress(board)) throw new Error('Not a board');
    return join(this.#folder, `${board}.sealed`);
  }
}

function frame(records: readonly Uint8Array[]): Buffer {
  return Buffer.concat(
    records.flatMap((record) => {
      const length = Buffer.alloc(LENGTH);
      length.writeUInt32LE(record.length);
      return [length, record];
    }),
  );
}

/** Also what stops a request from naming a path outside the folder. */
export function isBoardAddress(address: string): boolean {
  return /^[\w-]{8,64}$/.test(address);
}
