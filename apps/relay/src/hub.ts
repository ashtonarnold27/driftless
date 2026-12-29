import { type BoardOptions, SealedBoard } from './board.ts';
import type { Store } from './store.ts';

export interface HubOptions extends Partial<Omit<BoardOptions, 'store'>> {
  readonly store: Store;
  /** How long an empty board stays in memory, in case somebody only reloaded the page. */
  readonly lingerDelay?: number;
}

/** The boards in memory. A board is loaded when the first person arrives and let go after the last leaves. */
export class Hub {
  readonly #options: Required<HubOptions>;
  readonly #boards = new Map<string, Promise<SealedBoard>>();
  /** People who are here, or are waiting for their board to load. */
  readonly #guests = new Map<string, number>();
  readonly #lingering = new Map<string, NodeJS.Timeout>();

  constructor(options: HubOptions) {
    this.#options = {
      saveDelay: 250,
      lingerDelay: 30_000,
      maxBoardBytes: 32 * 1024 * 1024,
      tailBytes: 256 * 1024,
      log: console.error,
      ...options,
    };
  }

  get size(): number {
    return this.#boards.size;
  }

  /** Loads a board, and keeps it in memory until `release` has been called as often as this. */
  async open(address: string): Promise<SealedBoard> {
    this.#guests.set(address, (this.#guests.get(address) ?? 0) + 1);
    clearTimeout(this.#lingering.get(address));
    this.#lingering.delete(address);
    let loading = this.#boards.get(address);
    if (!loading) {
      loading = SealedBoard.load(address, this.#options);
      this.#boards.set(address, loading);
    }
    try {
      return await loading;
    } catch (error) {
      this.#boards.delete(address);
      this.#guests.delete(address);
      throw error;
    }
  }

  release(board: SealedBoard): void {
    const left = (this.#guests.get(board.address) ?? 1) - 1;
    if (left > 0) {
      this.#guests.set(board.address, left);
      return;
    }
    this.#guests.delete(board.address);
    this.#linger(board);
  }

  #linger(board: SealedBoard): void {
    const { address } = board;
    const timer = setTimeout(async () => {
      await board.save();
      // During the save somebody may have come back, and perhaps left again and set another timer.
      if (this.#lingering.get(address) !== timer) return;
      // Letting go of the only copy because the disk is full would be a poor trade.
      if (!board.isSaved) return this.#linger(board);
      board.dispose();
      this.#lingering.delete(address);
      this.#boards.delete(address);
    }, this.#options.lingerDelay);
    this.#lingering.set(address, timer);
  }

  async heartbeat(): Promise<void> {
    // A board that fails to load has already been reported to whoever asked for it.
    await this.#each((board) => board.heartbeat());
  }

  async close(): Promise<void> {
    for (const timer of this.#lingering.values()) clearTimeout(timer);
    this.#lingering.clear();
    await this.#each(async (board) => {
      await board.save();
      board.dispose();
    });
    this.#boards.clear();
  }

  async #each(work: (board: SealedBoard) => unknown): Promise<void> {
    await Promise.allSettled([...this.#boards.values()].map(async (board) => work(await board)));
  }
}
