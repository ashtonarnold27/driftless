import type { Editor } from '@driftless/board';
import { useSyncExternalStore } from 'react';

/**
 * Follows one derived value of the editor. The component renders again only when that value changes,
 * so a toolbar does not re-render sixty times a second during a drag. `read` must give back a
 * primitive, or an object that stays the same while nothing has changed.
 */
export function useEditor<T>(editor: Editor, read: (editor: Editor) => T): T {
  return useSyncExternalStore(
    (listener) => editor.onChange(listener),
    () => read(editor),
  );
}
