import { type Doc, decodeDelta, encodeDelta, type Stamp } from '../src/index.ts';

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
      nodes: [...text.preorder()].map((n) => [stamp(n.stamp), n.char, n.side, stamp(n.removed)]),
    })),
  }));
}

/** Copies what `to` is missing, through the byte format, as the network would. */
export function send(from: Doc, to: Doc): void {
  to.merge(decodeDelta(encodeDelta(from.deltaSince(to.vector))));
}

export function syncAll(docs: readonly Doc[]): void {
  for (const from of docs) for (const to of docs) if (from !== to) send(from, to);
  for (const from of docs) for (const to of docs) if (from !== to) send(from, to);
}
