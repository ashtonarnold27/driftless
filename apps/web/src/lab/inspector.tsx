import { type Doc, stampKey, type Value, VersionVector } from '@driftless/crdt';
import { describeStamp, type Lab } from './lab.ts';

interface Cell {
  readonly value: string;
  readonly stamp: string;
  readonly key: string;
}

const NAMES: Readonly<Record<string, string>> = {
  kind: 'kind',
  at: 'position',
  size: 'size',
  color: 'color',
  z: 'stacking',
  font: 'font size',
  text: 'text',
};

/** Shows a shape as each copy stores it, which is the whole explanation of how a merge is decided. */
export function Inspector({ lab, id }: { lab: Lab; id: string | null }) {
  const [a, b] = lab.copies;
  const rows = id ? readRows(a.doc, b.doc, id) : [];
  return (
    <div className="inspector">
      <div className="inspector-head">
        <h2>What each copy has stored</h2>
        <p>
          <Behind from={b.doc} to={a.doc} letter="A" />
          <Behind from={a.doc} to={b.doc} letter="B" />
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="inspector-empty">Select a shape to see its fields.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Copy A</th>
              <th scope="col" title="Who wrote it, and that copy's counter at the time">
                Written by
              </th>
              <th scope="col">Copy B</th>
              <th scope="col">Written by</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ name, left, right }) => (
              <tr key={name} data-differs={left?.key !== right?.key || undefined}>
                <th scope="row">{NAMES[name] ?? name}</th>
                <td>{left?.value ?? ''}</td>
                <td className="stamp">{left?.stamp ?? ''}</td>
                <td>{right?.value ?? ''}</td>
                <td className="stamp">{right?.stamp ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Behind({ from, to, letter }: { from: Doc; to: Doc; letter: string }) {
  let missing = 0;
  const has = to.vector;
  for (const [replica, clock] of from.vector.entries()) {
    missing += Math.max(clock - has.get(replica), 0);
  }
  return (
    <span data-behind={missing > 0 || undefined}>
      Copy {letter}{' '}
      {missing > 0
        ? `is missing ${missing} ${missing === 1 ? 'write' : 'writes'}`
        : 'is up to date'}
    </span>
  );
}

function readRows(a: Doc, b: Doc, id: string) {
  const [first, second] = [a.entities.get(id), b.entities.get(id)];
  const names = new Set([...(first?.registers.keys() ?? []), ...(second?.registers.keys() ?? [])]);
  const rows = [...names]
    .filter((name) => !/^p\d+$/.test(name))
    .map((name) => ({ name, left: readRegister(a, id, name), right: readRegister(b, id, name) }));
  const [left, right] = [readText(a, id), readText(b, id)];
  if (left || right) rows.unshift({ name: 'text', left, right });
  // Whatever differs is what the reader came to see.
  return rows.sort(
    (x, y) => Number(y.left?.key !== y.right?.key) - Number(x.left?.key !== x.right?.key),
  );
}

function readRegister(doc: Doc, id: string, name: string): Cell | null {
  const register = doc.register(id, name);
  if (!register) return null;
  const { value, stamp } = register;
  return { value: show(name, value), stamp: describeStamp(stamp), key: stampKey(stamp) };
}

function readText(doc: Doc, id: string): Cell | null {
  const text = doc.text(id, 'text');
  if (!text) return null;
  const seen = new VersionVector();
  const { inserts, removes } = text.changesSince(seen.clone());
  for (const { stamp, length } of [...inserts, ...removes]) {
    seen.observe(stamp.replica, stamp.clock + length - 1);
  }
  const parts = [...seen.entries()].sort(([x], [y]) => x - y);
  const stamp = parts.map(([replica, clock]) => describeStamp({ replica, clock })).join(', ');
  return { value: `“${text.toString()}”`, stamp, key: `${stamp}${text.toString()}` };
}

function show(name: string, value: Value | undefined): string {
  if (value === undefined) return name === 'kind' ? 'deleted' : 'cleared';
  if (value instanceof Uint8Array) return `${value.length} bytes`;
  if (Array.isArray(value))
    return value.map((item) => (typeof item === 'number' ? Math.round(item) : item)).join(', ');
  return String(value);
}
