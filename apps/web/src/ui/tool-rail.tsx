import { type Editor, TOOLS, type Tool } from '@driftless/board';
import { useRef } from 'react';
import { addPictures } from '../stage/pictures.ts';
import { TOOL_KEYS } from '../stage/shortcuts.ts';
import { Icon, TOOL_NAMES } from './icons.tsx';
import { useEditor } from './use-editor.ts';

const KEYS = Object.fromEntries(
  Object.entries(TOOL_KEYS).map(([key, tool]) => [tool, key.toUpperCase()]),
);

/** Not a tool to hold, since there is nothing to do on the board itself until a file is chosen. */
function PictureButton({ editor }: { editor: Editor }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className="tool"
        aria-label="Picture"
        data-tip="Picture"
        onClick={() => input.current?.click()}
      >
        <Icon name="image" />
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label="Picture files"
        onChange={(event) => {
          void addPictures(editor, [...(event.target.files ?? [])]);
          // Choosing the same file again should add it again.
          event.target.value = '';
        }}
      />
    </>
  );
}

/** While a board is asleep, because its past is being looked at, the tools wait. */
export function ToolRail({ editor, isAsleep = false }: { editor: Editor; isAsleep?: boolean }) {
  const active = useEditor(editor, ({ tool }) => tool);
  const canUndo = useEditor(editor, ({ undoManager }) => undoManager.canUndo);
  const canRedo = useEditor(editor, ({ undoManager }) => undoManager.canRedo);
  const button = (tool: Tool) => (
    <button
      key={tool}
      type="button"
      className="tool"
      aria-label={TOOL_NAMES[tool]}
      aria-pressed={tool === active}
      data-tip={TOOL_NAMES[tool]}
      data-key={KEYS[tool]}
      onClick={() => editor.setTool(tool)}
    >
      <Icon name={tool} />
    </button>
  );
  return (
    <div className="rail" role="toolbar" aria-label="Tools" inert={isAsleep}>
      {TOOLS.slice(0, 2).map(button)}
      <hr />
      {TOOLS.slice(2).map(button)}
      <PictureButton editor={editor} />
      <hr />
      <button
        type="button"
        className="tool"
        aria-label="Undo"
        data-tip="Undo"
        disabled={!canUndo}
        onClick={() => editor.undo()}
      >
        <Icon name="undo" />
      </button>
      <button
        type="button"
        className="tool"
        aria-label="Redo"
        data-tip="Redo"
        disabled={!canRedo}
        onClick={() => editor.redo()}
      >
        <Icon name="redo" />
      </button>
    </div>
  );
}
