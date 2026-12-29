import {
  diffText,
  type Editor,
  LABEL_WIDTH,
  LINE_HEIGHT,
  lineCount,
  THEMES,
  type ThemeName,
  textArea,
  textColor,
  textSize,
  type Written,
} from '@driftless/board';
import type { Anchor, Letter } from '@driftless/crdt';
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
  /** While an input method is composing: the text as it was when that began. */
  const composing = useRef<{ text: string; letters: Letter[] } | null>(null);
  const selection = useRef<{ start: Anchor; end: Anchor }>({ start: null, end: null });
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  const shape = editor.scene.get(id) as Written | undefined;
  const text = editor.doc.text(id, 'text')?.toString() ?? '';

  const remember = () => {
    const node = field.current;
    const sequence = editor.doc.text(id, 'text');
    if (!node || !sequence || composing.current) return;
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

  const commitComposed = () => {
    const node = field.current;
    const before = composing.current;
    composing.current = null;
    if (!node || !before) return;
    const change = diffText(before.text, node.value, node.selectionEnd);
    if (!change) return;
    const caret = editor.editOlderText(id, before.letters, change);
    selection.current = { start: caret, end: caret };
    show(editor.doc.text(id, 'text')?.toString() ?? '');
    clearTimeout(pause.current);
    pause.current = setTimeout(() => editor.pauseTyping(), PAUSE);
  };

  /** Puts text in the field without losing this person's place in it. */
  const show = (next: string) => {
    const node = field.current;
    const sequence = editor.doc.text(id, 'text');
    if (!node || node.value === next) return;
    node.value = next;
    const { start, end } = selection.current;
    if (sequence) node.setSelectionRange(sequence.offsetOf(start), sequence.offsetOf(end));
  };

  // Text also changes because of others. Put it in, but not in
  // the middle of composing a character, which would break the input method.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `show` reads only refs and the document
  useLayoutEffect(() => {
    if (!composing.current) show(text);
  }, [editor, id, text]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once for each shape edited
  useEffect(() => {
    const node = field.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    node.setSelectionRange(node.value.length, node.value.length);
    remember();
    const stage = node.closest<HTMLElement>('.stage');
    return () => {
      clearTimeout(pause.current);
      // The field is gone, and with it the place on the page that the keyboard was at.
      const home: FocusOptions & { focusVisible?: boolean } = {
        preventScroll: true,
        focusVisible: false,
      };
      if (document.activeElement === document.body) stage?.focus(home);
    };
  }, [id]);

  if (!shape) return null;
  const { zoom } = editor.camera;
  const area = { ...textArea(shape) };
  if (shape.kind === 'arrow') {
    // As wide as a line of it may get, so that lines end in the same places as when it is drawn.
    area.x -= (LABEL_WIDTH - area.w) / 2;
    area.w = LABEL_WIDTH;
  }
  const { x, y } = editor.toScreen(area);
  const size = textSize(shape, measureText);
  const isPlain = shape.kind === 'text';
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
        rows={lineCount(shape, measureText)}
        spellCheck={false}
        style={{
          color: textColor(shape, THEMES[theme]),
          font: `${size}px/${LINE_HEIGHT} ${BOARD_FONT}`,
          textAlign: isPlain ? 'left' : 'center',
          whiteSpace: isPlain && shape.wrap === null ? 'pre' : 'pre-wrap',
        }}
        onInput={() => {
          if (!composing.current) commit();
        }}
        onSelect={remember}
        onCompositionStart={(event) => {
          composing.current = { text: event.currentTarget.value, letters: editor.letters(id) };
        }}
        onCompositionEnd={commitComposed}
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
