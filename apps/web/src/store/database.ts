/** The few IndexedDB calls the app needs, as promises. */

const NAME = 'driftless';
const VERSION = 2;

export interface BoardRecord {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** Whether this board talks to the relay. Until somebody shares it, a board stays on the device. */
  readonly shared: boolean;
  readonly thumbnail: Blob | null;
}

export interface DeltaRecord {
  readonly board: string;
  readonly bytes: Uint8Array;
}

/** What changed on a board between one moment and the next. */
export interface StepRecord extends DeltaRecord {
  readonly at: number;
}

export class Database {
  readonly #db: IDBDatabase;
  readonly #listeners = new Set<() => void>();

  private constructor(db: IDBDatabase) {
    this.#db = db;
  }

  static open(factory: IDBFactory = indexedDB): Promise<Database> {
    return new Promise((resolve, reject) => {
      const request = factory.open(NAME, VERSION);
      request.onupgradeneeded = ({ oldVersion }) => {
        const db = request.result;
        if (oldVersion < 1) {
          db.createObjectStore('boards', { keyPath: 'id' });
          db.createObjectStore('deltas', { autoIncrement: true }).createIndex('board', 'board');
        }
        if (oldVersion < 2) {
          db.createObjectStore('steps', { autoIncrement: true }).createIndex('board', 'board');
        }
      };
      request.onsuccess = () => {
        // Another tab with a newer version of the app needs this one to let go.
        request.result.onversionchange = () => request.result.close();
        resolve(new Database(request.result));
      };
      request.onerror = () => reject(request.error);
    });
  }

  /** Called after the list of boards changes in this tab. */
  onBoardsChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  boards(): Promise<BoardRecord[]> {
    return this.#run(['boards'], 'readonly', (tx) => tx.objectStore('boards').getAll());
  }

  board(id: string): Promise<BoardRecord | undefined> {
    return this.#run(['boards'], 'readonly', (tx) => tx.objectStore('boards').get(id));
  }

  /** Changes part of a record, creating it if need be. */
  async updateBoard(id: string, change: Partial<BoardRecord>): Promise<void> {
    await this.#run(['boards'], 'readwrite', (tx) => {
      const store = tx.objectStore('boards');
      const read = store.get(id);
      read.onsuccess = () => {
        const now = Date.now();
        const blank = {
          id,
          name: '',
          createdAt: now,
          updatedAt: now,
          shared: false,
          thumbnail: null,
        };
        store.put({ ...blank, ...read.result, ...change });
      };
      return read;
    });
    this.#notify();
  }

  async deleteBoard(id: string): Promise<void> {
    await this.#run(['boards', 'deltas', 'steps'], 'readwrite', (tx) => {
      for (const name of ['deltas', 'steps']) {
        const cursor = tx.objectStore(name).index('board').openKeyCursor(id);
        cursor.onsuccess = () => {
          if (!cursor.result) return;
          tx.objectStore(name).delete(cursor.result.primaryKey);
          cursor.result.continue();
        };
      }
      return tx.objectStore('boards').delete(id);
    });
    this.#notify();
  }

  /**
   * Adds a delta to a board. `whole` is called if there is nothing for it to build on, which happens
   * when another tab has deleted the board, and has to return one that needs nothing before it.
   */
  async appendDelta(
    board: string,
    bytes: Uint8Array,
    whole: () => Uint8Array = () => bytes,
  ): Promise<void> {
    await this.#run(['deltas'], 'readwrite', (tx) => {
      const store = tx.objectStore('deltas');
      const count = store.index('board').count(board);
      count.onsuccess = () => store.add({ board, bytes: count.result > 0 ? bytes : whole() });
      return count;
    });
  }

  async deltas(board: string): Promise<Uint8Array[]> {
    const rows = await this.#run<DeltaRecord[]>(['deltas'], 'readonly', (tx) =>
      tx.objectStore('deltas').index('board').getAll(board),
    );
    return rows.map(({ bytes }) => bytes);
  }

  /**
   * Replaces every delta of a board with one that holds the same writes. `combine` has to be
   * synchronous: reading and replacing then happen in one transaction, and nothing that another tab
   * appends can slip in between and be lost.
   */
  async compact(board: string, combine: (rows: Uint8Array[]) => Uint8Array): Promise<void> {
    await this.#run(['deltas'], 'readwrite', (tx) => {
      const store = tx.objectStore('deltas');
      const keys = store.index('board').getAllKeys(board);
      const rows = store.index('board').getAll(board);
      rows.onsuccess = () => {
        if (rows.result.length < 2) return;
        store.add({ board, bytes: combine(rows.result.map(({ bytes }: DeltaRecord) => bytes)) });
        for (const key of keys.result) store.delete(key);
      };
      return rows;
    });
  }

  steps(board: string): Promise<StepRecord[]> {
    return this.#run(['steps'], 'readonly', (tx) =>
      tx.objectStore('steps').index('board').getAll(board),
    );
  }

  async appendStep(step: StepRecord): Promise<void> {
    await this.#run(['steps'], 'readwrite', (tx) => tx.objectStore('steps').add(step));
  }

  /** Replaces the past of a board. As with `compact`, `change` has to be synchronous. */
  async rewriteSteps(board: string, change: (steps: StepRecord[]) => StepRecord[]): Promise<void> {
    await this.#run(['steps'], 'readwrite', (tx) => {
      const store = tx.objectStore('steps');
      const keys = store.index('board').getAllKeys(board);
      const rows = store.index('board').getAll(board);
      rows.onsuccess = () => {
        const next = change(rows.result);
        for (const key of keys.result) store.delete(key);
        for (const step of next) store.add(step);
      };
      return rows;
    });
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  #run<T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => IDBRequest<T>,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const tx = this.#db.transaction(stores, mode);
      const request = work(tx);
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('The transaction was cancelled'));
    });
  }
}
