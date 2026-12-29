import type { Doc } from '@driftless/crdt';
import { diffText } from './text-edit.ts';

/**
 * Makes a board look like another one, by writing whatever is different.
 *
 * Going back in time is therefore an edit like any other. It has new stamps, it reaches everyone, it
 * merges with what they do meanwhile, and one undo takes it back.
 */
export function restoreShapes(doc: Doc, past: Doc): void {
  doc.transact(() => {
    for (const id of new Set([...doc.entities.keys(), ...past.entities.keys()])) {
      const isThere = past.get(id, 'kind') !== undefined;
      if (isThere) copyFields(doc, past, id);
      else if (doc.get(id, 'kind') !== undefined) {
        doc.set(id, 'kind', undefined);
        doc.set(id, 'data', undefined);
      }
    }
  });
}

function copyFields(doc: Doc, past: Doc, id: string): void {
  const [now, then] = [doc.entities.get(id), past.entities.get(id)];
  const keys = new Set([...(now?.registers.keys() ?? []), ...(then?.registers.keys() ?? [])]);
  for (const key of keys) doc.set(id, key, past.get(id, key));
  for (const key of new Set([...(now?.texts.keys() ?? []), ...(then?.texts.keys() ?? [])])) {
    const [old, wanted] = [
      doc.text(id, key)?.toString() ?? '',
      past.text(id, key)?.toString() ?? '',
    ];
    const change = diffText(old, wanted, 0);
    if (!change) continue;
    const { at, removed, inserted } = change;
    if (removed > 0) doc.removeText(id, key, at, removed);
    if (inserted) doc.insertText(id, key, at, inserted);
  }
}
