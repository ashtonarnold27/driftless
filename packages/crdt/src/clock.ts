/**
 * Time without a clock on the wall.
 *
 * Every write carries a stamp: a Lamport counter plus the id of the replica that made it. The same
 * pair does two jobs. Comparing stamps orders writes identically on every replica, and because one
 * replica's counters only ever rise, "the highest counter I have seen from you" is enough to
 * describe everything I have received from you.
 */

/** A random 48-bit integer, chosen fresh for each open tab. See docs/adr/0003. */
export type ReplicaId = number;

export interface Stamp {
  readonly clock: number;
  readonly replica: ReplicaId;
}

export const MAX_REPLICA = 2 ** 48 - 1;

/**
 * The largest counter accepted from another replica. A counter jumps to the highest value seen, so
 * without a ceiling one hostile message could push everybody past the range of exact integers.
 */
export const MAX_CLOCK = 2 ** 48 - 1;

export function compareStamps(a: Stamp, b: Stamp): number {
  return a.clock - b.clock || a.replica - b.replica;
}

export function sameStamp(a: Stamp, b: Stamp): boolean {
  return a.clock === b.clock && a.replica === b.replica;
}

export function stampKey(stamp: Stamp): string {
  return `${stamp.clock}.${stamp.replica}`;
}

export function randomReplicaId(): ReplicaId {
  const words = crypto.getRandomValues(new Uint32Array(2));
  // Zero is kept free so that it can never be mistaken for a missing id.
  return ((words[0] as number) & 0xffff) * 2 ** 32 + (words[1] as number) || 1;
}

/** For each replica, the highest counter received from it. */
export class VersionVector {
  readonly #seen: Map<ReplicaId, number>;

  constructor(entries: Iterable<readonly [ReplicaId, number]> = []) {
    this.#seen = new Map(entries);
  }

  get size(): number {
    return this.#seen.size;
  }

  get(replica: ReplicaId): number {
    return this.#seen.get(replica) ?? 0;
  }

  includes(stamp: Stamp): boolean {
    return this.get(stamp.replica) >= stamp.clock;
  }

  observe(replica: ReplicaId, clock: number): void {
    if (clock > this.get(replica)) this.#seen.set(replica, clock);
  }

  merge(other: VersionVector): void {
    for (const [replica, clock] of other.#seen) this.observe(replica, clock);
  }

  /** True when nothing in `other` is missing from this vector. */
  dominates(other: VersionVector): boolean {
    for (const [replica, clock] of other.#seen) if (this.get(replica) < clock) return false;
    return true;
  }

  equals(other: VersionVector): boolean {
    return this.dominates(other) && other.dominates(this);
  }

  clone(): VersionVector {
    return new VersionVector(this.#seen);
  }

  entries(): IterableIterator<[ReplicaId, number]> {
    return this.#seen.entries();
  }
}

/**
 * A map from stamps to values. Two levels of numbers are several times faster than one level of
 * strings, and opening a board looks up every character that was ever typed on it.
 */
export class StampMap<T> {
  readonly #replicas = new Map<ReplicaId, Map<number, T>>();
  #size = 0;

  get size(): number {
    return this.#size;
  }

  get({ replica, clock }: Stamp): T | undefined {
    return this.#replicas.get(replica)?.get(clock);
  }

  set({ replica, clock }: Stamp, value: T): void {
    let clocks = this.#replicas.get(replica);
    if (!clocks) {
      clocks = new Map();
      this.#replicas.set(replica, clocks);
    }
    if (!clocks.has(clock)) this.#size++;
    clocks.set(clock, value);
  }
}
