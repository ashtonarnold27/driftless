import { type Doc, decodeDelta, encodeDelta, fade, Timeline, VersionVector } from '@driftless/crdt';
import type { Database, StepRecord } from './database.ts';

const INTERVAL = 3000;
/** Tidy up the past when it is read and has more moments in it than this. */
const MANY = 1000;

/**
 * Writes down what a board looked like every few seconds while it is changing.
 *
 * Every open tab does this for itself. Two tabs then both take down what happened in either, but a
 * step that brings nothing new is dropped when the past is read.
 */
export class Recorder {
  readonly #db: Database;
  readonly #board: string;
  readonly #doc: Doc;
  readonly #stop: () => void;
  readonly #changed = new Set<string>();
  /** The version that the last step reached, once the earlier ones have been read. */
  #recorded: VersionVector | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #work: Promise<void>;

  constructor(db: Database, board: string, doc: Doc) {
    this.#db = db;
    this.#board = board;
    this.#doc = doc;
    this.#stop = doc.onChange(({ entities }) => {
      for (const id of entities) this.#changed.add(id);
      this.#timer ??= setTimeout(() => void this.record(), INTERVAL);
    });
    this.#work = this.#begin(doc.vector).catch(warn);
  }

  record(): Promise<void> {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#work = this.#work.then(() => this.#take()).catch(warn);
    return this.#work;
  }

  async close(): Promise<void> {
    this.#stop();
    await this.record();
  }

  /** The past, ending with now. */
  async timeline(): Promise<Timeline> {
    await this.record();
    return toTimeline(await this.#read());
  }

  async #read(): Promise<StepRecord[]> {
    const steps = await this.#db.steps(this.#board);
    if (steps.length <= MANY) return steps;
    await this.#db.rewriteSteps(this.#board, thinned);
    return this.#db.steps(this.#board);
  }

  /**
   * Writes down a past of which every change is a moment of its own, a few seconds apart and ending
   * now. The example board uses it, so that there is something to look back at from the start.
   */
  compose(work: () => void): void {
    const deltas: Uint8Array[] = [];
    let before = this.#doc.vector;
    const stop = this.#doc.onChange(({ entities }) => {
      deltas.push(encodeDelta(this.#doc.deltaSince(before, entities)));
      before = this.#doc.vector;
    });
    work();
    stop();
    const end = Date.now();
    const board = this.#board;
    this.#work = this.#work
      .then(async () => {
        for (const [i, bytes] of deltas.entries()) {
          const at = end - (deltas.length - 1 - i) * INTERVAL;
          await this.#db.appendStep({ board, at, bytes });
        }
        this.#recorded?.merge(before);
      })
      .catch(warn);
  }

  /** `opened` is what the board held when it was read from disk. */
  async #begin(opened: VersionVector): Promise<void> {
    const { end } = toTimeline(await this.#read());
    if (end.dominates(opened)) {
      this.#recorded = end;
      return;
    }
    // The board changed without anybody recording: in an older version of the app, or by opening a
    // file. Nobody knows which shapes to look at then, so look at all of them.
    const now = this.#doc.vector;
    await this.#append(end);
    this.#recorded = end;
    this.#recorded.merge(now);
  }

  async #take(): Promise<void> {
    const [before, now] = [this.#recorded, this.#doc.vector];
    if (!before || before.dominates(now)) return;
    const changed = [...this.#changed];
    this.#changed.clear();
    try {
      await this.#append(before, changed);
      this.#recorded = now;
    } catch (error) {
      for (const id of changed) this.#changed.add(id);
      throw error;
    }
  }

  async #append(before: VersionVector, changed?: Iterable<string>): Promise<void> {
    // Worked out before anything is awaited, so that it holds nothing later than what is counted as recorded.
    const bytes = encodeDelta(this.#doc.deltaSince(before, changed));
    await this.#db.appendStep({ board: this.#board, at: Date.now(), bytes });
  }
}

/** Reads the past, leaving out steps that say what an earlier one has said. */
export function toTimeline(rows: readonly StepRecord[]): Timeline {
  const seen = new VersionVector();
  const steps = [];
  for (const { at, bytes } of rows) {
    const delta = decodeDelta(bytes);
    if (seen.dominates(delta.to) || !seen.dominates(delta.base)) continue;
    seen.merge(delta.to);
    steps.push({ at, delta });
  }
  return new Timeline(steps);
}

function thinned(rows: StepRecord[]): StepRecord[] {
  const board = rows[0]?.board ?? '';
  const timeline = toTimeline(rows);
  const kept = fade(
    timeline.steps.map(({ at }) => at),
    Date.now(),
  );
  return timeline
    .thin((_, index) => kept[index] === true)
    .steps.map(({ at, delta }) => ({ board, at, bytes: encodeDelta(delta) }));
}

/** The past is worth having, but not worth stopping anybody's work for. */
function warn(error: unknown): void {
  console.warn('The history of this board could not be written down', error);
}
