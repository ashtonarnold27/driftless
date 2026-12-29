import { describeShape, type Editor, readingOrder } from '@driftless/board';
import { useEffect, useRef, useState } from 'react';
import type { Person } from '../session/people.ts';
import { momentOf, narrate } from './narration.ts';

/** Long enough that a drag, or an arrow key held down, is one thing to say and not fifty. */
const QUIET = 150;
const OUTLINE_DELAY = 600;
/** Nobody listens to more than this, and a page with thousands of hidden items is slow. */
const OUTLINE_MAX = 200;

/**
 * Says what happens on the board to people who use a screen reader. A canvas is only a picture to
 * them, so without this the board would be silent.
 */
export function Announcer({ editor, people }: { editor: Editor; people: readonly Person[] }) {
  const [message, setMessage] = useState('');
  const known = useRef<readonly Person[]>(people);

  useEffect(() => {
    let last = momentOf(editor);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = editor.onChange(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (editor.isBusy) return;
        const now = momentOf(editor);
        const said = narrate(last, now, editor);
        last = now;
        if (said) setMessage(said);
      }, QUIET);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [editor]);

  useEffect(() => {
    const has = (list: readonly Person[], { replica }: Person) =>
      list.some((other) => other.replica === replica);
    const came = people.filter((person) => !has(known.current, person));
    const left = known.current.filter((person) => !has(people, person));
    known.current = people;
    const said = [
      ...came.map(({ name }) => `${name} is here`),
      ...left.map(({ name }) => `${name} has left`),
    ];
    if (said.length > 0) setMessage(said.join(', '));
  }, [people]);

  return (
    <p className="unseen" role="status" aria-label="What just happened">
      {message}
    </p>
  );
}

/** Everything on a board as a list, to be read like any other part of the page. */
export function Outline({ editor, label }: { editor: Editor; label: string }) {
  const [items, setItems] = useState<readonly { id: string; words: string }[]>([]);
  const [count, setCount] = useState(0);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const write = () => {
      timer = undefined;
      const { scene } = editor;
      setCount(scene.size);
      setItems(
        readingOrder(scene)
          .slice(0, OUTLINE_MAX)
          .map((shape) => ({ id: shape.id, words: describeShape(scene, shape) })),
      );
    };
    const stop = editor.scene.onChange(() => {
      timer ??= setTimeout(write, OUTLINE_DELAY);
    });
    write();
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [editor]);

  if (items.length === 0) return null;
  return (
    <ol className="unseen" aria-label={label}>
      {items.map(({ id, words }) => (
        <li key={id}>{words}</li>
      ))}
      {count > items.length && <li>And {count - items.length} more</li>}
    </ol>
  );
}
