import { useEffect, useRef } from 'react';
import type { Lab } from './lab.ts';

/** The connection between the copies, with every message drawn as it crosses. */
export function Wire({
  lab,
  latency,
  isUrgent,
  onLatency,
}: {
  lab: Lab;
  latency: number;
  isUrgent: boolean;
  onLatency: (latency: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const node = canvas.current;
    const context = node?.getContext('2d');
    if (!node || !context) return;
    let request = 0;
    const paint = () => {
      request = 0;
      const { width: w, height: h } = node.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      node.width = Math.round(w * ratio);
      node.height = Math.round(h * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const style = getComputedStyle(node);
      const y = h / 2;
      context.strokeStyle = style.color;
      context.lineWidth = 2;
      context.beginPath();
      if (lab.isOnline) {
        context.moveTo(0, y);
        context.lineTo(w, y);
      } else {
        // Two frayed ends.
        const gap = 13;
        context.moveTo(0, y);
        context.lineTo(w / 2 - gap, y);
        context.lineTo(w / 2 - gap + 5, y - 8);
        context.moveTo(w, y);
        context.lineTo(w / 2 + gap, y);
        context.lineTo(w / 2 + gap - 5, y + 8);
      }
      context.stroke();

      const now = performance.now();
      const moving = lab.packets.filter(({ sentAt, duration }) => now - sentAt < duration);
      if (lab.isOnline) {
        for (const { toward, kind, size, sentAt, duration } of moving) {
          const t = (now - sentAt) / duration;
          const x = toward === 'right' ? t * w : w - t * w;
          const lane = toward === 'right' ? -7 : 7;
          const radius = kind === 'delta' ? Math.min(3 + Math.sqrt(size) / 6, 8) : 2;
          context.globalAlpha = kind === 'presence' ? 0.35 : 1;
          context.fillStyle = kind === 'delta' ? style.getPropertyValue('--accent') : style.color;
          context.beginPath();
          context.arc(x, y + lane, radius, 0, Math.PI * 2);
          context.fill();
        }
        context.globalAlpha = 1;
      }
      if (moving.length > 0) schedule();
    };
    const schedule = () => {
      request ||= requestAnimationFrame(paint);
    };
    const stop = lab.onChange(schedule);
    const resize = new ResizeObserver(schedule);
    resize.observe(node);
    return () => {
      stop();
      resize.disconnect();
      cancelAnimationFrame(request);
    };
  }, [lab]);

  const { isOnline } = lab;
  return (
    <div className="wire" data-online={isOnline || undefined}>
      <canvas ref={canvas} />
      <button
        type="button"
        className={isOnline ? 'secondary' : 'primary'}
        data-urgent={isUrgent || undefined}
        onClick={() => lab.setOnline(!isOnline)}
      >
        {isOnline ? 'Cut the wire' : 'Join the wire'}
      </button>
      <label>
        <span>Delay {latency} ms</span>
        <input
          type="range"
          min={0}
          max={2000}
          step={50}
          value={latency}
          onChange={(event) => onLatency(Number(event.target.value))}
        />
      </label>
      <p>
        <strong>{formatBytes(lab.bytes)}</strong> of changes sent
      </p>
    </div>
  );
}

function formatBytes(bytes: number): string {
  return bytes < 10_000 ? `${bytes.toLocaleString()} B` : `${(bytes / 1024).toFixed(1)} KB`;
}
