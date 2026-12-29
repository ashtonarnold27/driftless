/** Cuts long messages into pieces, and puts the pieces together again. */

/** The longest message sent whole. Small enough that a cursor never waits long behind a picture. */
export const PART_SIZE = 256 * 1024;
/** Enough for 64 MB in the smallest pieces that anybody uses. */
export const MAX_PARTS = 1024;
/** Nobody has to hold on to more than this for a message that may never be finished. */
const MAX_MESSAGE = 64 * 1024 * 1024;

export interface Part {
  /** The same for every piece of one message. */
  readonly message: number;
  readonly index: number;
  readonly count: number;
  readonly bytes: Uint8Array;
}

/** One side's end of a conversation in which a message can be too long to send in one go. */
export class Parts {
  readonly #size: number;
  #sent = 0;
  #arriving: {
    message: number;
    pieces: Map<number, Uint8Array>;
    size: number;
    isMoving: boolean;
  } | null = null;

  constructor(size = PART_SIZE) {
    this.#size = size;
  }

  fits(bytes: Uint8Array): boolean {
    return bytes.length <= this.#size;
  }

  split(bytes: Uint8Array): Part[] {
    const message = this.#sent++;
    const count = Math.ceil(bytes.length / this.#size);
    return Array.from({ length: count }, (_, index) => ({
      message,
      index,
      count,
      bytes: bytes.subarray(index * this.#size, (index + 1) * this.#size),
    }));
  }

  /** Returns the whole message once all of it is here. */
  add({ message, index, count, bytes }: Part): Uint8Array | null {
    if (this.#arriving?.message !== message) {
      this.#arriving = { message, pieces: new Map(), size: 0, isMoving: true };
    }
    const { pieces } = this.#arriving;
    pieces.set(index, bytes.slice());
    this.#arriving.size += bytes.length;
    if (this.#arriving.size > MAX_MESSAGE) throw new Error('Message is too long');
    this.#arriving.isMoving = true;
    if (pieces.size < count) return null;
    this.#arriving = null;
    const whole = new Uint8Array(
      [...pieces.values()].reduce((sum, piece) => sum + piece.length, 0),
    );
    let at = 0;
    for (let i = 0; i < count; i++) {
      const piece = pieces.get(i);
      if (!piece) throw new Error('Parts do not add up to a message');
      whole.set(piece, at);
      at += piece.length;
    }
    return whole;
  }

  /**
   * Whether a long message is still on its way. Asked regularly, it gives up on one of which nothing
   * has arrived since the last time: a part was lost, and the message has to be sent again.
   */
  isWaiting(): boolean {
    if (!this.#arriving?.isMoving) {
      this.#arriving = null;
      return false;
    }
    this.#arriving.isMoving = false;
    return true;
  }
}
