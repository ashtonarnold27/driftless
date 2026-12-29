import { useEffect, useRef } from 'react';
import { contourLines } from '../contours.ts';

const LEVELS = [0.1, 0.17, 0.26, 0.37, 0.5, 0.65, 0.82, 1.01, 1.2];

/**
 * Two hills that drift apart and back together. Their contour lines split into two sets and merge
 * into one again, which is what the app does with a board.
 */
export function Hero() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current;
    const context = node?.getContext('2d');
    if (!node || !context) return;
    const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let request = 0;
    const paint = (time: number) => {
      const { width: w, height: h } = node.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      if (node.width !== Math.round(w * ratio)) node.width = Math.round(w * ratio);
      if (node.height !== Math.round(h * ratio)) node.height = Math.round(h * ratio);
      const t = isStill ? 5 : time / 1000;
      // On a wide page the words cover the lower left, so the hills keep to the right of them.
      const isWide = w > 760;
      const apart = h * (isWide ? 0.4 + 0.17 * Math.sin(t * 0.32) : 0.2 + 0.1 * Math.sin(t * 0.32));
      const [cx, cy] = isWide ? [w * 0.64, h * 0.46] : [w * 0.5, h * 0.22];
      const size = isWide ? h : h * 0.5;
      const hills = [
        {
          x: cx - apart * 1.1,
          y: cy - size * (0.14 + 0.05 * Math.sin(t * 0.21)),
          r: size * 0.29,
          top: 1.3,
        },
        {
          x: cx + apart,
          y: cy + size * (0.1 + 0.06 * Math.cos(t * 0.17)),
          r: size * 0.35,
          top: 1.34,
        },
      ];
      const field = (x: number, y: number) => {
        let height = 0;
        for (const hill of hills) {
          const [dx, dy] = [(x - hill.x) / hill.r, (y - hill.y) / hill.r];
          const angle = Math.atan2(dy, dx);
          const rough = 1 + 0.13 * Math.sin(angle * 3 + hill.top * 9) + 0.06 * Math.sin(angle * 7);
          height += hill.top * Math.exp((-(dx * dx + dy * dy) / 1.4) * rough);
        }
        return height;
      };
      const step = Math.max(h / 54, 6);
      const grid = { x: 0, y: 0, columns: Math.ceil(w / step), rows: Math.ceil(h / step), step };
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, w, h);
      context.strokeStyle = getComputedStyle(node).color;
      context.lineJoin = 'round';
      for (const [i, level] of LEVELS.entries()) {
        // Every fourth line is heavier, as on a real map.
        context.lineWidth = i % 4 === 1 ? 1.8 : 0.9;
        context.beginPath();
        for (const line of contourLines(field, grid, level)) {
          for (const [j, { x, y }] of line.entries()) {
            if (j === 0) context.moveTo(x, y);
            else context.lineTo(x, y);
          }
        }
        context.stroke();
      }
      if (!isStill) request = requestAnimationFrame(paint);
    };
    request = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(request);
  }, []);
  return <canvas ref={canvas} className="hero-map" aria-hidden="true" />;
}
