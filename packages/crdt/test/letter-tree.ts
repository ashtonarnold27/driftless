import {
  compareStamps,
  type Side,
  type Stamp,
  stampKey,
  type TextSequence,
  VersionVector,
} from '../src/index.ts';

interface Node {
  readonly stamp: Stamp;
  char: string | null;
  readonly left: Node[];
  readonly right: Node[];
}

/**
 * The text CRDT in its plainest form: one node for every character, and the order found by walking the
 * tree. It is slow, and short enough to be checked against the paper by eye. The tests compare the real
 * one with it.
 */
export class LetterTree {
  readonly #root: Node = { stamp: { clock: 0, replica: 0 }, char: null, left: [], right: [] };
  readonly #nodes = new Map<string, Node>();

  /** Builds the tree out of everything that a real text says it holds. */
  static copy(text: TextSequence): LetterTree {
    const tree = new LetterTree();
    const { inserts, removes } = text.changesSince(new VersionVector());
    for (const { stamp, parent, side, length, text: chars } of inserts) {
      const list = chars === null ? null : [...chars];
      for (let i = 0; i < length; i++) {
        const at = { ...stamp, clock: stamp.clock + i };
        const before = i === 0 ? parent : { ...stamp, clock: at.clock - 1 };
        tree.#add(at, list?.[i] ?? null, before, i === 0 ? side : 'right');
      }
    }
    for (const { target, length } of removes) {
      for (let i = 0; i < length; i++) {
        const node = tree.#nodes.get(stampKey({ ...target, clock: target.clock + i }));
        if (node?.char !== null) throw new Error('A deleted character still says what it was');
      }
    }
    return tree;
  }

  #add(stamp: Stamp, char: string | null, parent: Stamp | null, side: Side): void {
    const node: Node = { stamp, char, left: [], right: [] };
    const on = parent ? this.#nodes.get(stampKey(parent)) : this.#root;
    if (!on) throw new Error('A character came before the one it hangs from');
    on[side].push(node);
    on[side].sort((a, b) => compareStamps(a.stamp, b.stamp));
    this.#nodes.set(stampKey(stamp), node);
  }

  /** Visible characters in reading order. */
  letters(): { stamp: Stamp; char: string }[] {
    const found: { stamp: Stamp; char: string }[] = [];
    const walk = ({ stamp, char, left, right }: Node): void => {
      left.forEach(walk);
      if (char !== null) found.push({ stamp, char });
      right.forEach(walk);
    };
    walk(this.#root);
    return found;
  }
}
