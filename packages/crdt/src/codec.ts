import { ByteReader, ByteWriter } from './bytes.ts';
import { MAX_CLOCK, MAX_REPLICA, type Stamp, sameStamp, VersionVector } from './clock.ts';
import type { Delta, EntityDelta, InsertDelta, RegisterDelta, TextDelta } from './delta.ts';
import type { Side } from './text.ts';
import type { Value } from './value.ts';

/**
 * The byte format for deltas, used on the network and on disk alike. See docs/format.md.
 *
 * A message opens with a table of the replicas and field names it mentions, so that each one is
 * spelled out once. Typed text is stored as runs, because one person's typing is almost always a
 * chain of characters with consecutive clocks.
 */

const FORMAT = 1;

const TAG = {
  absent: 0,
  null: 1,
  false: 2,
  true: 3,
  positive: 4,
  negative: 5,
  /** Numbers with up to two decimals, which covers every coordinate the board writes. */
  hundredths: 6,
  negativeHundredths: 7,
  float: 8,
  string: 9,
  bytes: 10,
  list: 11,
} as const;

const MAX_DEPTH = 8;

export function encodeVector(vector: VersionVector): Uint8Array<ArrayBuffer> {
  const out = new ByteWriter();
  writeVector(out, vector);
  return out.finish();
}

export function decodeVector(bytes: Uint8Array): VersionVector {
  return readVector(new ByteReader(bytes));
}

export function writeVector(out: ByteWriter, vector: VersionVector): void {
  out.uint(vector.size);
  for (const [replica, clock] of vector.entries()) {
    out.uint(replica);
    out.uint(clock);
  }
}

export function readVector(input: ByteReader): VersionVector {
  const entries: [number, number][] = [];
  for (let left = input.count(); left > 0; left--) {
    const replica = readReplica(input);
    entries.push([replica, readClock(input)]);
  }
  return new VersionVector(entries);
}

export function encodeDelta(delta: Delta): Uint8Array<ArrayBuffer> {
  const replicas = new Table<number>();
  const keys = new Table<string>();
  const body = new ByteWriter();
  const context: Tables = { replicas, keys };

  // Only what moved is written. The rest of `to` is the same as `base`.
  const advanced = [...delta.to.entries()].filter(([id, clock]) => clock > delta.base.get(id));
  body.uint(advanced.length);
  for (const [replica, clock] of advanced) {
    body.uint(replicas.index(replica));
    body.uint(clock - delta.base.get(replica));
  }
  body.uint(delta.entities.length);
  for (const entity of delta.entities) writeEntity(body, entity, context);

  const out = new ByteWriter();
  out.byte(FORMAT);
  writeVector(out, delta.base);
  out.uint(replicas.items.length);
  for (const replica of replicas.items) out.uint(replica);
  out.uint(keys.items.length);
  for (const key of keys.items) out.string(key);
  out.raw(body.finish());
  return out.finish();
}

export function decodeDelta(bytes: Uint8Array): Delta {
  const input = new ByteReader(bytes);
  const format = input.byte();
  if (format !== FORMAT) throw new Error(`Unknown format ${format}`);
  const base = readVector(input);
  const replicas = readList(input, () => readReplica(input));
  const keys = readList(input, () => input.string());
  const context: ReadTables = { replicas, keys };

  const to = base.clone();
  for (let left = input.count(); left > 0; left--) {
    const replica = lookup(replicas, input.uint());
    const clock = base.get(replica) + input.uint();
    if (clock > MAX_CLOCK) throw new Error('Clock out of range');
    to.observe(replica, clock);
  }
  const entities = readList(input, () => readEntity(input, context));
  if (input.remaining > 0) throw new Error('Message has bytes left over');
  return { base, to, entities };
}

interface Tables {
  readonly replicas: Table<number>;
  readonly keys: Table<string>;
}

interface ReadTables {
  readonly replicas: readonly number[];
  readonly keys: readonly string[];
}

class Table<T> {
  readonly items: T[] = [];
  readonly #indexes = new Map<T, number>();

  index(item: T): number {
    let index = this.#indexes.get(item);
    if (index === undefined) {
      index = this.items.push(item) - 1;
      this.#indexes.set(item, index);
    }
    return index;
  }
}

function writeEntity(out: ByteWriter, entity: EntityDelta, tables: Tables): void {
  out.string(entity.id);
  out.uint(entity.registers.length);
  for (const { key, stamp, value } of entity.registers) {
    out.uint(tables.keys.index(key));
    writeStamp(out, stamp, tables);
    writeValue(out, value);
  }
  out.uint(entity.texts.length);
  for (const text of entity.texts) writeText(out, text, tables);
}

function readEntity(input: ByteReader, tables: ReadTables): EntityDelta {
  const id = input.string();
  const registers = readList(input, (): RegisterDelta => {
    const key = lookup(tables.keys, input.uint());
    const stamp = readStamp(input, tables);
    return { key, stamp, value: readValue(input, 0) };
  });
  const texts = readList(input, () => readText(input, tables));
  return { id, registers, texts };
}

interface Run {
  readonly first: InsertDelta;
  last: Stamp;
  length: number;
  chars: string | null;
}

/** Joins characters that one replica typed one after another. */
function toRuns(inserts: readonly InsertDelta[]): Run[] {
  const runs: Run[] = [];
  for (const insert of inserts) {
    const run = runs.at(-1);
    const follows =
      run &&
      insert.side === 'right' &&
      insert.parent !== null &&
      sameStamp(insert.parent, run.last) &&
      insert.stamp.replica === run.last.replica &&
      insert.stamp.clock === run.last.clock + 1 &&
      (insert.char === null) === (run.chars === null);
    if (follows) {
      run.last = insert.stamp;
      run.length++;
      if (run.chars !== null) run.chars += insert.char;
    } else {
      runs.push({ first: insert, last: insert.stamp, length: 1, chars: insert.char });
    }
  }
  return runs;
}

const RUN = { left: 1, hasParent: 2, deleted: 4 } as const;

function writeText(out: ByteWriter, text: TextDelta, tables: Tables): void {
  out.uint(tables.keys.index(text.key));
  const runs = toRuns(text.inserts);
  out.uint(runs.length);
  for (const { first, length, chars } of runs) {
    out.byte(
      (first.side === 'left' ? RUN.left : 0) |
        (first.parent ? RUN.hasParent : 0) |
        (chars === null ? RUN.deleted : 0),
    );
    writeStamp(out, first.stamp, tables);
    if (first.parent) writeStamp(out, first.parent, tables);
    if (chars === null) out.uint(length);
    else out.string(chars);
  }
  out.uint(text.removes.length);
  for (const { target, stamp } of text.removes) {
    writeStamp(out, target, tables);
    writeStamp(out, stamp, tables);
  }
}

function readText(input: ByteReader, tables: ReadTables): TextDelta {
  const key = lookup(tables.keys, input.uint());
  const inserts: InsertDelta[] = [];
  for (let left = input.count(); left > 0; left--) {
    const flags = input.byte();
    let side: Side = flags & RUN.left ? 'left' : 'right';
    let stamp = readStamp(input, tables);
    let parent = flags & RUN.hasParent ? readStamp(input, tables) : null;
    let chars: Iterable<string | null>;
    if (flags & RUN.deleted) {
      const length = input.uint();
      if (length > MAX_DELETED_RUN) throw new Error('Deleted run is too long');
      chars = Array<null>(length).fill(null);
    } else {
      chars = input.string();
    }
    for (const char of chars) {
      inserts.push({ stamp, parent, side, char });
      parent = stamp;
      side = 'right';
      stamp = { clock: stamp.clock + 1, replica: stamp.replica };
    }
  }
  const removes = readList(input, () => {
    const target = readStamp(input, tables);
    return { target, stamp: readStamp(input, tables) };
  });
  return { key, inserts, removes };
}

/** A deleted run is only a number on the wire, so it needs a ceiling of its own. */
const MAX_DELETED_RUN = 1_000_000;

function writeStamp(out: ByteWriter, stamp: Stamp, tables: Tables): void {
  out.uint(tables.replicas.index(stamp.replica));
  out.uint(stamp.clock);
}

function readStamp(input: ByteReader, tables: ReadTables): Stamp {
  const replica = lookup(tables.replicas, input.uint());
  return { replica, clock: readClock(input) };
}

function readClock(input: ByteReader): number {
  const clock = input.uint();
  if (clock > MAX_CLOCK) throw new Error('Clock out of range');
  return clock;
}

function readReplica(input: ByteReader): number {
  const replica = input.uint();
  if (replica === 0 || replica > MAX_REPLICA) throw new Error('Replica id out of range');
  return replica;
}

function writeValue(out: ByteWriter, value: Value | undefined): void {
  if (value === undefined) out.byte(TAG.absent);
  else if (value === null) out.byte(TAG.null);
  else if (typeof value === 'boolean') out.byte(value ? TAG.true : TAG.false);
  else if (typeof value === 'number') writeNumber(out, value);
  else if (typeof value === 'string') {
    out.byte(TAG.string);
    out.string(value);
  } else if (value instanceof Uint8Array) {
    out.byte(TAG.bytes);
    out.bytes(value);
  } else {
    out.byte(TAG.list);
    out.uint(value.length);
    for (const item of value) writeValue(out, item);
  }
}

function writeNumber(out: ByteWriter, value: number): void {
  const size = Math.abs(value);
  const hundredths = Math.round(size * 100);
  if (Object.is(value, -0) || size > 2 ** 40) {
    out.byte(TAG.float);
    out.float(value);
  } else if (Number.isInteger(value)) {
    out.byte(value < 0 ? TAG.negative : TAG.positive);
    out.uint(size);
  } else if (hundredths / 100 === size) {
    out.byte(value < 0 ? TAG.negativeHundredths : TAG.hundredths);
    out.uint(hundredths);
  } else {
    out.byte(TAG.float);
    out.float(value);
  }
}

function readValue(input: ByteReader, depth: number): Value | undefined {
  const tag = input.byte();
  switch (tag) {
    case TAG.absent:
      return undefined;
    case TAG.null:
      return null;
    case TAG.false:
      return false;
    case TAG.true:
      return true;
    case TAG.positive:
      return input.uint();
    case TAG.negative:
      return -input.uint();
    case TAG.hundredths:
      return input.uint() / 100;
    case TAG.negativeHundredths:
      return -input.uint() / 100;
    case TAG.float:
      return input.float();
    case TAG.string:
      return input.string();
    case TAG.bytes:
      return input.bytes();
    case TAG.list: {
      if (depth >= MAX_DEPTH) throw new Error('List is nested too deeply');
      return readList(input, () => readValue(input, depth + 1) ?? null);
    }
    default:
      throw new Error(`Unknown value tag ${tag}`);
  }
}

function readList<T>(input: ByteReader, read: () => T): T[] {
  const items: T[] = [];
  for (let left = input.count(); left > 0; left--) items.push(read());
  return items;
}

function lookup<T>(table: readonly T[], index: number): T {
  const item = table[index];
  if (item === undefined) throw new Error('Message refers past the end of its table');
  return item;
}
