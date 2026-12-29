/**
 * Stacking order as text.
 *
 * A shape's place in the stack is a string, compared character by character. There is always another
 * string between any two, so moving one shape never means renumbering the others. The end of each
 * key is random, which keeps two people who insert in the same gap from picking the same string.
 */

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;

/**
 * Most shapes are added on top. Halving the space above would cost a character every few shapes, so
 * the ends of the stack count up and down in fixed-width steps instead: 14 million before any growth.
 */
const WIDTH = 6;
const STEP = BASE ** 2;
const RANGE = BASE ** WIDTH;

type Random = () => number;

/** Keys also arrive from other people, and a malformed one must not reach the arithmetic below. */
export function isOrderKey(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= 256 && /^[0-9A-Za-z]*[1-9A-Za-z]$/.test(value)
  );
}

/** A key that sorts after `low` and before `high`. Null means there is nothing on that side. */
export function keyBetween(
  low: string | null,
  high: string | null,
  random: Random = Math.random,
): string {
  if (low !== null && high !== null && low >= high) {
    throw new Error(`No key fits between "${low}" and "${high}"`);
  }
  const step = stepAtEnd(low, high);
  if (step !== null) return format(step * STEP + Math.floor(random() * STEP)) + tail(random);
  return midpoint(low ?? '', high) + digit(random) + digit(random) + tail(random);
}

export function keysBetween(
  low: string | null,
  high: string | null,
  count: number,
  random: Random = Math.random,
): string[] {
  if (count <= 0) return [];
  if (high === null) {
    const keys: string[] = [];
    for (let i = 0; i < count; i++) keys.push(keyBetween(keys.at(-1) ?? low, null, random));
    return keys;
  }
  // Splitting in the middle keeps keys short: their length grows with the logarithm of the count.
  const before = Math.floor(count / 2);
  const middle = keyBetween(low, high, random);
  return [
    ...keysBetween(low, middle, before, random),
    middle,
    ...keysBetween(middle, high, count - before - 1, random),
  ];
}

function stepAtEnd(low: string | null, high: string | null): number | null {
  if (low !== null && high !== null) return null;
  const last = RANGE / STEP - 1;
  let step = Math.floor(last / 2);
  if (low !== null) step = Math.floor(parse(low) / STEP) + 1;
  if (high !== null) step = Math.floor(parse(high) / STEP) - 1;
  return step >= 0 && step <= last ? step : null;
}

/** The shortest string above `low` that stays below `high` whatever is appended to it. */
function midpoint(low: string, high: string | null): string {
  let prefix = '';
  let bounded = high !== null;
  for (let i = 0; ; i++) {
    const floor = i < low.length ? DIGITS.indexOf(low[i] as string) : -1;
    const ceiling = bounded ? DIGITS.indexOf(high?.[i] ?? '0') : BASE;
    if (ceiling - floor > 1) return prefix + DIGITS[Math.floor((floor + ceiling) / 2)];
    const next = Math.max(floor, 0);
    prefix += DIGITS[next];
    if (next < ceiling) bounded = false;
  }
}

function parse(key: string): number {
  let value = 0;
  for (let i = 0; i < WIDTH; i++) value = value * BASE + Math.max(DIGITS.indexOf(key[i] ?? '0'), 0);
  return value;
}

function format(value: number): string {
  let text = '';
  for (let rest = value; text.length < WIDTH; rest = Math.floor(rest / BASE)) {
    text = DIGITS[rest % BASE] + text;
  }
  return text;
}

function digit(random: Random): string {
  return DIGITS[Math.floor(random() * BASE)] as string;
}

/** Never zero, because nothing sorts between "a" and "a0". */
function tail(random: Random): string {
  return DIGITS[1 + Math.floor(random() * (BASE - 1))] as string;
}
