import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Keeps one file for each board. */
export class FileStore {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  async read(board: string): Promise<Uint8Array | null> {
    try {
      return await readFile(this.#path(board));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async write(board: string, bytes: Uint8Array): Promise<void> {
    await mkdir(this.#folder, { recursive: true });
    // A rename either happens or does not, so a crash cannot leave half a board behind.
    const draft = `${this.#path(board)}.new`;
    await writeFile(draft, bytes);
    await rename(draft, this.#path(board));
  }

  #path(board: string): string {
    if (!isBoardId(board)) throw new Error('Not a board id');
    return join(this.#folder, `${board}.board`);
  }
}

/** Also what stops a request from naming a path outside the folder. */
export function isBoardId(id: string): boolean {
  return /^[\w-]{8,64}$/.test(id);
}
