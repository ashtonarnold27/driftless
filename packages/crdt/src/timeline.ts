import { VersionVector } from './clock.ts';
import type { Delta } from './delta.ts';
import { Doc } from './doc.ts';

/** A moment in the life of a document, as what changed since the moment before it. */
export interface Step {
  readonly at: number;
  readonly delta: Delta;
}

/**
 * The past of a document, as a chain of deltas.
 *
 * The document itself has no history, because a write that is overwritten is gone. But a delta taken
 * every few seconds and kept is a record of how it looked at each of those times, and it only costs
 * what changed in between.
 */
export class Timeline {
  readonly steps: readonly Step[];

  constructor(steps: readonly Step[]) {
    this.steps = steps;
  }

  /** The document as it was just after a step. */
  docAt(index: number): Doc {
    const doc = new Doc();
    for (const { delta } of this.steps.slice(0, index + 1)) doc.merge(delta);
    return doc;
  }

  /**
   * The same past with fewer moments in it. Whatever happened between two moments that are kept is
   * folded into one step, which leaves out everything that was overwritten on the way. The last step
   * always stays, so that a copy which goes on from here still fits.
   */
  thin(keep: (at: number, index: number) => boolean): Timeline {
    const doc = new Doc();
    const steps: Step[] = [];
    let before = doc.vector;
    const changed = new Set<string>();
    for (const [index, { at, delta }] of this.steps.entries()) {
      doc.merge(delta);
      for (const { id } of delta.entities) changed.add(id);
      if (index < this.steps.length - 1 && !keep(at, index)) continue;
      if (!before.dominates(doc.vector)) {
        steps.push({ at, delta: doc.deltaSince(before, changed) });
      }
      before = doc.vector;
      changed.clear();
    }
    return new Timeline(steps);
  }

  /** The version that the last step reached. */
  get end(): VersionVector {
    const end = new VersionVector();
    for (const { delta } of this.steps) end.merge(delta.to);
    return end;
  }
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How far apart moments are kept, by how long ago they were. */
const FADING: readonly (readonly [age: number, apart: number])[] = [
  [HOUR, 10 * SECOND],
  [DAY, 5 * MINUTE],
  [30 * DAY, 6 * HOUR],
  [Number.POSITIVE_INFINITY, 7 * DAY],
];

/** Chooses which moments to keep, so that the past gets coarser the longer ago it is. */
export function fade(times: readonly number[], now: number): boolean[] {
  const bucket = (at: number) => {
    const [, apart] = FADING.find(([age]) => now - at < age) as readonly [number, number];
    return `${apart}:${Math.floor(at / apart)}`;
  };
  return times.map((at, i) => {
    const next = times[i + 1];
    return next === undefined || bucket(at) !== bucket(next);
  });
}
