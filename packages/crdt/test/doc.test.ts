import { describe, expect, it, vi } from 'vitest';
import { type Change, Doc } from '../src/index.ts';
import { fingerprint, send, syncAll } from './helpers.ts';

describe('registers', () => {
  it('keeps edits that two people made to different fields of one thing', () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    a.set('note', 'color', 'blue');
    a.set('note', 'at', [0, 0]);
    send(a, b);
    a.set('note', 'color', 'red');
    b.set('note', 'at', [40, 9.25]);
    syncAll([a, b]);
    expect(a.get('note', 'color')).toBe('red');
    expect(a.get('note', 'at')).toEqual([40, 9.25]);
    expect(fingerprint(a)).toEqual(fingerprint(b));
  });

  it('settles a clash the same way on both sides', () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    a.set('note', 'color', 'red');
    b.set('note', 'color', 'green');
    syncAll([a, b]);
    expect(a.get('note', 'color')).toBe('green');
    expect(b.get('note', 'color')).toBe('green');
  });

  it('lets a later write win over an earlier one that arrives after it', () => {
    const [a, b, c] = [new Doc(9), new Doc(2), new Doc(3)];
    a.set('note', 'color', 'old');
    send(a, b);
    b.set('note', 'color', 'new');
    send(b, c);
    send(a, c);
    expect(c.get('note', 'color')).toBe('new');
  });

  it('does not write when nothing changes', () => {
    const doc = new Doc(1);
    doc.set('note', 'at', [1, 2]);
    const { vector } = doc;
    doc.set('note', 'at', [1, 2]);
    expect(doc.vector.equals(vector)).toBe(true);
  });
});

describe('deltas', () => {
  it('sends only the last of many writes to a field', () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    a.set('note', 'at', [0, 0]);
    send(a, b);
    for (let x = 1; x <= 500; x++) a.set('note', 'at', [x, 0]);
    const delta = a.deltaSince(b.vector);
    expect(delta.entities).toHaveLength(1);
    expect(delta.entities[0]?.registers).toHaveLength(1);
    b.merge(delta);
    expect(b.get('note', 'at')).toEqual([500, 0]);
    expect(b.vector.equals(a.vector)).toBe(true);
  });

  it('refuses a delta that builds on something missing', () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    a.set('x', 'v', 1);
    const middle = a.vector;
    a.set('y', 'v', 2);
    expect(b.merge(a.deltaSince(middle))).toBe('gap');
    expect(b.entities.size).toBe(0);
    expect(b.merge(a.deltaSince(b.vector))).toBe('applied');
    expect(b.merge(a.deltaSince(middle))).toBe('known');
  });

  it('applies nothing from a delta that is malformed anywhere', () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    a.set('x', 'v', 1);
    a.insertText('x', 'text', 0, 'hello');
    const delta = a.deltaSince(b.vector);
    const text = delta.entities[0]?.texts[0];
    const broken = {
      ...delta,
      entities: [
        { id: 'x', registers: delta.entities[0]?.registers ?? [], texts: [] },
        {
          id: 'y',
          registers: [],
          texts: [
            {
              key: 'text',
              inserts: (text?.inserts ?? []).map((run) => ({
                ...run,
                parent: { clock: 1, replica: 5 },
              })),
              removes: [],
            },
          ],
        },
      ],
    };
    expect(() => b.merge(broken)).toThrow(/orphaned/);
    expect(b.entities.size).toBe(0);
    expect(b.vector.size).toBe(0);
  });
});

describe('transactions', () => {
  it('tells listeners once, with everything that changed', () => {
    const doc = new Doc(1);
    const listener = vi.fn<(change: Change) => void>();
    doc.onChange(listener);
    doc.transact(() => {
      doc.set('a', 'v', 1);
      doc.set('b', 'v', 2);
    }, 'test');
    expect(listener).toHaveBeenCalledTimes(1);
    const change = listener.mock.calls[0]?.[0];
    expect([...(change?.entities ?? [])]).toEqual(['a', 'b']);
    expect(change?.origin).toBe('test');
  });
});
