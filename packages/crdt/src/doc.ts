import {
  compareStamps,
  MAX_CLOCK,
  type ReplicaId,
  randomReplicaId,
  type Stamp,
  StampRanges,
  VersionVector,
} from './clock.ts';
import type { Delta, EntityDelta, RegisterDelta, TextDelta } from './delta.ts';
import { type Letter, TextSequence } from './text.ts';
import { sameValue, type Value } from './value.ts';

export interface Register {
  readonly value: Value | undefined;
  readonly stamp: Stamp;
}

export interface Entity {
  readonly id: string;
  readonly registers: Map<string, Register>;
  readonly texts: Map<string, TextSequence>;
}

/** What one local write did, in enough detail to reverse it. */
export type Edit =
  | {
      readonly type: 'set';
      readonly id: string;
      readonly key: string;
      readonly before: Register | undefined;
      readonly after: Register;
    }
  | {
      readonly type: 'insert' | 'remove';
      readonly id: string;
      readonly key: string;
      readonly chars: readonly Letter[];
    };

export interface Change {
  readonly entities: ReadonlySet<string>;
  /** Whatever was passed to `transact` or `merge`, so a listener can recognise its own work. */
  readonly origin: unknown;
  /** Empty when the change came from another replica. */
  readonly edits: readonly Edit[];
}

/** `gap` means the delta builds on writes that this replica does not have yet. */
export type MergeResult = 'applied' | 'known' | 'gap';

/**
 * A replicated document: named entities that hold last-writer-wins registers and shared text.
 *
 * There is no operation log. Each register keeps only its winning write and that write's stamp, and
 * comparing stamps with a version vector is enough to work out what another replica is missing.
 */
export class Doc {
  readonly replica: ReplicaId;
  readonly #entities = new Map<string, Entity>();
  readonly #vector = new VersionVector();
  readonly #listeners = new Set<(change: Change) => void>();
  #clock = 0;
  #open: { entities: Set<string>; edits: Edit[] } | null = null;

  constructor(replica: ReplicaId = randomReplicaId()) {
    this.replica = replica;
  }

  /** A copy. The live vector changes under anyone who keeps it. */
  get vector(): VersionVector {
    return this.#vector.clone();
  }

  get entities(): ReadonlyMap<string, Entity> {
    return this.#entities;
  }

  onChange(listener: (change: Change) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Groups writes so that listeners, and every other replica, see all of them or none. */
  transact<T>(work: () => T, origin: unknown = 'local'): T {
    if (this.#open) return work();
    const open = { entities: new Set<string>(), edits: [] as Edit[] };
    this.#open = open;
    try {
      return work();
    } finally {
      this.#open = null;
      if (open.entities.size > 0) this.#emit({ ...open, origin });
    }
  }

  register(id: string, key: string): Register | undefined {
    return this.#entities.get(id)?.registers.get(key);
  }

  get(id: string, key: string): Value | undefined {
    return this.register(id, key)?.value;
  }

  text(id: string, key: string): TextSequence | undefined {
    return this.#entities.get(id)?.texts.get(key);
  }

  /** Writes a field. Passing undefined clears it. */
  set(id: string, key: string, value: Value | undefined): void {
    this.transact(() => {
      const before = this.register(id, key);
      if (sameValue(before?.value, value)) return;
      const after = { value, stamp: this.#mint() };
      this.#entity(id).registers.set(key, after);
      this.#record({ type: 'set', id, key, before, after });
    });
  }

  insertText(id: string, key: string, offset: number, content: string): void {
    this.#insert(id, key, (text) => text.insert(offset, content.toWellFormed(), this.#mint));
  }

  /** Inserts next to a character that may since have been deleted. Used to undo deletions. */
  insertTextBeside(id: string, key: string, beside: Stamp, content: string): Stamp[] {
    const letters = this.#insert(id, key, (text) =>
      text.insertBeside(beside, content.toWellFormed(), this.#mint),
    );
    return letters.map(({ stamp }) => stamp);
  }

  removeText(id: string, key: string, offset: number, length: number): void {
    this.#remove(id, key, this.text(id, key)?.letters(offset, length) ?? []);
  }

  removeChars(id: string, key: string, stamps: readonly Stamp[]): void {
    const text = this.text(id, key);
    const letters: Letter[] = [];
    for (const stamp of stamps) {
      const char = text?.char(stamp);
      if (char != null) letters.push({ stamp, char });
    }
    this.#remove(id, key, letters);
  }

  #remove(id: string, key: string, chars: readonly Letter[]): void {
    const text = this.text(id, key);
    if (!text || chars.length === 0) return;
    this.transact(() => {
      for (let start = 0; start < chars.length; ) {
        // Neighbours in the text are mostly neighbours in somebody's count too, and go together.
        const target = (chars[start] as Letter).stamp;
        let length = 1;
        while (isAt(chars[start + length]?.stamp, target, length)) length++;
        text.remove({ target, stamp: this.#mint(length), length });
        start += length;
      }
      this.#record({ type: 'remove', id, key, chars });
    });
  }

  /**
   * Everything this replica has that `since` lacks. `among` narrows the search to entities known to
   * have changed, which spares a scan of the whole document on every frame of a drag.
   */
  deltaSince(since: VersionVector, among?: Iterable<string>): Delta {
    const entities: EntityDelta[] = [];
    for (const id of among ?? this.#entities.keys()) {
      const entity = this.#entities.get(id);
      const delta = entity && entityDelta(entity, since);
      if (delta) entities.push(delta);
    }
    return { base: since.clone(), to: this.vector, entities };
  }

  merge(delta: Delta, origin: unknown = 'remote'): MergeResult {
    if (this.#open) throw new Error('Cannot merge in the middle of a local transaction');
    if (this.#vector.dominates(delta.to)) return 'known';
    if (!this.#vector.dominates(delta.base)) return 'gap';
    this.#validate(delta);

    const entities = new Set<string>();
    for (const incoming of delta.entities) {
      if (this.#mergeEntity(incoming)) entities.add(incoming.id);
    }
    this.#vector.merge(delta.to);
    for (const [, clock] of delta.to.entries()) this.#clock = Math.max(this.#clock, clock);
    // Sent even when nothing visible changed: the vector moved, and links forward that too.
    this.#emit({ entities, origin, edits: [] });
    return 'applied';
  }

  #mergeEntity(incoming: EntityDelta): boolean {
    const entity = this.#entity(incoming.id);
    let changed = false;
    for (const { key, value, stamp } of incoming.registers) {
      const current = entity.registers.get(key);
      if (current && compareStamps(current.stamp, stamp) >= 0) continue;
      entity.registers.set(key, { value, stamp });
      changed = true;
    }
    for (const { key, inserts, removes } of incoming.texts) {
      const text = this.#sequence(entity, key);
      for (const insert of inserts) text.integrate(insert);
      for (const remove of removes) text.remove(remove);
      changed = true;
    }
    return changed;
  }

  /** Refuses a malformed delta before any of it is applied, so a bad peer cannot half-write one. */
  #validate(delta: Delta): void {
    for (const [, clock] of delta.to.entries()) {
      if (clock > MAX_CLOCK) throw new Error('Clock out of range');
    }
    const check = ({ clock, replica }: Stamp, length = 1) => {
      if (length < 1) throw new Error('Delta holds an empty run');
      // Counting starts at one. Everyone seems to have seen a zero, so it would never be passed on.
      if (clock < 1) throw new Error('Delta holds a write without a number');
      if (!delta.to.includes({ clock: clock + length - 1, replica })) {
        throw new Error('Delta holds a write outside its own range');
      }
    };
    for (const { id, registers, texts } of delta.entities) {
      for (const { stamp } of registers) check(stamp);
      for (const { key, inserts, removes } of texts) {
        const existing = this.text(id, key);
        const arriving = new StampRanges();
        const isKnown = (stamp: Stamp) => arriving.has(stamp) || existing?.has(stamp) === true;
        for (const { stamp, parent, side, length } of inserts) {
          check(stamp, length);
          if (parent ? !isKnown(parent) : side === 'left') {
            throw new Error('Delta holds an orphaned character');
          }
          // Passing characters on relies on this. See `changesSince`.
          if (parent && parent.clock >= stamp.clock) {
            throw new Error('Delta holds a character older than the one it hangs from');
          }
          arriving.add(stamp, length);
        }
        for (const { target, stamp, length } of removes) {
          check(stamp, length);
          for (let i = 0; i < length; i++) {
            if (!isKnown({ clock: target.clock + i, replica: target.replica })) {
              throw new Error('Delta deletes an unknown character');
            }
          }
        }
      }
    }
  }

  #insert(id: string, key: string, work: (text: TextSequence) => Letter[]): Letter[] {
    return this.transact(() => {
      const chars = work(this.#sequence(this.#entity(id), key));
      if (chars.length > 0) this.#record({ type: 'insert', id, key, chars });
      return chars;
    });
  }

  #entity(id: string): Entity {
    let entity = this.#entities.get(id);
    if (!entity) {
      entity = { id, registers: new Map(), texts: new Map() };
      this.#entities.set(id, entity);
    }
    return entity;
  }

  #sequence(entity: Entity, key: string): TextSequence {
    let text = entity.texts.get(key);
    if (!text) {
      text = new TextSequence();
      entity.texts.set(key, text);
    }
    return text;
  }

  /** Hands out stamps for a number of writes, and returns the first. */
  readonly #mint = (count = 1): Stamp => {
    const first = { clock: this.#clock + 1, replica: this.replica };
    this.#clock += count;
    this.#vector.observe(this.replica, this.#clock);
    return first;
  };

  #record(edit: Edit): void {
    this.#open?.entities.add(edit.id);
    this.#open?.edits.push(edit);
  }

  #emit(change: Change): void {
    for (const listener of this.#listeners) listener(change);
  }
}

const isAt = (stamp: Stamp | undefined, first: Stamp, by: number) =>
  stamp?.replica === first.replica && stamp.clock === first.clock + by;

function entityDelta(entity: Entity, since: VersionVector): EntityDelta | null {
  const registers: RegisterDelta[] = [];
  for (const [key, { value, stamp }] of entity.registers) {
    if (!since.includes(stamp)) registers.push({ key, value, stamp });
  }
  const texts: TextDelta[] = [];
  for (const [key, text] of entity.texts) {
    const { inserts, removes } = text.changesSince(since);
    if (inserts.length > 0 || removes.length > 0) texts.push({ key, inserts, removes });
  }
  if (registers.length === 0 && texts.length === 0) return null;
  return { id: entity.id, registers, texts };
}
