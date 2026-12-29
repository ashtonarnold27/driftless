import { type Editor, isWritable, parseClip, type Tool } from '@driftless/board';
import { useEffect, useRef } from 'react';
import { addPictures, pictureFiles } from './pictures.ts';

export const TOOL_KEYS: Readonly<Record<string, Tool>> = {
  v: 'select',
  h: 'hand',
  d: 'draw',
  e: 'erase',
  n: 'note',
  r: 'rect',
  o: 'ellipse',
  g: 'diamond',
  a: 'arrow',
  t: 'text',
};

const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export function useShortcuts(
  editor: Editor,
  isActive: boolean,
  onSpace: (isDown: boolean) => void,
): void {
  const space = useRef(onSpace);
  space.current = onSpace;

  /** After Escape with nothing selected, the next Tab leaves the board. */
  const isLeaving = useRef(false);

  useEffect(() => {
    if (!isActive) return;
    const abort = new AbortController();
    const { signal } = abort;
    // A key pressed with nothing focused comes from the document, which is not an element.
    const isElsewhere = ({ target }: Event) =>
      target instanceof Element &&
      target.closest('input, textarea, select, dialog, [contenteditable]') !== null;

    window.addEventListener(
      'keydown',
      (event) => {
        if (isElsewhere(event)) return;
        // On a focused button, these keys mean press.
        const isPress = event.key === ' ' || event.key === 'Enter';
        if (isPress && event.target instanceof Element && event.target.closest('button, a')) return;
        if (event.key === ' ') {
          event.preventDefault();
          if (!event.repeat) space.current(true);
          return;
        }
        if (event.key === 'Tab') {
          const isOnBoard = event.target instanceof Element && event.target.matches('.stage');
          const isStaying = isOnBoard && !isLeaving.current && !event.altKey && !event.ctrlKey;
          if (isStaying && editor.step(event.shiftKey ? -1 : 1)) event.preventDefault();
          return;
        }
        isLeaving.current = event.key === 'Escape' && editor.selection.size === 0;
        if (handleKey(editor, event)) event.preventDefault();
      },
      { signal },
    );
    window.addEventListener('focusin', () => (isLeaving.current = false), { signal });
    window.addEventListener('keyup', (event) => event.key === ' ' && space.current(false), {
      signal,
    });
    window.addEventListener('blur', () => space.current(false), { signal });

    const put = (event: ClipboardEvent, isCut: boolean) => {
      if (isElsewhere(event)) return;
      const clip = editor.copy();
      if (!clip) return;
      event.clipboardData?.setData('text/plain', JSON.stringify(clip));
      event.preventDefault();
      if (isCut) editor.removeSelected();
    };
    window.addEventListener('copy', (event) => put(event, false), { signal });
    window.addEventListener('cut', (event) => put(event, true), { signal });
    window.addEventListener(
      'paste',
      (event) => {
        if (isElsewhere(event)) return;
        if (editor.isReadOnly) return;
        const source = event.clipboardData?.getData('text/plain') ?? '';
        const clip = parseClip(source);
        const files = pictureFiles(event.clipboardData);
        event.preventDefault();
        if (clip) editor.paste(clip);
        else if (files.length > 0) void addPictures(editor, files);
        else if (source.trim()) pasteText(editor, source.trim().slice(0, 5000));
      },
      { signal },
    );
    return () => abort.abort();
  }, [editor, isActive]);
}

function pasteText(editor: Editor, text: string): void {
  const { x, y, w, h } = editor.visible;
  editor.setTool('select');
  editor.doc.transact(() => {
    const at = { x: x + w / 2 - 160, y: y + h / 2 - 40 };
    const id = editor.create('text', at, text.length > 40 ? { wrap: 320 } : {});
    editor.doc.insertText(id, 'text', 0, text);
  });
}

/** Returns true if the key meant something. */
function handleKey(editor: Editor, event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase();
  if (event.ctrlKey || event.metaKey) return handleCommand(editor, key, event.shiftKey);
  if (event.altKey) return false;
  const arrow = ARROWS[event.key];
  if (arrow) {
    const step = event.shiftKey ? 10 : 1;
    if (editor.selection.size > 0) editor.nudge(arrow[0] * step, arrow[1] * step);
    else editor.panBy(-arrow[0] * 60, -arrow[1] * 60);
    return true;
  }
  if (event.shiftKey) {
    if (event.code === 'Digit1') editor.zoomToFit();
    else if (event.code === 'Digit2' && editor.selection.size > 0)
      editor.zoomToFit(editor.selection);
    else if (event.code === 'Digit0') editor.zoomTo(1);
    else return false;
    return true;
  }
  const tool = TOOL_KEYS[key];
  if (tool) {
    editor.setTool(tool);
    return true;
  }
  if (key === 'delete' || key === 'backspace') editor.removeSelected();
  else if (key === 'escape') {
    if (editor.isBusy) editor.cancel();
    else if (editor.connecting) editor.stopConnecting();
    else if (editor.tool !== 'select') editor.setTool('select');
    else editor.select([]);
  } else if (key === 'enter' && editor.tool !== 'select') return editor.place();
  else if (key === 'enter') {
    const [shape, another] = editor.selected();
    if (!shape || another || !isWritable(shape)) return false;
    editor.startEditing(shape.id);
  } else if (key === 'c') return editor.connect();
  else if (key === ']') editor.restack('forward');
  else if (key === '[') editor.restack('backward');
  else return false;
  return true;
}

function handleCommand(editor: Editor, key: string, shift: boolean): boolean {
  if (key === 'z') {
    if (shift) editor.redo();
    else editor.undo();
  } else if (key === 'y') editor.redo();
  else if (key === 'a') editor.selectAll();
  else if (key === 'd') editor.duplicate();
  else if (key === '=' || key === '+') editor.zoomTo(editor.camera.zoom * 1.25);
  else if (key === '-') editor.zoomTo(editor.camera.zoom / 1.25);
  else if (key === '0') editor.zoomTo(1);
  else return false;
  return true;
}
