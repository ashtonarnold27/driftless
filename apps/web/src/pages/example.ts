import { isBoardId, newBoardId } from '../session/file.ts';

const KEY = 'driftless:example';
let fallback: string | null = null;

/** The id of this browser's own copy of the example board, chosen the first time it is asked for. */
export function exampleId(): string {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && isBoardId(saved)) return saved;
    const id = newBoardId();
    localStorage.setItem(KEY, id);
    return id;
  } catch {
    fallback ??= newBoardId();
    return fallback;
  }
}
