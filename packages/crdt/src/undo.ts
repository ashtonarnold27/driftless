import { type Stamp, stampKey } from './clock.ts';
import type { Change, Doc, Edit } from './doc.ts';

type SetEdit = Extract<Edit, { type: 'set' }>;

/**
 * Undo for one person on a board that other people are also editing.
 *
 * It reverses this replica's own writes and leaves everyone else's alone. If somebody has since
 * overwritten a field, undo skips that field, because putting the old value back would silently
 * discard their work.
 *
 * Undoing is itself a write, with a new stamp. `#sameAs` remembers which earlier write each of those
 * stands in for, so that a second undo still recognises what the first one put back.
 */
export class UndoManager {
  readonly #doc: Doc;
  readonly #origin: unknown;
  readonly #limit: number;
  readonly #listeners = new Set<() => void>();
  readonly #sameAs = new Map<string, string>();
  /** Where a deleted character lives now that an undo has typed it again. */
  readonly #retyped = new Map<string, Stamp>();
  readonly #stop: () => void;
  #undo: Edit[][] = [];
  #redo: Edit[][] = [];
  #group: EditGroup | null = null;

  constructor(doc: Doc, { origin = 'local' as unknown, limit = 500 } = {}) {
    this.#doc = doc;
    this.#origin = origin;
    this.#limit = limit;
    this.#stop = doc.onChange((change) => this.#capture(change));
  }

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Everything written until `endGroup` is undone in one go. A drag is one group. */
  beginGroup(): void {
    this.endGroup();
    this.#group = new EditGroup();
  }

  endGroup(): void {
    const group = this.#group;
    this.#group = null;
    if (group && group.edits.length > 0) this.#push(group.edits);
  }

  /** Reverses the open group and forgets it, as if the gesture had never begun. */
  cancelGroup(): void {
    const group = this.#group;
    this.#group = null;
    if (group) this.#reverse(group.edits);
  }

  undo(): boolean {
    return this.#step(this.#undo, this.#redo);
  }

  redo(): boolean {
    return this.#step(this.#redo, this.#undo);
  }

  /** Forgets every step, so that what is there now becomes the starting point. */
  clear(): void {
    this.endGroup();
    this.#undo = [];
    this.#redo = [];
    this.#notify();
  }

  dispose(): void {
    this.#stop();
    this.#listeners.clear();
  }

  #capture({ origin, edits }: Change): void {
    if (origin !== this.#origin || edits.length === 0) return;
    const group = this.#group ?? new EditGroup();
    for (const edit of edits) group.add(edit);
    if (group !== this.#group) this.#push(group.edits);
  }

  #push(item: Edit[]): void {
    this.#undo.push(item);
    if (this.#undo.length > this.#limit) this.#undo.shift();
    this.#redo = [];
    this.#notify();
  }

  #step(from: Edit[][], to: Edit[][]): boolean {
    this.endGroup();
    // An item whose every edit has been overwritten by others changes nothing, so try the next one.
    for (let item = from.pop(); item; item = from.pop()) {
      const reversed = this.#reverse(item);
      if (reversed.length === 0) continue;
      to.push(reversed);
      this.#notify();
      return true;
    }
    this.#notify();
    return false;
  }

  /** Applies the opposite of each edit, last one first, and returns what would reverse that. */
  #reverse(item: Edit[]): Edit[] {
    const written: Edit[] = [];
    const stop = this.#doc.onChange((change) => {
      if (change.origin === this) written.push(...change.edits);
    });
    this.#doc.transact(() => {
      for (const edit of [...item].reverse()) {
        if (edit.type === 'set') this.#reverseSet(edit);
        else if (edit.type === 'insert') {
          const stamps = edit.chars.map(({ stamp }) => this.#current(stamp));
          this.#doc.removeChars(edit.id, edit.key, stamps);
        } else {
          for (const { stamp, char } of edit.chars) {
            const place = this.#current(stamp);
            const [copy] = this.#doc.insertTextBeside(edit.id, edit.key, place, char);
            if (copy) this.#retyped.set(stampKey(place), copy);
          }
        }
      }
    }, this);
    stop();
    return written;
  }

  #reverseSet({ id, key, before, after }: SetEdit): void {
    const current = this.#doc.register(id, key);
    if (!current || this.#identity(current.stamp) !== this.#identity(after.stamp)) return;
    this.#doc.set(id, key, before?.value);
    const written = this.#doc.register(id, key);
    if (written && before) this.#sameAs.set(stampKey(written.stamp), this.#identity(before.stamp));
  }

  #identity(stamp: Stamp): string {
    const key = stampKey(stamp);
    return this.#sameAs.get(key) ?? key;
  }

  #current(stamp: Stamp): Stamp {
    let current = stamp;
    for (let next = this.#retyped.get(stampKey(current)); next; ) {
      current = next;
      next = this.#retyped.get(stampKey(current));
    }
    return current;
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}

/** Edits that are undone together. Repeated writes to one field fold into a single step. */
class EditGroup {
  readonly edits: Edit[] = [];
  readonly #places = new Map<string, number>();

  add(edit: Edit): void {
    if (edit.type === 'set') {
      const field = `${edit.id}\n${edit.key}`;
      const place = this.#places.get(field);
      if (place !== undefined) {
        this.edits[place] = { ...(this.edits[place] as SetEdit), after: edit.after };
        return;
      }
      this.#places.set(field, this.edits.length);
    }
    this.edits.push(edit);
  }
}
