/**
 * Draws a QR code (ISO/IEC 18004), so that a phone can open a link without anybody typing it.
 *
 * Only what links need: bytes, the middle-low level of error correction, which survives 15% damage,
 * and sizes up to 20, which hold 666 bytes. Returns rows of modules, true for dark.
 */
export function qrCode(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version = LAYOUTS.findIndex((_, i) => capacity(i + 1) >= bytes.length) + 1;
  if (version === 0) throw new Error('Too long for a QR code');
  const codewords = protect(pack(bytes, version), version);
  const candidates = MASKS.map((_, mask) => draw(codewords, version, mask));
  // The standard asks for the mask that gives a scanner the least trouble.
  const penalties = candidates.map(penalty);
  return candidates[penalties.indexOf(Math.min(...penalties))] as boolean[][];
}

/** For each version: how many bytes of error correction a block has, and how many blocks there are. */
const LAYOUTS: readonly (readonly [correction: number, blocks: number])[] = [
  [10, 1],
  [16, 1],
  [26, 1],
  [18, 2],
  [24, 2],
  [16, 4],
  [18, 4],
  [22, 4],
  [22, 5],
  [26, 5],
  [30, 5],
  [22, 8],
  [22, 9],
  [24, 9],
  [24, 10],
  [28, 10],
  [28, 11],
  [26, 13],
  [26, 14],
  [26, 16],
];

/** Which modules are flipped, so that no accidental pattern confuses a scanner. */
const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

const sizeOf = (version: number) => version * 4 + 17;

/** All the codewords in a code: what is left of the square after the fixed patterns, in bytes. */
function totalCodewords(version: number): number {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const patterns = Math.floor(version / 7) + 2;
    modules -= (25 * patterns - 10) * patterns - 55;
    if (version >= 7) modules -= 36;
  }
  return Math.floor(modules / 8);
}

function dataCodewords(version: number): number {
  const [correction, blocks] = LAYOUTS[version - 1] as readonly [number, number];
  return totalCodewords(version) - correction * blocks;
}

const lengthBits = (version: number) => (version < 10 ? 8 : 16);

const capacity = (version: number) =>
  Math.floor((dataCodewords(version) * 8 - 4 - lengthBits(version)) / 8);

/** The text with its length in front, filled up to the size of the code. */
function pack(bytes: Uint8Array, version: number): Uint8Array {
  const bits: number[] = [];
  const add = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  const BYTE_MODE = 4;
  add(BYTE_MODE, 4);
  add(bytes.length, lengthBits(version));
  for (const byte of bytes) add(byte, 8);
  const size = dataCodewords(version);
  add(0, Math.min(4, size * 8 - bits.length));
  add(0, -bits.length & 7);
  const packed = Uint8Array.from({ length: bits.length / 8 }, (_, i) =>
    bits.slice(i * 8, i * 8 + 8).reduce((byte, bit) => byte * 2 + bit, 0),
  );
  return Uint8Array.from({ length: size }, (_, i) =>
    i < packed.length ? (packed[i] as number) : (i - packed.length) % 2 === 0 ? 0xec : 0x11,
  );
}

/** Splits the data into blocks, adds error correction to each, and deals them out in turns. */
function protect(data: Uint8Array, version: number): Uint8Array {
  const [correction, count] = LAYOUTS[version - 1] as readonly [number, number];
  const short = Math.floor(data.length / count);
  const longer = data.length % count;
  const blocks: Uint8Array[] = [];
  for (let i = 0, at = 0; i < count; i++) {
    // The last ones hold a byte more if it does not come out even.
    const end = at + short + (i < count - longer ? 0 : 1);
    blocks.push(data.subarray(at, end));
    at = end;
  }
  const generator = reedSolomonGenerator(correction);
  const checks = blocks.map((block) => remainder(block, generator));
  const deal = (hands: Uint8Array[], rounds: number) =>
    Array.from({ length: rounds }, (_, i) =>
      hands.flatMap((hand) => (i < hand.length ? [hand[i] as number] : [])),
    ).flat();
  return Uint8Array.from([...deal(blocks, short + 1), ...deal(checks, correction)]);
}

/** Multiplies in the field of 256 elements that QR codes calculate in. */
function multiply(a: number, b: number): number {
  let product = 0;
  for (let i = 7; i >= 0; i--) {
    product = (product << 1) ^ ((product >> 7) * 0x11d);
    product ^= ((b >> i) & 1) * a;
  }
  return product;
}

/** (x - 1)(x - 2)(x - 4) and so on, without the leading 1. */
function reedSolomonGenerator(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = multiply(result[j] as number, root) ^ (result[j + 1] ?? 0);
    }
    root = multiply(root, 2);
  }
  return result;
}

function remainder(data: Uint8Array, generator: Uint8Array): Uint8Array {
  const result = new Uint8Array(generator.length);
  for (const byte of data) {
    const factor = byte ^ (result[0] as number);
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < result.length; i++) {
      result[i] = (result[i] as number) ^ multiply(generator[i] as number, factor);
    }
  }
  return result;
}

function draw(codewords: Uint8Array, version: number, mask: number): boolean[][] {
  const size = sizeOf(version);
  /** Undefined where data goes. */
  const grid = Array.from({ length: size }, () => new Array<boolean | undefined>(size));
  const set = (x: number, y: number, isDark: boolean) => {
    const row = grid[y];
    if (row && x >= 0 && x < size) row[x] = isDark;
  };

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const square = (cx: number, cy: number, reach: number, isDark: (ring: number) => boolean) => {
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        set(cx + dx, cy + dy, isDark(Math.max(Math.abs(dx), Math.abs(dy))));
      }
    }
  };
  const alignment = alignmentPlaces(version);
  const last = alignment.length - 1;
  for (const [i, x] of alignment.entries()) {
    for (const [j, y] of alignment.entries()) {
      const isCorner = (i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);
      if (!isCorner) square(x, y, 2, (ring) => ring !== 1);
    }
  }
  for (const [x, y] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const) {
    square(x, y, 4, (ring) => ring !== 2 && ring !== 4);
  }

  const format = formatBits(mask);
  const bit = (value: number, i: number) => ((value >> i) & 1) === 1;
  for (let i = 0; i < 15; i++) {
    const isDark = bit(format, i);
    // Twice, so that one damaged corner does not cost everything. Both step over the dotted lines.
    set(8, i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, isDark);
    set(i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i, 8, isDark);
  }
  set(8, size - 8, true);
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const [a, b] = [size - 11 + (i % 3), Math.floor(i / 3)];
      set(a, b, bit(bits, i));
      set(b, a, bit(bits, i));
    }
  }

  // The data snakes up and down in columns two wide, from the right, around whatever is there.
  let at = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const isUpward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const y = isUpward ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (grid[y]?.[x] !== undefined) continue;
        const isDark = at < codewords.length * 8 && bit(codewords[at >> 3] as number, 7 - (at & 7));
        set(x, y, isDark !== MASKS[mask]?.(x, y));
        at++;
      }
    }
  }
  return grid as boolean[][];
}

function alignmentPlaces(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const end = sizeOf(version) - 7;
  return [6, ...Array.from({ length: count - 1 }, (_, i) => end - (count - 2 - i) * step)];
}

/** The mask and the level of error correction, which is zero for the one used here. */
function formatBits(mask: number): number {
  let rest = mask;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
  return ((mask << 10) | rest) ^ 0x5412;
}

function versionBits(version: number): number {
  let rest = version;
  for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >> 11) * 0x1f25);
  return (version << 12) | rest;
}

/** How hard a code is to scan: long runs, solid squares, false corners, and too much of one colour. */
function penalty(grid: boolean[][]): number {
  const size = grid.length;
  const columns = grid.map((_, x) => grid.map((row) => row[x] as boolean));
  let total = 0;
  for (const line of [...grid, ...columns]) {
    const text = line.map((isDark) => (isDark ? '1' : '0')).join('');
    for (const [run] of text.matchAll(/0{5,}|1{5,}/g)) total += run.length - 2;
    total += (text.match(/(?=0000(1011101))|(?=(1011101)0000)/g)?.length ?? 0) * 40;
  }
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const colour = grid[y]?.[x];
      if (colour) dark++;
      const isSquare =
        x > 0 &&
        y > 0 &&
        grid[y]?.[x - 1] === colour &&
        grid[y - 1]?.[x] === colour &&
        grid[y - 1]?.[x - 1] === colour;
      if (isSquare) total += 3;
    }
  }
  return total + Math.floor(Math.abs((dark / size ** 2) * 100 - 50) / 5) * 10;
}
