/** What a simulated wire does to the messages on it. */
export interface Conditions {
  /** Milliseconds each way. */
  latency: number;
  /** Up to this many extra milliseconds, chosen per message, so messages can overtake each other. */
  jitter: number;
  /** The share of messages that vanish, from 0 to 1. */
  loss: number;
  online: boolean;
}

export interface Clock {
  readonly set: (work: () => void, delay: number) => unknown;
  readonly random: () => number;
}

/**
 * A wire between two copies that can be slowed, made unreliable or cut. The tests use it to be cruel
 * to the protocol, and the lab puts the same controls in front of the visitor.
 */
export class SimulatedWire {
  readonly conditions: Conditions;
  readonly #clock: Clock;
  readonly #deliver: { left: (bytes: Uint8Array) => void; right: (bytes: Uint8Array) => void };
  readonly #onSend: (toward: 'left' | 'right', bytes: Uint8Array, delay: number) => void;

  constructor(options: {
    conditions?: Partial<Conditions>;
    clock?: Clock;
    deliver: { left: (bytes: Uint8Array) => void; right: (bytes: Uint8Array) => void };
    onSend?: (toward: 'left' | 'right', bytes: Uint8Array, delay: number) => void;
  }) {
    this.conditions = { latency: 0, jitter: 0, loss: 0, online: true, ...options.conditions };
    this.#clock = options.clock ?? {
      set: (work, delay) => setTimeout(work, delay),
      random: Math.random,
    };
    this.#deliver = options.deliver;
    this.#onSend = options.onSend ?? (() => {});
  }

  send(toward: 'left' | 'right', bytes: Uint8Array): void {
    const { online, loss, latency, jitter } = this.conditions;
    if (!online || this.#clock.random() < loss) return;
    const delay = latency + this.#clock.random() * jitter;
    this.#onSend(toward, bytes, delay);
    this.#clock.set(() => {
      // Cutting the wire also loses whatever was on it.
      if (this.conditions.online) this.#deliver[toward](bytes);
    }, delay);
  }
}
