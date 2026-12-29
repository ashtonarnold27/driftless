/** Growable byte buffer with the few primitive encodings that the formats here are made of. */
export class ByteWriter {
  #bytes = new Uint8Array(256);
  #view = new DataView(this.#bytes.buffer);
  #length = 0;

  byte(value: number): void {
    this.#reserve(1);
    this.#bytes[this.#length++] = value;
  }

  /** Seven bits to a byte, low bits first. Small numbers, which are most of them, take one byte. */
  uint(value: number): void {
    let rest = value;
    while (rest > 0x7f) {
      // Not a bit operation: those would cut the number down to 32 bits.
      this.byte((rest % 0x80) | 0x80);
      rest = Math.floor(rest / 0x80);
    }
    this.byte(rest);
  }

  float(value: number): void {
    this.#reserve(8);
    this.#view.setFloat64(this.#length, value, true);
    this.#length += 8;
  }

  raw(bytes: Uint8Array): void {
    this.#reserve(bytes.length);
    this.#bytes.set(bytes, this.#length);
    this.#length += bytes.length;
  }

  bytes(bytes: Uint8Array): void {
    this.uint(bytes.length);
    this.raw(bytes);
  }

  string(text: string): void {
    this.bytes(encoder.encode(text));
  }

  finish(): Uint8Array<ArrayBuffer> {
    return this.#bytes.slice(0, this.#length);
  }

  #reserve(extra: number): void {
    const needed = this.#length + extra;
    if (needed <= this.#bytes.length) return;
    const grown = new Uint8Array(Math.max(needed, this.#bytes.length * 2));
    grown.set(this.#bytes);
    this.#bytes = grown;
    this.#view = new DataView(grown.buffer);
  }
}

/** Reads what ByteWriter wrote. Throws on anything cut short or out of range. */
export class ByteReader {
  readonly #bytes: Uint8Array;
  #position = 0;

  constructor(bytes: Uint8Array) {
    // Node's Buffer is a Uint8Array too, except that its `slice` shares memory where others copy.
    this.#bytes = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
  }

  get remaining(): number {
    return this.#bytes.length - this.#position;
  }

  byte(): number {
    const value = this.#bytes[this.#position++];
    if (value === undefined) throw new Error('Message ends too early');
    return value;
  }

  uint(): number {
    let value = 0;
    let scale = 1;
    for (;;) {
      const byte = this.byte();
      value += (byte & 0x7f) * scale;
      if (value > Number.MAX_SAFE_INTEGER) throw new Error('Number out of range');
      if (byte < 0x80) return value;
      scale *= 0x80;
      if (scale > 2 ** 56) throw new Error('Number out of range');
    }
  }

  /**
   * A length that is about to be looped over. Every item takes at least one byte, so a count beyond
   * what is left is a lie, and refusing it here stops a tiny message from asking for huge work.
   */
  count(): number {
    const count = this.uint();
    if (count > this.remaining) throw new Error('Message ends too early');
    return count;
  }

  float(): number {
    const start = this.#take(8);
    return new DataView(this.#bytes.buffer, this.#bytes.byteOffset + start, 8).getFloat64(0, true);
  }

  bytes(): Uint8Array<ArrayBuffer> {
    const length = this.uint();
    const start = this.#take(length);
    return this.#bytes.slice(start, start + length) as Uint8Array<ArrayBuffer>;
  }

  rest(): Uint8Array<ArrayBuffer> {
    const start = this.#take(this.remaining);
    return this.#bytes.slice(start) as Uint8Array<ArrayBuffer>;
  }

  string(): string {
    return decoder.decode(this.bytes());
  }

  #take(length: number): number {
    if (length > this.remaining) throw new Error('Message ends too early');
    const start = this.#position;
    this.#position += length;
    return start;
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
