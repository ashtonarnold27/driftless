import type { Stamp, VersionVector } from './clock.ts';
import type { Side } from './text.ts';
import type { Value } from './value.ts';

/**
 * The difference between two versions of a document.
 *
 * Applying a delta to any replica that already has everything in `base` brings it up to at least
 * `to`. Writes that were overwritten in between are simply absent, so an hour of dragging a shape
 * costs the same as moving it once.
 */
export interface Delta {
  readonly base: VersionVector;
  readonly to: VersionVector;
  readonly entities: readonly EntityDelta[];
}

export interface EntityDelta {
  readonly id: string;
  readonly registers: readonly RegisterDelta[];
  readonly texts: readonly TextDelta[];
}

export interface RegisterDelta {
  readonly key: string;
  /** Undefined means the field was cleared, which is a write like any other. */
  readonly value: Value | undefined;
  readonly stamp: Stamp;
}

export interface TextDelta {
  readonly key: string;
  /** Ordered so that a character always follows the one it hangs from. */
  readonly inserts: readonly InsertDelta[];
  readonly removes: readonly RemoveDelta[];
}

/** Characters that one replica typed one after another, each hanging from the right of the last. */
export interface InsertDelta {
  /** Of the first character. The counters of the rest follow without gaps. */
  readonly stamp: Stamp;
  /** What the first character hangs from, and on which side. */
  readonly parent: Stamp | null;
  readonly side: Side;
  /** In characters, by which a code point is meant. */
  readonly length: number;
  /** Null if they have been deleted since. */
  readonly text: string | null;
}

/** Deletions of characters that follow each other, by deletions that follow each other. */
export interface RemoveDelta {
  readonly target: Stamp;
  readonly stamp: Stamp;
  readonly length: number;
}
