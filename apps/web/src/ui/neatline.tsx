import type { Editor } from '@driftless/board';
import { useEffect, useRef } from 'react';
import { useEditor } from './use-editor.ts';

/** A round number of units whose length on screen is between `least` and about 2.5 times that. */
function roundStep(zoom: number, least: number): number {
  const units = least / zoom;
  const power = 10 ** Math.floor(Math.log10(units));
  const digit = [1, 2, 5, 10].find((step) => step * power >= units) ?? 10;
  return digit * power;
}

/**
 * The frame of a printed map: ticks along the top and left with their coordinates, so that two
 * people on a call can say where they are.
 */
export function Neatline({ editor }: { editor: Editor }) {
  const top = useRef<HTMLCanvasElement>(null);
  const left = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let request = 0;
    const paint = () => {
      request = 0;
      const { camera, view } = editor;
      const step = roundStep(camera.zoom, 90);
      for (const [canvas, axis] of [
        [top.current, 'x'],
        [left.current, 'y'],
      ] as const) {
        const context = canvas?.getContext('2d');
        if (!canvas || !context) continue;
        const length = axis === 'x' ? view.w : view.h;
        const ratio = window.devicePixelRatio || 1;
        const depth = 18;
        const [w, h] = axis === 'x' ? [length, depth] : [depth, length];
        if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
          canvas.width = Math.round(w * ratio);
          canvas.height = Math.round(h * ratio);
          canvas.style.width = `${w}px`;
          canvas.style.height = `${h}px`;
        }
        const style = getComputedStyle(canvas);
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.clearRect(0, 0, w, h);
        context.fillStyle = style.color;
        context.font = `10px ${style.fontFamily}`;
        const first = Math.floor(camera[axis] / step) * step;
        for (let at = first; (at - camera[axis]) * camera.zoom < length; at += step) {
          const place = Math.round((at - camera[axis]) * camera.zoom);
          const label = String(Math.round(at));
          if (axis === 'x') {
            context.fillRect(place, depth - 6, 1, 6);
            if (place > 4) context.fillText(label, place + 4, 11);
          } else {
            context.fillRect(depth - 6, place, 6, 1);
            context.save();
            context.translate(10, place - 4);
            context.rotate(-Math.PI / 2);
            context.fillText(label, 0, 1);
            context.restore();
          }
          for (let i = 1; i < 5; i++) {
            const small = place + (step * camera.zoom * i) / 5;
            if (axis === 'x') context.fillRect(Math.round(small), depth - 3, 1, 3);
            else context.fillRect(depth - 3, Math.round(small), 3, 1);
          }
        }
      }
    };
    const schedule = () => {
      request ||= requestAnimationFrame(paint);
    };
    const theme = new MutationObserver(schedule);
    theme.observe(document.documentElement, { attributeFilter: ['data-palette'] });
    const stop = editor.onChange(schedule);
    schedule();
    return () => {
      stop();
      theme.disconnect();
      cancelAnimationFrame(request);
    };
  }, [editor]);

  return (
    <>
      <canvas ref={top} className="ticks ticks-top" aria-hidden="true" />
      <canvas ref={left} className="ticks ticks-left" aria-hidden="true" />
    </>
  );
}

/** The scale bar at the foot of a map, which here also says and sets the zoom. */
export function ScaleBar({ editor }: { editor: Editor }) {
  const zoom = useEditor(editor, ({ camera }) => camera.zoom);
  const units = roundStep(zoom, 56);
  return (
    <div className="scale">
      <button type="button" aria-label="Zoom out" onClick={() => editor.zoomTo(zoom / 1.25)}>
        −
      </button>
      <button
        type="button"
        className="scale-value"
        title="Back to 100%"
        onClick={() => editor.zoomTo(1)}
      >
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" aria-label="Zoom in" onClick={() => editor.zoomTo(zoom * 1.25)}>
        +
      </button>
      <div className="scale-bar" style={{ width: units * zoom }} aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <span className="scale-units">{units}</span>
      <button type="button" className="scale-fit" onClick={() => editor.zoomToFit()}>
        Fit
      </button>
    </div>
  );
}
