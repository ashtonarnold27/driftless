import { type Editor, TOOLS, type Tool } from '@driftless/board';
import { TOOL_KEYS } from '../stage/shortcuts.ts';
import { Icon, TOOL_NAMES } from './icons.tsx';
import { useEditor } from './use-editor.ts';

const KEYS = Object.fromEntries(
  Object.entries(TOOL_KEYS).map(([key, tool]) => [tool, key.toUpperCase()]),
);

export function ToolRail({ editor }: { editor: Editor }) {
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
    <div className="rail" role="toolbar" aria-label="Tools">
      {TOOLS.slice(0, 2).map(button)}
      <hr />
      {TOOLS.slice(2).map(button)}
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
