import {
  compareStamps,
  MAX_CLOCK,
  type ReplicaId,
  randomReplicaId,
  type Stamp,
  StampMap,
  VersionVector,
} from './clock.ts';
import type {
  Delta,
  EntityDelta,
  InsertDelta,
  RegisterDelta,
  RemoveDelta,
  TextDelta,
} from './delta.ts';
import { type CharNode, TextSequence } from './text.ts';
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
      readonly chars: readonly { readonly stamp: Stamp; readonly char: string }[];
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
    this.#insert(id, key, (text) => text.insert(offset, content, this.#mint));
  }

  /** Inserts next to a character that may since have been deleted. Used to undo deletions. */
  insertTextBeside(id: string, key: string, beside: Stamp, content: string): Stamp[] {
    return this.#insert(id, key, (text) => text.insertBeside(beside, content, this.#mint));
  }

  removeText(id: string, key: string, offset: number, length: number): void {
    const nodes = this.text(id, key)?.range(offset, length) ?? [];
    this.removeChars(
      id,
      key,
      nodes.map((node) => node.stamp),
    );
  }

  removeChars(id: string, key: string, stamps: readonly Stamp[]): void {
    const text = this.text(id, key);
    if (!text) return;
    this.transact(() => {
      const chars: { stamp: Stamp; char: string }[] = [];
      for (const stamp of stamps) {
        const char = text.node(stamp)?.char;
        if (char == null) continue;
        text.remove(stamp, this.#mint());
        chars.push({ stamp, char });
      }
      if (chars.length > 0) this.#record({ type: 'remove', id, key, chars });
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
      for (const { stamp, char, parent, side } of inserts)
        text.integrate(stamp, char, parent, side);
      for (const { target, stamp } of removes) text.remove(target, stamp);
      changed = true;
    }
    return changed;
  }

  /** Refuses a malformed delta before any of it is applied, so a bad peer cannot half-write one. */
  #validate(delta: Delta): void {
    for (const [, clock] of delta.to.entries()) {
      if (clock > MAX_CLOCK) throw new Error('Clock out of range');
    }
    const check = (stamp: Stamp) => {
      if (!delta.to.includes(stamp)) throw new Error('Delta holds a write outside its own range');
    };
    for (const { id, registers, texts } of delta.entities) {
      for (const { stamp } of registers) check(stamp);
      for (const { key, inserts, removes } of texts) {
        const existing = this.text(id, key);
        const arriving = new StampMap<true>();
        const isKnown = (stamp: Stamp) =>
          arriving.get(stamp) === true || existing?.node(stamp) !== undefined;
        let previous: Stamp | null = null;
        for (const { stamp, parent } of inserts) {
          check(stamp);
          // Within a run each character hangs from the last, which saves looking it up.
          if (parent && parent !== previous && !isKnown(parent)) {
            throw new Error('Delta holds an orphaned character');
          }
          arriving.set(stamp, true);
          previous = stamp;
        }
        for (const { target, stamp } of removes) {
          check(stamp);
          if (!isKnown(target)) throw new Error('Delta deletes an unknown character');
        }
      }
    }
  }

  #insert(id: string, key: string, work: (text: TextSequence) => CharNode[]): Stamp[] {
    return this.transact(() => {
      const nodes = work(this.#sequence(this.#entity(id), key));
      if (nodes.length === 0) return [];
      const chars = nodes.map(({ stamp, char }) => ({ stamp, char: char as string }));
      this.#record({ type: 'insert', id, key, chars });
      return nodes.map((node) => node.stamp);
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

  readonly #mint = (): Stamp => {
    this.#clock++;
    this.#vector.observe(this.replica, this.#clock);
    return { clock: this.#clock, replica: this.replica };
  };

  #record(edit: Edit): void {
    this.#open?.entities.add(edit.id);
    this.#open?.edits.push(edit);
  }

  #emit(change: Change): void {
    for (const listener of this.#listeners) listener(change);
  }
}

function entityDelta(entity: Entity, since: VersionVector): EntityDelta | null {
  const registers: RegisterDelta[] = [];
  for (const [key, { value, stamp }] of entity.registers) {
    if (!since.includes(stamp)) registers.push({ key, value, stamp });
  }
  const texts: TextDelta[] = [];
  for (const [key, text] of entity.texts) {
    const inserts: InsertDelta[] = [];
    const removes: RemoveDelta[] = [];
    for (const { stamp, char, parent, side, removed } of text.preorder()) {
      if (!since.includes(stamp)) {
        // Only the root has no parent of its own, and the root is written as null.
        inserts.push({ stamp, char, side, parent: parent?.parent ? parent.stamp : null });
      }
      if (removed && !since.includes(removed)) removes.push({ target: stamp, stamp: removed });
    }
    if (inserts.length > 0 || removes.length > 0) texts.push({ key, inserts, removes });
  }
  if (registers.length === 0 && texts.length === 0) return null;
  return { id: entity.id, registers, texts };
}
