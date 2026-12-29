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

/** A set of stamps, given as stretches of one replica's counters. */
export class StampRanges {
  /** For each replica, stretches that do not touch, in order: first counter, last counter. */
  readonly #ranges = new Map<ReplicaId, [number, number][]>();

  has({ clock, replica }: Stamp): boolean {
    const ranges = this.#ranges.get(replica) ?? [];
    const [first, last] = ranges[countUpTo(ranges, clock) - 1] ?? [1, 0];
    return first <= clock && clock <= last;
  }

  add({ clock, replica }: Stamp, length: number): void {
    let ranges = this.#ranges.get(replica);
    if (!ranges) {
      ranges = [];
      this.#ranges.set(replica, ranges);
    }
    let [first, last] = [clock, clock + length - 1];
    let from = countUpTo(ranges, first);
    const before = ranges[from - 1];
    if (before && before[1] >= first - 1) from--;
    let to = from;
    for (let next = ranges[to]; next && next[0] <= last + 1; next = ranges[++to]) {
      first = Math.min(first, next[0]);
      last = Math.max(last, next[1]);
    }
    ranges.splice(from, to - from, [first, last]);
  }
}

/** How many stretches begin at or before a counter. */
function countUpTo(ranges: readonly [number, number][], clock: number): number {
  let [low, high] = [0, ranges.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((ranges[middle] as [number, number])[0] <= clock) low = middle + 1;
    else high = middle;
  }
  return low;
}
