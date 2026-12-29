/** The single replacement that turns one string into another. */
export interface TextChange {
  readonly at: number;
  readonly removed: number;
  readonly inserted: string;
}

/**
 * Works out what somebody typed from the text before and after.
 *
 * With "aa" becoming "aaa" the letter could have gone in three places. The caret settles it: typing
 * leaves the caret just after what was typed, so nothing beyond it has changed.
 */
export function diffText(before: string, after: string, caret: number): TextChange | null {
  if (before === after) return null;
  const tail = after.length - caret;
  let end = 0;
  const longestEnd = Math.min(tail, before.length);
  while (end < longestEnd && before.at(-1 - end) === after.at(-1 - end)) end++;
  let at = 0;
  const longestStart = Math.min(before.length, after.length) - end;
  while (at < longestStart && before[at] === after[at]) at++;
  // Both halves of an emoji have to change together.
  if (at > 0 && isHighSurrogate(before.charCodeAt(at - 1))) at--;
  if (end > 0 && isLowSurrogate(before.charCodeAt(before.length - end))) end--;
  return { at, removed: before.length - end - at, inserted: after.slice(at, after.length - end) };
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code < 0xdc00;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code < 0xe000;
}
