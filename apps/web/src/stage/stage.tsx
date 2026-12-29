import { type Editor, type Point, THEMES, type ThemeName } from '@driftless/board';
import type { Room } from '@driftless/sync';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { type Person, readPeople } from '../session/people.ts';
import { loadBoardFont, measureText } from './measure.ts';
import { Overlay } from './overlay.ts';
import { Painter } from './painter.ts';
import { addPictures, onPicture, pictureFiles } from './pictures.ts';
import { PointerControls } from './pointer.ts';
import { useShortcuts } from './shortcuts.ts';
import { TextField } from './text-field.tsx';

export interface StageProps {
  readonly editor: Editor;
  readonly room: Room;
  readonly theme: ThemeName;
  readonly label: string;
  readonly showGrid?: boolean;
  /** Where the pointer is on the board, or null once it leaves. */
  readonly onCursor?: (point: Point | null) => void;
  /** Called with everyone's latest state just before each frame. */
  readonly onPeople?: (people: readonly Person[]) => void;
  /** Called once the editor knows how large the surface is. */
  readonly onReady?: () => void;
  /** Whether keys pressed anywhere on the page belong to this board. */
  readonly ownsKeyboard?: boolean;
}

/**
 * The drawing surface. React puts the elements in place and then stays out of the way: canvases are
 * painted from an animation frame, and only when something has changed.
 */
export function Stage(props: StageProps) {
  const { editor, room, theme, label, ownsKeyboard = true } = props;
  const surface = useRef<HTMLDivElement>(null);
  const shapes = useRef<HTMLCanvasElement>(null);
  const marks = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const controls = useRef<PointerControls>(null);
  const requestPaint = useRef(() => {});

  useShortcuts(editor, ownsKeyboard, (isDown) => {
    if (!controls.current) return;
    controls.current.isSpaceDown = isDown;
    controls.current.updateCursor();
  });

  useEffect(() => {
    const element = surface.current;
    if (!element || !shapes.current || !marks.current) return;
    const canvases = [shapes.current, marks.current];
    const painter = new Painter(shapes.current);
    const overlay = new Overlay(marks.current);
    let request = 0;
    let ratio = 1;
    let density: MediaQueryList | null = null;
    let isReady = false;
    let isStale = true;
    let painted = '';
    let people = readPeople(room);
    let lastTime = 0;

    const paint = (time: number) => {
      request = 0;
      const { theme: name, showGrid = true, onPeople } = latest.current;
      if (window.devicePixelRatio !== ratio) fitCanvases();
      const { camera, view, editing } = editor;
      const key = [
        camera.x,
        camera.y,
        camera.zoom,
        view.w,
        view.h,
        ratio,
        name,
        editing,
        showGrid,
      ].join();
      if (isStale || key !== painted) {
        painter.paint(
          editor.scene,
          { camera, view, theme: THEMES[name], showGrid, editing },
          ratio,
        );
        painted = key;
        isStale = false;
      }
      onPeople?.(people);
      const elapsed = lastTime ? Math.min(time - lastTime, 100) : 16;
      const isMoving = overlay.paint(editor, people, name, ratio, elapsed);
      lastTime = isMoving ? time : 0;
      if (isMoving) schedule();
    };
    const schedule = () => {
      request ||= requestAnimationFrame(paint);
    };
    requestPaint.current = schedule;

    const fitCanvases = () => {
      const { width, height } = element.getBoundingClientRect();
      ratio = window.devicePixelRatio || 1;
      for (const canvas of canvases) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      painter.reset();
      isStale = true;
      // Moving a window to a sharper screen changes this and not its size. The query can only ask
      // about one value, so it has to be made anew each time.
      density?.removeEventListener('change', onDensity);
      density = matchMedia(`(resolution: ${ratio}dppx)`);
      density.addEventListener('change', onDensity);
      return { width, height };
    };
    const onDensity = () => {
      fitCanvases();
      schedule();
    };
    const resize = new ResizeObserver(() => {
      const { width, height } = fitCanvases();
      editor.resize({ w: width, h: height });
      if (!isReady) latest.current.onReady?.();
      isReady = true;
      // Resizing clears a canvas at once, so waiting for the next frame would flash.
      cancelAnimationFrame(request);
      paint(performance.now());
    });
    resize.observe(element);

    const pointer = new PointerControls(editor, element, (point) => {
      latest.current.onCursor?.(point && editor.toBoard(point));
    });
    controls.current = pointer;
    pointer.updateCursor();
    const stops = [
      editor.scene.onChange((_, area) => {
        painter.invalidate(area);
        isStale = true;
        schedule();
      }),
      editor.onChange(() => {
        if (!editor.isBusy) pointer.updateCursor();
        schedule();
      }),
      onPicture((data) => {
        for (const shape of editor.scene.ordered()) {
          if (shape.kind !== 'image' || shape.data !== data) continue;
          painter.invalidate(editor.scene.box(shape.id) ?? null);
          isStale = true;
        }
        schedule();
      }),
      room.presence.onChange(() => {
        people = readPeople(room);
        schedule();
      }),
    ];

    let isMounted = true;
    void loadBoardFont().then(() => {
      if (!isMounted) return;
      painter.reset();
      editor.scene.setMeasure(measureText);
    });
    return () => {
      isMounted = false;
      cancelAnimationFrame(request);
      resize.disconnect();
      density?.removeEventListener('change', onDensity);
      pointer.dispose();
      controls.current = null;
      for (const stop of stops) stop();
    };
  }, [editor, room]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new theme is a reason to repaint
  useEffect(() => requestPaint.current(), [theme]);

  return (
    <div
      ref={surface}
      className="stage"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the canvas takes the keyboard shortcuts
      tabIndex={0}
      role="application"
      aria-label={label}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const { left, top } = event.currentTarget.getBoundingClientRect();
        const at = editor.toBoard({ x: event.clientX - left, y: event.clientY - top });
        void addPictures(editor, pictureFiles(event.dataTransfer), at);
      }}
    >
      <canvas ref={shapes} />
      <canvas ref={marks} />
      <EditingLayer editor={editor} theme={theme} />
    </div>
  );
}

function EditingLayer({ editor, theme }: { editor: Editor; theme: ThemeName }) {
  // Only this layer follows every change, and only while there is text open.
  const editing = useSyncExternalStore(
    (listener) => editor.onChange(listener),
    () => (editor.editing ? `${editor.editing}:${editor.version}` : null),
  );
  return editing ? <TextField key={editor.editing} editor={editor} theme={theme} /> : null;
}
