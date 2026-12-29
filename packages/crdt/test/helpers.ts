import {
  type Doc,
  decodeDelta,
  encodeDelta,
  type Stamp,
  type TextSequence,
  VersionVector,
} from '../src/index.ts';

/** The whole state, tombstones included, in an order that does not depend on arrival. */
export function fingerprint(doc: Doc): unknown {
  const stamp = (s: Stamp | null) => s && `${s.clock}.${s.replica}`;
  const byKey = (a: readonly [string, unknown], b: readonly [string, unknown]) =>
    a[0] < b[0] ? -1 : 1;
  return [...doc.entities].sort(byKey).map(([id, { registers, texts }]) => ({
    id,
    registers: [...registers].sort(byKey).map(([key, r]) => [key, r.value, stamp(r.stamp)]),
    texts: [...texts].sort(byKey).map(([key, text]) => ({
      key,
      text: text.toString(),
      letters: lettersOf(text),
    })),
  }));
}

/** Every character ever typed, one by one, so that how they are grouped makes no difference. */
export function lettersOf(text: TextSequence): string[] {
  const { inserts, removes } = text.changesSince(new VersionVector());
  const letters = new Map<string, string>();
  for (const { stamp, parent, side, length, text: chars } of inserts) {
    const list = chars === null ? null : [...chars];
    for (let i = 0; i < length; i++) {
      const before = i === 0 ? parent : { ...stamp, clock: stamp.clock + i - 1 };
      const on = before ? `${before.clock}.${before.replica}` : 'root';
      const key = `${stamp.clock + i}.${stamp.replica}`;
      letters.set(key, `${list?.[i] ?? 'deleted'} ${i === 0 ? side : 'right'} of ${on}`);
    }
  }
  for (const { target, stamp, length } of removes) {
    for (let i = 0; i < length; i++) {
      const key = `${target.clock + i}.${target.replica}`;
      letters.set(key, `${letters.get(key)} by ${stamp.clock + i}.${stamp.replica}`);
    }
  }
  return [...letters].map(([key, what]) => `${key}: ${what}`).sort();
}

/** Copies what `to` is missing, through the byte format, as the network would. */
export function send(from: Doc, to: Doc): void {
  to.merge(decodeDelta(encodeDelta(from.deltaSince(to.vector))));
}

export function syncAll(docs: readonly Doc[]): void {
  for (const from of docs) for (const to of docs) if (from !== to) send(from, to);
  for (const from of docs) for (const to of docs) if (from !== to) send(from, to);
}
