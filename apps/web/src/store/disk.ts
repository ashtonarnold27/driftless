import { Doc, decodeDelta, encodeDelta, VersionVector } from '@driftless/crdt';
import type { Database } from './database.ts';

const SAVE_DELAY = 250;
const COMPACT_AFTER = 60;

/**
 * Keeps a document on disk by treating the disk as one more copy that needs bringing up to date.
 *
 * It remembers which version the disk has, and saves the difference. Every open tab does this for
 * itself, so the same writes are often stored twice. That is harmless, because merging something
 * twice changes nothing, and it means no tab depends on another one having saved.
 */
export class Disk {
  readonly #db: Database;
  readonly #board: string;
  readonly #doc: Doc;
  readonly #onSaved: () => void;
  readonly #stop: () => void;
  readonly #changed = new Set<string>();
  #saved: VersionVector;
  #rows: number;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #work: Promise<void> = Promise.resolve();
  #error: unknown = null;

  private constructor(db: Database, board: string, doc: Doc, rows: number, onSaved: () => void) {
    this.#db = db;
    this.#board = board;
    this.#doc = doc;
    this.#rows = rows;
    this.#onSaved = onSaved;
    this.#saved = doc.vector;
    this.#stop = doc.onChange(({ entities }) => {
      for (const id of entities) this.#changed.add(id);
      this.#timer ??= setTimeout(() => void this.save(), SAVE_DELAY);
    });
  }

  /** Reads a board into an empty document and starts saving it. */
  static async attach(
    db: Database,
    board: string,
    doc: Doc,
    onSaved: () => void = () => {},
  ): Promise<Disk> {
    const rows = await db.deltas(board);
    mergeRows(doc, rows);
    return new Disk(db, board, doc, rows.length, onSaved);
  }

  get isSaved(): boolean {
    return this.#saved.dominates(this.#doc.vector);
  }

  /** The last failure to save, or null. Running out of space is the likely one. */
  get error(): unknown {
    return this.#error;
  }

  save(): Promise<void> {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#work = this.#work.then(() => this.#write());
    return this.#work;
  }

  async close(): Promise<void> {
    this.#stop();
    await this.save();
  }

  async #write(): Promise<void> {
    if (this.isSaved) return;
    const target = this.#doc.vector;
    const changed = [...this.#changed];
    const bytes = encodeDelta(this.#doc.deltaSince(this.#saved, changed));
    this.#changed.clear();
    try {
      await this.#db.appendDelta(this.#board, bytes, () =>
        encodeDelta(this.#doc.deltaSince(new VersionVector())),
      );
      this.#saved = target;
      this.#error = null;
      this.#rows++;
      if (this.#rows > COMPACT_AFTER) {
        await this.#db.compact(this.#board, combineRows);
        this.#rows = 1;
      }
    } catch (error) {
      // Keep the work marked as unsaved, so that the next change tries again with all of it.
      for (const id of changed) this.#changed.add(id);
      this.#error = error;
    }
    this.#onSaved();
  }
}

export function combineRows(rows: Uint8Array[]): Uint8Array {
  const doc = new Doc();
  mergeRows(doc, rows);
  return encodeDelta(doc.deltaSince(new VersionVector()));
}

/**
 * Two tabs append in whatever order they finish, so a row can come before one that it builds on.
 * Going round until nothing more fits puts that right.
 */
function mergeRows(doc: Doc, rows: readonly Uint8Array[]): void {
  let waiting = rows.map(decodeDelta);
  for (let before = -1; before !== waiting.length; ) {
    before = waiting.length;
    waiting = waiting.filter((delta) => doc.merge(delta, 'disk') === 'gap');
  }
}
