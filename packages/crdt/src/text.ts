import {
  compareStamps,
  type ReplicaId,
  type Stamp,
  sameStamp,
  type VersionVector,
} from './clock.ts';
import type { InsertDelta, RemoveDelta } from './delta.ts';

/**
 * Text that several people can type into at once.
 *
 * The idea is the tree form of Fugue (Weidner and Kleppmann, "The Art of the Fugue", 2023). Every
 * character is a node that remembers which character it was typed next to, and on which side. The
 * text is the tree read left to right. Two people typing in the same place grow two separate
 * branches, so their words land one after the other and never letter by letter.
 *
 * A deleted character stays in the tree as an empty node, because somebody offline may be about to
 * send a character that hangs from it.
 *
 * The tree is not stored as nodes. Almost all typing makes chains, in which each character hangs from
 * the right of the one before and its counter is one higher, so a chain is kept as one `Run`. A run is
 * cut in two wherever the tree branches. That gives the rule everything below relies on: other runs
 * hang only from the left of a run's first character and from the right of its last.
 */

export type Side = 'left' | 'right';

/** A place between two characters that survives edits around it. */
export type Anchor = Stamp | null;

export interface Letter {
  readonly stamp: Stamp;
  readonly char: string;
}

interface Run {
  readonly replica: ReplicaId;
  /** The counter of the first character. The rest follow it without gaps. */
  readonly clock: number;
  /** In characters, by which a code point is meant. An emoji is one, though its string is longer. */
  length: number;
  /** Null once deleted. */
  text: string | null;
  /** What the first character hangs from. Null is the root, which stands before all text. */
  readonly parent: Stamp | null;
  readonly side: Side;
  /**
   * The earliest known deletion of the first character. Those of the rest follow it without gaps.
   * Keeping the smallest makes copies agree when two people delete the same thing.
   */
  removed: Stamp | null;
  /** Runs that hang from the left of the first character, by stamp. */
  left: Run[];
  /** Runs that hang from the right of the last character, by stamp. */
  right: Run[];
  block: Block;
}

/**
 * Some neighbouring runs and how much visible text they hold. Finding a place in the text skips whole
 * blocks at a time.
 */
interface Block {
  runs: Run[];
  /** In UTF-16 units, the unit that text fields count in. */
  size: number;
}

const BLOCK = 64;

export class TextSequence {
  /** The runs in the order in which they are read. */
  readonly #blocks: Block[] = [{ runs: [], size: 0 }];
  /** The same runs by who wrote them and when. */
  readonly #written = new Map<ReplicaId, Run[]>();
  /** Runs that hang from the root. */
  readonly #roots: Run[] = [];
  #string: string | null = '';

  toString(): string {
    this.#string ??= this.#blocks
      .flatMap(({ runs }) => runs)
      .map(({ text }) => text ?? '')
      .join('');
    return this.#string;
  }

  /** In UTF-16 units. */
  get length(): number {
    return this.#blocks.reduce((sum, { size }) => sum + size, 0);
  }

  /** How many pieces the text is kept in. */
  get runCount(): number {
    return this.#blocks.reduce((sum, { runs }) => sum + runs.length, 0);
  }

  has(stamp: Stamp): boolean {
    return this.#find(stamp) !== null;
  }

  /** The character with a stamp, null if it has been deleted, or undefined if it was never here. */
  char(stamp: Stamp): string | null | undefined {
    const place = this.#find(stamp);
    if (!place) return undefined;
    const { run, index } = place;
    return run.text === null ? null : slice(run.text, run.length, index, index + 1);
  }

  /** Inserts at an offset in UTF-16 units. `mint` hands out that many stamps and returns the first. */
  insert(offset: number, content: string, mint: (count: number) => Stamp): Letter[] {
    return this.#insertAfter(this.#before(offset), content, mint);
  }

  /** Inserts beside a character even if that character has been deleted. */
  insertBeside(stamp: Stamp, content: string, mint: (count: number) => Stamp): Letter[] {
    return this.#insertAfter(this.#find(stamp), content, mint);
  }

  /** The visible characters that a range covers, in UTF-16 units. */
  letters(offset: number, length: number): Letter[] {
    const found: Letter[] = [];
    const end = offset + length;
    let position = 0;
    for (const block of this.#blocks) {
      if (position >= end) break;
      if (position + block.size <= offset) {
        position += block.size;
        continue;
      }
      for (const { replica, clock, text } of block.runs) {
        if (text === null) continue;
        if (position >= end) break;
        let index = 0;
        if (position + text.length <= offset) {
          position += text.length;
          continue;
        }
        for (const char of text) {
          if (position >= offset && position < end) {
            found.push({ stamp: { clock: clock + index, replica }, char });
          }
          position += char.length;
          index++;
        }
      }
    }
    return found;
  }

  /** Adds characters that another replica typed. What they hang from must already be here. */
  integrate({ stamp, parent, side, length, text }: InsertDelta): void {
    const { replica } = stamp;
    // Some may be here already, when a delta covers more than was missing.
    for (let done = 0; done < length; ) {
      const clock = stamp.clock + done;
      const known = this.#find({ clock, replica });
      if (known) {
        done += known.run.length - known.index;
        continue;
      }
      const next = this.#nextWritten(replica, clock);
      const end = next ? Math.min(length, next.clock - stamp.clock) : length;
      this.#attach(
        done === 0 ? parent : { clock: clock - 1, replica },
        done === 0 ? side : 'right',
        { clock, replica },
        end - done,
        text === null ? null : slice(text, length, done, end),
      );
      done = end;
    }
  }

  /** Deletes characters that follow each other in one replica's count. Returns false if nothing changed. */
  remove({ target, stamp, length }: RemoveDelta): boolean {
    let changed = false;
    for (let done = 0; done < length; ) {
      const place = this.#find({ clock: target.clock + done, replica: target.replica });
      if (!place) throw new Error('A deletion arrived before the character it deletes');
      const count = Math.min(place.run.length - place.index, length - done);
      const removed = later(stamp, done);
      done += count;
      const old = place.run.removed;
      if (old && compareStamps(later(old, place.index), removed) <= 0) continue;
      const run = this.#isolate(place.run, place.index, count);
      run.block.size -= run.text?.length ?? 0;
      run.text = null;
      run.removed = removed;
      changed = true;
    }
    if (changed) this.#string = null;
    return changed;
  }

  /** The anchor just after the character that ends at `offset`. */
  anchorAt(offset: number): Anchor {
    const place = this.#before(offset);
    return place && stampOf(place.run, place.index);
  }

  offsetOf(anchor: Anchor): number {
    if (anchor === null) return 0;
    const place = this.#find(anchor);
    if (!place) return this.length;
    const { run, index } = place;
    let position = run.text === null ? 0 : unitsOf(run.text, run.length, index + 1);
    for (const other of run.block.runs) {
      if (other === run) break;
      position += other.text?.length ?? 0;
    }
    for (const block of this.#blocks) {
      if (block === run.block) break;
      position += block.size;
    }
    return position;
  }

  /** What `since` does not cover, ordered so that a character follows the one it hangs from. */
  changesSince(since: VersionVector): { inserts: InsertDelta[]; removes: RemoveDelta[] } {
    const inserts: InsertDelta[] = [];
    const removes: RemoveDelta[] = [];
    for (const [replica, runs] of this.#written) {
      const seen = since.get(replica);
      for (const run of runs) {
        const skip = Math.max(seen + 1 - run.clock, 0);
        if (skip < run.length) addInsert(inserts, partOf(run, skip));
        const { removed } = run;
        if (!removed) continue;
        const known = Math.max(since.get(removed.replica) + 1 - removed.clock, 0);
        if (known < run.length) {
          addRemove(removes, {
            target: stampOf(run, known),
            stamp: later(removed, known),
            length: run.length - known,
          });
        }
      }
    }
    // Whoever typed a character had already seen the one it hangs from, so that one's counter is lower.
    if (this.#written.size > 1) inserts.sort((a, b) => a.stamp.clock - b.stamp.clock);
    return { inserts, removes };
  }

  // Placing runs in the tree

  #insertAfter(origin: Place | null, content: string, mint: (count: number) => Stamp): Letter[] {
    const chars = [...content];
    if (chars.length === 0) return [];
    let parent = origin && stampOf(origin.run, origin.index);
    let side: Side = 'right';
    const next = origin ? this.#after(origin) : this.#firstRoot();
    if (next) {
      // There is already text after the origin, so hang from the left of whatever comes next. That
      // neighbour is inside the origin's right branch, which means its left side is empty.
      parent = stampOf(next.run, next.index);
      side = 'left';
    }
    const stamp = mint(chars.length);
    const { run, index } = origin ?? {};
    const goesOn =
      side === 'right' &&
      run &&
      run.text !== null &&
      run.replica === stamp.replica &&
      stamp.clock === run.clock + (index as number) + 1;
    if (goesOn) {
      run.text += content;
      run.length += chars.length;
      run.block.size += content.length;
      this.#string = null;
    } else {
      this.#attach(parent, side, stamp, chars.length, content);
    }
    return chars.map((char, i) => ({ stamp: later(stamp, i), char }));
  }

  /** What comes right after a character, if the character has a right branch. */
  #after({ run, index }: Place): Place | null {
    if (index < run.length - 1) return { run, index: index + 1 };
    if (run.right.length === 0) return null;
    return { run: this.#neighbour(run) as Run, index: 0 };
  }

  #firstRoot(): Place | null {
    const run = this.#blocks[0]?.runs[0];
    return run ? { run, index: 0 } : null;
  }

  #attach(
    parent: Stamp | null,
    side: Side,
    { clock, replica }: Stamp,
    length: number,
    text: string | null,
  ): void {
    const place = parent && this.#find(parent);
    if (parent && !place) throw new Error('A character arrived before the one it hangs from');
    if (!place && side === 'left') throw new Error('Nothing can stand before the root');
    const block = this.#blocks[0] as Block;
    const run: Run = {
      replica,
      clock,
      length,
      text,
      parent,
      side,
      removed: null,
      left: [],
      right: [],
      block,
    };
    if (!place) {
      const older = insertSorted(this.#roots, run);
      if (older) this.#putBeside(run, lastOf(older), 'right');
      else this.#putFirst(run);
    } else if (side === 'right') {
      const from = this.#cut(place.run, place.index + 1);
      const older = insertSorted(from.right, run);
      this.#putBeside(run, older ? lastOf(older) : from, 'right');
    } else {
      if (place.index > 0) this.#cut(place.run, place.index);
      const from = (this.#find(parent as Stamp) as Place).run;
      const older = insertSorted(from.left, run);
      const newer = from.left[from.left.indexOf(run) + 1];
      if (older) this.#putBeside(run, lastOf(older), 'right');
      else this.#putBeside(run, newer ? firstOf(newer) : from, 'left');
    }
    this.#index(run);
    this.#string = null;
  }

  /** Makes a run end after `length` characters. The rest becomes a run of its own that hangs from it. */
  #cut(run: Run, length: number): Run {
    if (length >= run.length) return run;
    const { replica, clock, text, removed } = run;
    const rest: Run = {
      replica,
      clock: clock + length,
      length: run.length - length,
      text: text === null ? null : slice(text, run.length, length, run.length),
      parent: { clock: clock + length - 1, replica },
      side: 'right',
      removed: removed && later(removed, length),
      left: [],
      right: run.right,
      block: run.block,
    };
    if (text !== null) run.text = slice(text, run.length, 0, length);
    run.length = length;
    run.right = [rest];
    run.block.size -= rest.text?.length ?? 0;
    this.#putBeside(rest, run, 'right');
    this.#index(rest);
    return run;
  }

  /** Cuts a run so that some of its characters are a run by themselves, and returns that one. */
  #isolate(run: Run, start: number, length: number): Run {
    let middle = run;
    if (start > 0) {
      this.#cut(run, start);
      middle = run.right[0] as Run;
    }
    return this.#cut(middle, length);
  }

  // The two ways of finding a run

  #index(run: Run): void {
    const runs = this.#written.get(run.replica);
    if (!runs) {
      this.#written.set(run.replica, [run]);
      return;
    }
    const last = runs.at(-1) as Run;
    if (last.clock < run.clock) runs.push(run);
    else runs.splice(countUpTo(runs, run.clock), 0, run);
  }

  #find({ clock, replica }: Stamp): Place | null {
    const runs = this.#written.get(replica);
    if (!runs) return null;
    const run = runs[countUpTo(runs, clock) - 1];
    if (!run || clock >= run.clock + run.length) return null;
    return { run, index: clock - run.clock };
  }

  /** The first run that a replica wrote after a counter. */
  #nextWritten(replica: ReplicaId, clock: number): Run | undefined {
    const runs = this.#written.get(replica) ?? [];
    return runs[countUpTo(runs, clock)];
  }

  /** The last visible character that ends at or before an offset, or null at the very beginning. */
  #before(offset: number): Place | null {
    let rest = offset;
    let passed: Block | null = null;
    for (const block of this.#blocks) {
      if (block.size === 0) continue;
      if (rest >= block.size) {
        rest -= block.size;
        passed = block;
        continue;
      }
      let previous: Run | null = null;
      for (const run of block.runs) {
        if (run.text === null) continue;
        if (rest < run.text.length) {
          const count = charsWithin(run.text, run.length, rest);
          if (count > 0) return { run, index: count - 1 };
          if (previous) return endOf(previous);
          break;
        }
        rest -= run.text.length;
        previous = run;
      }
      break;
    }
    const last = passed?.runs.findLast(({ text }) => text !== null);
    return last ? endOf(last) : null;
  }

  // Keeping the blocks

  #putFirst(run: Run): void {
    this.#putInto(this.#blocks[0] as Block, 0, run);
  }

  #putBeside(run: Run, other: Run, side: Side): void {
    const { block } = other;
    this.#putInto(block, block.runs.indexOf(other) + (side === 'right' ? 1 : 0), run);
  }

  #putInto(block: Block, index: number, run: Run): void {
    block.runs.splice(index, 0, run);
    block.size += run.text?.length ?? 0;
    run.block = block;
    if (block.runs.length <= BLOCK) return;
    const half: Block = { runs: block.runs.splice(BLOCK / 2), size: 0 };
    for (const moved of half.runs) {
      moved.block = half;
      half.size += moved.text?.length ?? 0;
    }
    block.size -= half.size;
    this.#blocks.splice(this.#blocks.indexOf(block) + 1, 0, half);
  }

  /** The run that is read after this one. */
  #neighbour(run: Run): Run | undefined {
    const { block } = run;
    const next = block.runs[block.runs.indexOf(run) + 1];
    // A block is never empty, except for the only one of a text in which nothing was ever typed.
    return next ?? this.#blocks[this.#blocks.indexOf(block) + 1]?.runs[0];
  }
}

/** One character, as a run and a position in it. */
interface Place {
  readonly run: Run;
  readonly index: number;
}

const endOf = (run: Run): Place => ({ run, index: run.length - 1 });

const later = ({ clock, replica }: Stamp, by: number): Stamp => ({ clock: clock + by, replica });
const stampOf = ({ clock, replica }: Run, index: number): Stamp => ({
  clock: clock + index,
  replica,
});

/** Puts a run among its siblings, and returns the one before it. */
function insertSorted(siblings: Run[], run: Run): Run | undefined {
  let index = siblings.length;
  while (index > 0 && compareStamps(siblings[index - 1] as Run, run) > 0) index--;
  siblings.splice(index, 0, run);
  return siblings[index - 1];
}

/** The first run of everything that hangs from this one, and this one itself. */
function firstOf(run: Run): Run {
  let first = run;
  for (let next = first.left[0]; next; next = first.left[0]) first = next;
  return first;
}

function lastOf(run: Run): Run {
  let last = run;
  for (let next = last.right.at(-1); next; next = last.right.at(-1)) last = next;
  return last;
}

/** How many runs begin at or before a counter. */
function countUpTo(runs: readonly Run[], clock: number): number {
  let [low, high] = [0, runs.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((runs[middle] as Run).clock <= clock) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** How many UTF-16 units the first `count` characters take. Only text with emoji has to be counted. */
function unitsOf(text: string, length: number, count: number): number {
  if (text.length === length) return count;
  let units = 0;
  for (let i = 0; i < count; i++) units += (text.codePointAt(units) as number) > 0xffff ? 2 : 1;
  return units;
}

/** How many whole characters fit in the first so many UTF-16 units. */
function charsWithin(text: string, length: number, units: number): number {
  if (text.length === length) return units;
  let [count, position] = [0, 0];
  for (const char of text) {
    position += char.length;
    if (position > units) break;
    count++;
  }
  return count;
}

function slice(text: string, length: number, start: number, end: number): string {
  if (start === 0 && end === length) return text;
  return text.slice(unitsOf(text, length, start), unitsOf(text, length, end));
}

function partOf(run: Run, skip: number): InsertDelta {
  const { length, text, parent, side } = run;
  return {
    stamp: stampOf(run, skip),
    parent: skip === 0 ? parent : stampOf(run, skip - 1),
    side: skip === 0 ? side : 'right',
    length: length - skip,
    text: text === null ? null : slice(text, length, skip, length),
  };
}

/** Adds to a list of runs in the order of one replica's count, joining those that go on. */
function addInsert(inserts: InsertDelta[], next: InsertDelta): void {
  const last = inserts.at(-1);
  const goesOn =
    last &&
    next.side === 'right' &&
    next.parent !== null &&
    sameStamp(next.parent, later(last.stamp, last.length - 1)) &&
    sameStamp(next.stamp, later(last.stamp, last.length)) &&
    (next.text === null) === (last.text === null);
  if (!goesOn) {
    inserts.push(next);
    return;
  }
  inserts[inserts.length - 1] = {
    ...last,
    length: last.length + next.length,
    text: last.text === null ? null : last.text + next.text,
  };
}

function addRemove(removes: RemoveDelta[], next: RemoveDelta): void {
  const last = removes.at(-1);
  const goesOn =
    last &&
    sameStamp(next.target, later(last.target, last.length)) &&
    sameStamp(next.stamp, later(last.stamp, last.length));
  if (goesOn) removes[removes.length - 1] = { ...last, length: last.length + next.length };
  else removes.push(next);
}
