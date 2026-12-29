import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { qrCode } from '../src/ui/qr.ts';

/** Paints a code as a scanner would see it, and gives it to somebody else's scanner. */
function scan(code: boolean[][], damage = 0): string | undefined {
  const [scale, margin] = [4, 4];
  const size = (code.length + margin * 2) * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [column, row] = [Math.floor(x / scale) - margin, Math.floor(y / scale) - margin];
      // A blot in the lower right, where there is no corner mark.
      // A blot on the right edge, below the corner mark and clear of what a scanner takes its aim by.
      const isBlot =
        column < code.length &&
        column >= code.length - 4 &&
        row >= code.length - damage &&
        row < code.length;
      if (code[row]?.[column] || isBlot) pixels.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
    }
  }
  return jsQR(pixels, size, size)?.data;
}

describe('QR codes', () => {
  it('can be read by somebody else, at every size', () => {
    const sizes = new Set<number>();
    for (let length = 1; length <= 666; length += 7) {
      const text = Array.from({ length }, (_, i) => 'https://a.b/#é'[(i * 5) % 14]).join('');
      if (new TextEncoder().encode(text).length > 666) break;
      const code = qrCode(text);
      sizes.add(code.length);
      expect(scan(code)).toBe(text);
    }
    expect(sizes.size).toBe(20);
  });

  it('can be read when a part of it is covered', () => {
    const link = `https://ashtonarnold27.github.io/driftless/#/b/${'Zk3'.repeat(20)}`;
    expect(scan(qrCode(link), 20)).toBe(link);
  });

  it('refuses what does not fit', () => {
    expect(qrCode('a'.repeat(666))).toHaveLength(97);
    expect(() => qrCode('a'.repeat(667))).toThrow(/Too long/);
  });
});
