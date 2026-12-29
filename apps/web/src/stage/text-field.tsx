import {
  type BoxShape,
  diffText,
  type Editor,
  LINE_HEIGHT,
  THEMES,
  type ThemeName,
  textArea,
  textColor,
  textSize,
} from '@driftless/board';
import type { Anchor } from '@driftless/crdt';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { BOARD_FONT, measureText } from './measure.ts';

const PAUSE = 900;

/**
 * The text field that sits exactly over a shape while its words are being edited. The browser does
 * the editing, and each change is passed on as the characters that were added and removed.
 */
export function TextField({ editor, theme }: { editor: Editor; theme: ThemeName }) {
  const id = editor.editing as string;
  const field = useRef<HTMLTextAreaElement>(null);
  const isComposing = useRef(false);
  const selection = useRef<{ start: Anchor; end: Anchor }>({ start: null, end: null });
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  const shape = editor.scene.get(id) as BoxShape | undefined;
  const text = editor.doc.text(id, 'text')?.toString() ?? '';

  const remember = () => {
    const node = field.current;
    const sequence = editor.doc.text(id, 'text');
    if (!node || !sequence || isComposing.current) return;
    selection.current = {
      start: sequence.anchorAt(node.selectionStart),
      end: sequence.anchorAt(node.selectionEnd),
    };
  };

  const commit = () => {
    const node = field.current;
    if (!node) return;
    const before = editor.doc.text(id, 'text')?.toString() ?? '';
    const change = diffText(before, node.value, node.selectionEnd);
    if (change) editor.editText(id, change);
    remember();
    clearTimeout(pause.current);
    pause.current = setTimeout(() => editor.pauseTyping(), PAUSE);
  };

  // Text also changes because of others. Put it in without losing this person's place, but not in
  // the middle of composing a character, which would break the input method.
  useLayoutEffect(() => {
    const node = field.current;
    if (!node || isComposing.current || node.value === text) return;
    node.value = text;
    const sequence = editor.doc.text(id, 'text');
    if (!sequence) return;
    const { start, end } = selection.current;
    node.setSelectionRange(sequence.offsetOf(start), sequence.offsetOf(end));
  }, [editor, id, text]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once for each shape edited
  useEffect(() => {
    const node = field.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    node.setSelectionRange(node.value.length, node.value.length);
    remember();
    return () => clearTimeout(pause.current);
  }, [id]);

  if (!shape) return null;
  const { zoom } = editor.camera;
  const area = textArea(shape);
  const { x, y } = editor.toScreen(area);
  const size = textSize(shape, measureText);
  const isPlain = shape.kind === 'text';
  const lines = text.split('\n').length;
  const height = isPlain ? shape.h : area.h;

  return (
    <div
      className="text-field"
      style={{
        left: x,
        top: y,
        width: isPlain && shape.wrap === null ? shape.w + size * 2 : area.w,
        height,
        transform: `scale(${zoom})`,
        alignItems: isPlain ? 'start' : 'center',
      }}
    >
      <textarea
        ref={field}
        aria-label="Shape text"
        defaultValue={text}
        rows={lines}
        spellCheck={false}
        style={{
          color: textColor(shape, THEMES[theme]),
          font: `${size}px/${LINE_HEIGHT} ${BOARD_FONT}`,
          textAlign: isPlain ? 'left' : 'center',
          whiteSpace: isPlain && shape.wrap === null ? 'pre' : 'pre-wrap',
        }}
        onInput={() => {
          if (!isComposing.current) commit();
        }}
        onSelect={remember}
        onCompositionStart={() => {
          isComposing.current = true;
        }}
        onCompositionEnd={() => {
          isComposing.current = false;
          commit();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          const isCommand = event.ctrlKey || event.metaKey;
          if (event.key === 'Escape' || (event.key === 'Enter' && isCommand)) {
            event.preventDefault();
            editor.stopEditing();
          } else if (isCommand && event.key.toLowerCase() === 'z') {
            // The browser's own undo knows nothing of what others have typed.
            event.preventDefault();
            if (event.shiftKey) editor.redo();
            else editor.undo();
          }
        }}
      />
    </div>
  );
}
