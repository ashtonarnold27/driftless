import { VersionVector } from '@driftless/crdt';
import { decodeFrame, encodeFrame, type Frame, type SealedWrite } from '@driftless/sync';
import type { Store } from './store.ts';

export interface BoardOptions {
  readonly store: Store;
  /** How long to wait after a change before writing it down. */
  readonly saveDelay: number;
  readonly maxBoardBytes: number;
  /** Ask for a summary once this much has been added to the last one, or as much again as it is long. */
  readonly tailBytes: number;
  readonly log: (message: string) => void;
}

/** Somebody connected to a board, as the board sees them. */
export interface Member {
  readonly id: number;
  readonly send: (frame: Uint8Array) => void;
}

interface Kept extends Pick<SealedWrite, 'base' | 'to'> {
  /** The frame as it arrived, which is also what is stored and what is sent on. */
  readonly bytes: Uint8Array;
}

export type Verdict = 'kept' | 'known' | 'gap' | 'full';

/** What a full board still accepts, so that people can delete things until it is not full. */
const SMALL_CHANGE = 16 * 1024;
/** After a failed save, wait this many times longer than usual before trying again. */
const RETRY = 10;
/** Many small writes make opening a board slow even when they are not large together. */
const MAX_TAIL = 1000;
/** Whoever was asked for a summary may have left, so after this long somebody else is asked. */
const PATIENCE = 20_000;

/**
 * One board, as a list of writes that this process cannot read.
 *
 * Each write says in plain numbers what it builds on and how far it goes. That is enough to give
 * everyone exactly what they lack, to refuse a write with something missing under it, and to know
 * when one write covers others, which can then be thrown away.
 */
export class SealedBoard {
  readonly address: string;
  readonly #options: BoardOptions;
  readonly #vector = new VersionVector();
  readonly #members = new Map<number, Member>();
  /** Members that have said what they have. The others would not know what to do with a new write. */
  readonly #caughtUp = new Set<number>();
  #kept: Kept[] = [];
  #size = 0;
  /** The part of the size that the last summary accounts for. */
  #summarySize = 0;
  #askedAt = Number.NEGATIVE_INFINITY;
  #lastMember = 0;
  /** Kept in memory, but not yet on disk. */
  #unsaved: Uint8Array[] = [];
  /** The file no longer matches the list, so adding to the end of it would not do. */
  #mustRewrite = false;
  #timer: NodeJS.Timeout | null = null;
  #work: Promise<void> = Promise.resolve();

  private constructor(address: string, options: BoardOptions) {
    this.address = address;
    this.#options = options;
  }

  static async load(address: string, options: BoardOptions): Promise<SealedBoard> {
    const { records, isWhole } = await options.store.read(address);
    const board = new SealedBoard(address, options);
    for (const bytes of records) {
      const frame = decodeFrame(bytes);
      if (frame.type !== 'write') throw new Error('The file holds something that is not a write');
      board.#keep({ base: frame.base, to: frame.to, bytes });
    }
    board.#unsaved = [];
    board.#mustRewrite = !isWhole;
    return board;
  }

  get people(): number {
    return this.#members.size;
  }

  get size(): number {
    return this.#size;
  }

  /** How many separate writes a newcomer is sent. */
  get length(): number {
    return this.#kept.length;
  }

  get isSaved(): boolean {
    return this.#unsaved.length === 0 && !this.#mustRewrite;
  }

  join(send: (frame: Uint8Array) => void): Member {
    const member = { id: ++this.#lastMember, send };
    this.#members.set(member.id, member);
    member.send(this.#greeting());
    this.#tellOthers(member, { type: 'joined' });
    return member;
  }

  leave(member: Member): void {
    if (!this.#members.delete(member.id)) return;
    this.#caughtUp.delete(member.id);
    this.#tellOthers(member, { type: 'left', member: member.id });
  }

  heartbeat(): void {
    const greeting = this.#greeting();
    for (const member of this.#members.values()) member.send(greeting);
  }

  /** Deals with whatever a member says. Returns what became of it if it was a write. */
  receive(member: Member, frame: Frame, bytes: Uint8Array): Verdict | null {
    if (frame.type === 'have') {
      this.#caughtUp.add(member.id);
      for (const { to, bytes: kept } of this.#kept) {
        if (!frame.vector.dominates(to)) member.send(kept);
      }
      return null;
    }
    if (frame.type === 'signal') {
      this.#tellOthers(member, { type: 'signal', member: member.id, box: frame.box });
      return null;
    }
    if (frame.type !== 'write') throw new Error(`A relay does not expect "${frame.type}"`);
    return this.#write(member, frame, bytes);
  }

  #write(member: Member, write: SealedWrite, bytes: Uint8Array): Verdict {
    const isSummary = write.base.size === 0;
    // Refused, or the list would have a hole that nobody could fill.
    if (!this.#vector.dominates(write.base)) {
      member.send(this.#greeting());
      return 'gap';
    }
    const isNews = !this.#vector.dominates(write.to);
    if (!isNews && !(isSummary && this.#kept.length > 1)) return 'known';
    if (!this.#hasRoomFor(bytes.length, isSummary)) return 'full';

    // A copy, because what a socket hands over is often a small piece of a much larger buffer.
    const kept = new Uint8Array(bytes);
    this.#keep({ base: write.base, to: write.to, bytes: kept });
    this.#save();
    if (isNews) {
      for (const other of this.#members.values()) {
        if (other !== member && this.#caughtUp.has(other.id)) other.send(kept);
      }
    }
    this.#askForSummary(member);
    return 'kept';
  }

  #keep(entry: Kept): void {
    if (entry.base.size === 0) {
      // It builds on nothing, so by itself it brings anybody up to `to`. Whatever goes no further
      // than that has nothing left to add.
      const { to } = entry;
      const rest = this.#kept.filter((older) => !to.dominates(older.to));
      if (this.#kept.length > 0) this.#mustRewrite = true;
      // First, because what is left may build on it.
      this.#kept = [entry, ...rest];
      this.#summarySize = entry.bytes.length;
      this.#size = this.#kept.reduce((sum, { bytes }) => sum + bytes.length, 0);
      this.#askedAt = Number.NEGATIVE_INFINITY;
    } else {
      this.#kept.push(entry);
      this.#size += entry.bytes.length;
    }
    this.#unsaved.push(entry.bytes);
    this.#vector.merge(entry.to);
  }

  #hasRoomFor(length: number, isSummary: boolean): boolean {
    const { maxBoardBytes } = this.#options;
    if (isSummary) return length <= maxBoardBytes * 1.25;
    if (this.#size <= maxBoardBytes) return true;
    return length <= SMALL_CHANGE && this.#size <= maxBoardBytes * 1.25;
  }

  #askForSummary(member: Member): void {
    const { tailBytes, maxBoardBytes } = this.#options;
    const tail = this.#size - this.#summarySize;
    const isLong =
      this.#kept.length > MAX_TAIL ||
      tail > Math.max(tailBytes, this.#summarySize) ||
      (this.#size > maxBoardBytes && this.#kept.length > 1);
    if (!isLong || Date.now() - this.#askedAt < PATIENCE) return;
    this.#askedAt = Date.now();
    // Whoever just wrote is certainly there, and has nearly everything.
    member.send(encodeFrame({ type: 'summarize' }));
  }

  #greeting(): Uint8Array {
    return encodeFrame({ type: 'have', vector: this.#vector });
  }

  #tellOthers(member: Member, frame: Frame): void {
    const bytes = encodeFrame(frame);
    for (const other of this.#members.values()) if (other !== member) other.send(bytes);
  }

  #save(): void {
    this.#timer ??= setTimeout(() => void this.save(), this.#options.saveDelay);
  }

  save(): Promise<void> {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#work = this.#work.then(() => this.#writeDown());
    return this.#work;
  }

  async #writeDown(): Promise<void> {
    if (this.isSaved) return;
    const { store, log, saveDelay } = this.#options;
    const [added, isRewrite] = [this.#unsaved, this.#mustRewrite];
    this.#unsaved = [];
    this.#mustRewrite = false;
    try {
      if (isRewrite) {
        await store.replace(
          this.address,
          this.#kept.map(({ bytes }) => bytes),
        );
      } else {
        await store.append(this.address, added);
      }
    } catch (error) {
      // Everyone on the board still has a copy, so this is worth reporting but not worth stopping
      // for. Part of it may have been written, so the whole file has to be made again.
      this.#mustRewrite = true;
      log(`Could not save ${this.address}: ${error}`);
      this.#timer ??= setTimeout(() => void this.save(), saveDelay * RETRY);
    }
  }

  dispose(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }
}
