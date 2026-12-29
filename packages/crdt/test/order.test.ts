import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isOrderKey, keyBetween, keysBetween } from '../src/index.ts';

describe('stacking order', async () => {
  it('always finds room, wherever the insertions land', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { maxLength: 80 }),
        (spots) => {
          const keys: string[] = [];
          for (const spot of spots) {
            const at = Math.round(spot * keys.length);
            keys.splice(at, 0, keyBetween(keys[at - 1] ?? null, keys[at] ?? null));
          }
          expect(keys).toEqual([...new Set(keys)].sort());
          expect(keys.every(isOrderKey)).toBe(true);
        },
      ),
    );
  });

  it('stays short when thousands of shapes are added on top', () => {
    let key: string | null = null;
    for (let i = 0; i < 20_000; i++) key = keyBetween(key, null);
    expect(key?.length).toBe(7);
  });

  it('fits a large paste between two neighbours with short keys', () => {
    const low = keyBetween(null, null);
    const high = keyBetween(low, null);
    const keys = keysBetween(low, high, 1000);
    expect([low, ...keys, high]).toEqual([...new Set([low, ...keys, high])].sort());
    expect(Math.max(...keys.map((key) => key.length))).toBeLessThan(40);
  });
});
