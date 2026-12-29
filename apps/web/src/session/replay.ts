import { Editor, restoreShapes } from '@driftless/board';
import { type Delta, Doc, type Timeline } from '@driftless/crdt';
import { Room } from '@driftless/sync';
import { measureText } from '../stage/measure.ts';
import type { BoardSession } from './session.ts';

/** Looking back at a board. What is shown is a document of its own, so nothing here can harm the real one. */
export class Replay {
  readonly editor: Editor;
  readonly room: Room;
  readonly #session: BoardSession;
  readonly #timeline: Timeline;
  readonly #shown = new Doc();
  readonly #listeners = new Set<() => void>();
  /** The document as it was at the step `#index`. */
  #past: Doc;
  #index: number;

  private constructor(session: BoardSession, timeline: Timeline) {
    this.#session = session;
    this.#timeline = timeline;
    this.#index = timeline.steps.length - 1;
    this.#past = timeline.docAt(this.#index);
    restoreShapes(this.#shown, this.#past);
    this.room = new Room(this.#shown);
    this.editor = new Editor(this.#shown, measureText, { isReadOnly: true });
    this.editor.setCamera(session.editor.camera);
  }

  static async open(session: BoardSession): Promise<Replay> {
    return new Replay(session, await session.recorder.timeline());
  }

  get index(): number {
    return this.#index;
  }

  /** When each moment was, and how much had been written since the one before. */
  get moments(): readonly { readonly at: number; readonly changed: number }[] {
    return this.#timeline.steps.map(({ at, delta }) => ({ at, changed: amountOf(delta) }));
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  show(index: number): void {
    const { steps } = this.#timeline;
    const next = Math.min(Math.max(index, 0), steps.length - 1);
    if (next === this.#index) return;
    // Forward is a few small merges. There is no way back but from the beginning.
    if (next < this.#index) this.#past = this.#timeline.docAt(next);
    else for (const { delta } of steps.slice(this.#index + 1, next + 1)) this.#past.merge(delta);
    this.#index = next;
    restoreShapes(this.#shown, this.#past);
    for (const listener of this.#listeners) listener();
  }

  /** Makes the real board look like what is shown. */
  restore(): void {
    restoreShapes(this.#session.doc, this.#past);
    this.#session.editor.setCamera(this.editor.camera);
  }

  dispose(): void {
    this.editor.dispose();
    this.room.dispose();
    this.#listeners.clear();
  }
}

/** Fields and letters written. */
function amountOf({ entities }: Delta): number {
  let amount = 0;
  for (const { registers, texts } of entities) {
    amount += registers.length;
    for (const { inserts, removes } of texts) {
      for (const { length } of [...inserts, ...removes]) amount += length;
    }
  }
  return amount;
}
