import { Doc, decodeDelta, encodeDelta, VersionVector } from '@driftless/crdt';
import { Room } from '@driftless/sync';
import type { FileStore } from './store.ts';

export interface HubOptions {
  readonly store: FileStore;
  /** How long to wait after a change before writing it down. */
  readonly saveDelay?: number;
  /** How long an empty board stays in memory, in case somebody only reloaded the page. */
  readonly lingerDelay?: number;
  readonly maxBoardBytes?: number;
  readonly log?: (message: string) => void;
}

/** One board with people on it. */
export class HostedBoard {
  readonly room: Room;
  readonly id: string;
  people = 0;
  isFull = false;
  readonly #hub: Required<HubOptions>;
  #timer: NodeJS.Timeout | null = null;
  #work: Promise<void> = Promise.resolve();
  #savedAs = new VersionVector();

  constructor(id: string, saved: Uint8Array | null, hub: Required<HubOptions>) {
    this.id = id;
    this.#hub = hub;
    const doc = new Doc();
    if (saved) doc.merge(decodeDelta(saved));
    this.#savedAs = doc.vector;
    // Changes that arrive in the same few milliseconds go out to everyone as one message.
    this.room = new Room(doc, { schedule: (flush) => setTimeout(flush, 15) });
    doc.onChange(() => {
      this.#timer ??= setTimeout(() => void this.save(), hub.saveDelay);
    });
  }

  save(): Promise<void> {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#work = this.#work.then(async () => {
      const { doc } = this.room;
      const { vector } = doc;
      if (this.#savedAs.dominates(vector)) return;
      const bytes = encodeDelta(doc.deltaSince(new VersionVector()));
      this.isFull = bytes.length > this.#hub.maxBoardBytes;
      try {
        await this.#hub.store.write(this.id, bytes);
        this.#savedAs = vector;
      } catch (error) {
        // Everyone on the board still has a copy, so this is worth reporting but not worth stopping for.
        this.#hub.log(`Could not save ${this.id}: ${error}`);
      }
    });
    return this.#work;
  }
}

/** The boards in memory. A board is loaded when the first person arrives and let go after the last leaves. */
export class Hub {
  readonly #options: Required<HubOptions>;
  readonly #boards = new Map<string, Promise<HostedBoard>>();
  readonly #lingering = new Map<string, NodeJS.Timeout>();

  constructor(options: HubOptions) {
    this.#options = {
      saveDelay: 1500,
      lingerDelay: 30_000,
      maxBoardBytes: 32 * 1024 * 1024,
      log: console.error,
      ...options,
    };
  }

  get size(): number {
    return this.#boards.size;
  }

  async join(id: string): Promise<HostedBoard> {
    clearTimeout(this.#lingering.get(id));
    this.#lingering.delete(id);
    let loading = this.#boards.get(id);
    if (!loading) {
      loading = this.#options.store
        .read(id)
        .then((saved) => new HostedBoard(id, saved, this.#options));
      this.#boards.set(id, loading);
      loading.catch(() => this.#boards.delete(id));
    }
    const board = await loading;
    board.people++;
    // It may have been let go while it was still loading.
    clearTimeout(this.#lingering.get(id));
    this.#lingering.delete(id);
    return board;
  }

  leave(board: HostedBoard): void {
    board.people--;
    if (board.people > 0) return;
    const timer = setTimeout(async () => {
      await board.save();
      // Somebody may have come back during the save.
      if (board.people > 0) return;
      this.#lingering.delete(board.id);
      this.#boards.delete(board.id);
    }, this.#options.lingerDelay);
    this.#lingering.set(board.id, timer);
  }

  async heartbeat(): Promise<void> {
    for (const board of this.#boards.values()) (await board).room.heartbeat();
  }

  async close(): Promise<void> {
    for (const timer of this.#lingering.values()) clearTimeout(timer);
    this.#lingering.clear();
    await Promise.all([...this.#boards.values()].map(async (board) => (await board).save()));
    this.#boards.clear();
  }
}
