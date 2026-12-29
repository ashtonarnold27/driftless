import type { ReplicaId } from '@driftless/crdt';
import type { PresenceUpdate } from './wire.ts';

interface Entry extends PresenceUpdate {
  readonly heardAt: number;
}

/**
 * Someone who closed a laptop lid never says goodbye, so silence counts as leaving. Browsers let a
 * background tab run a timer only once a minute, so anything shorter would drop people who are here.
 */
export const PRESENCE_TIMEOUT = 75_000;

export class Presence {
  readonly replica: ReplicaId;
  readonly #others = new Map<ReplicaId, Entry>();
  readonly #listeners = new Set<() => void>();
  #clock = 0;
  #state: unknown = null;

  constructor(replica: ReplicaId) {
    this.replica = replica;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The other people here, by replica. */
  get others(): ReadonlyMap<ReplicaId, unknown> {
    const present = new Map<ReplicaId, unknown>();
    for (const [replica, { state }] of this.#others)
      if (state !== null) present.set(replica, state);
    return present;
  }

  /** True for a copy with nobody sitting at it, such as the relay. */
  get isSilent(): boolean {
    return this.#state === null;
  }

  setLocal(state: unknown): PresenceUpdate {
    this.#state = state;
    return this.announce();
  }

  /** The current state with a new clock, for telling others that we are still here. */
  announce(): PresenceUpdate {
    this.#clock++;
    return { replica: this.replica, clock: this.#clock, state: this.#state };
  }

  /** What to tell somebody who has just connected. */
  snapshot(): PresenceUpdate[] {
    const known = [...this.#others.values()].filter(({ state }) => state !== null);
    return this.#state === null ? known : [...known, this.announce()];
  }

  /** Returns true when the update was news, which is also when it is worth passing on. */
  receive({ replica, clock, state }: PresenceUpdate, now: number): boolean {
    if (replica === this.replica) return false;
    const known = this.#others.get(replica);
    if (known) {
      const isGoodbye = state === null && known.state !== null && clock === known.clock;
      if (clock <= known.clock && !isGoodbye) return false;
    }
    this.#others.set(replica, { replica, clock, state, heardAt: now });
    this.#notify();
    return true;
  }

  /** Marks someone as gone on their behalf, because their connection dropped. */
  drop(replica: ReplicaId, now: number): PresenceUpdate | null {
    const known = this.#others.get(replica);
    if (!known || known.state === null) return null;
    const update = { replica, clock: known.clock, state: null };
    this.receive(update, now);
    return update;
  }

  /** Forgets anyone who has been silent for too long. */
  sweep(now: number): void {
    let changed = false;
    for (const [replica, { heardAt, state }] of this.#others) {
      if (now - heardAt < PRESENCE_TIMEOUT) continue;
      this.#others.delete(replica);
      changed ||= state !== null;
    }
    if (changed) this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}
