import { compareStamps, type Stamp, StampMap, sameStamp } from './clock.ts';

/**
 * Text that several people can type into at once.
 *
 * This is the tree form of Fugue (Weidner and Kleppmann, "The Art of the Fugue", 2023). Every
 * character is a node that remembers which character it was typed next to, and on which side. The
 * text is the tree read left to right. Two people typing in the same place grow two separate
 * branches, so their words land one after the other and never letter by letter.
 *
 * A deleted character stays in the tree as an empty node, because somebody offline may be about to
 * send a character that hangs from it.
 */

export type Side = 'left' | 'right';

export interface CharNode {
  readonly stamp: Stamp;
  /** One code point, or null once deleted. */
  char: string | null;
  /** Null for the root, which stands before the first character. */
  readonly parent: CharNode | null;
  readonly side: Side;
  /** The earliest deletion known. Keeping the smallest makes concurrent deletions agree. */
  removed: Stamp | null;
  readonly left: CharNode[];
  readonly right: CharNode[];
}

/** A place between two characters that survives edits around it. */
export type Anchor = Stamp | null;

function createNode(
  stamp: Stamp,
  char: string | null,
  parent: CharNode | null,
  side: Side,
): CharNode {
  return { stamp, char, parent, side, removed: null, left: [], right: [] };
}

function insertSorted(siblings: CharNode[], node: CharNode): void {
  let index = siblings.length;
  while (index > 0 && compareStamps((siblings[index - 1] as CharNode).stamp, node.stamp) > 0) {
    index--;
  }
  siblings.splice(index, 0, node);
}

export class TextSequence {
  readonly #root = createNode({ clock: 0, replica: 0 }, null, null, 'right');
  readonly #nodes = new StampMap<CharNode>();
  /** The tree read left to right, rebuilt on demand after a change. */
  #order: CharNode[] | null = [];
  #string: string | null = '';
  /** Where the last character went in `#order`. The next one usually hangs from it. */
  #lastIndex = -1;

  toString(): string {
    this.#string ??= this.#ordered()
      .map((node) => node.char ?? '')
      .join('');
    return this.#string;
  }

  /** Characters ever typed, including deleted ones. */
  get nodeCount(): number {
    return this.#nodes.size;
  }

  node(stamp: Stamp): CharNode | undefined {
    return this.#nodes.get(stamp);
  }

  /** Inserts at an offset in UTF-16 units, the unit that text fields count in. */
  insert(offset: number, content: string, mint: () => Stamp): CharNode[] {
    return this.#insertAfter(this.#nodeBefore(offset), content, mint);
  }

  /** Inserts beside a character even if that character has been deleted. */
  insertBeside(stamp: Stamp, content: string, mint: () => Stamp): CharNode[] {
    return this.#insertAfter(this.node(stamp) ?? this.#root, content, mint);
  }

  /** The visible characters that a range covers, in UTF-16 units. */
  range(offset: number, length: number): CharNode[] {
    const found: CharNode[] = [];
    let position = 0;
    for (const node of this.#ordered()) {
      if (node.char === null) continue;
      if (position >= offset + length) break;
      if (position >= offset) found.push(node);
      position += node.char.length;
    }
    return found;
  }

  /** Adds a character that another replica typed. Its parent must already be here. */
  integrate(stamp: Stamp, char: string | null, parent: Stamp | null, side: Side): void {
    if (this.node(stamp)) return;
    const parentNode = parent === null ? this.#root : this.node(parent);
    if (!parentNode) throw new Error('A character arrived before the one it hangs from');
    this.#attach(createNode(stamp, char, parentNode, side));
  }

  remove(target: Stamp, stamp: Stamp): boolean {
    const node = this.node(target);
    if (!node) throw new Error('A deletion arrived before the character it deletes');
    if (node.removed && compareStamps(node.removed, stamp) <= 0) return false;
    node.removed = stamp;
    node.char = null;
    this.#string = null;
    return true;
  }

  /** The anchor just after the character that ends at `offset`. */
  anchorAt(offset: number): Anchor {
    const node = this.#nodeBefore(offset);
    return node === this.#root ? null : node.stamp;
  }

  offsetOf(anchor: Anchor): number {
    if (anchor === null) return 0;
    let position = 0;
    for (const node of this.#ordered()) {
      position += node.char?.length ?? 0;
      if (sameStamp(node.stamp, anchor)) return position;
    }
    return position;
  }

  /** Every node, each one after the node that it hangs from. */
  *preorder(): Generator<CharNode> {
    const stack = [...this.#root.right].reverse();
    for (let node = stack.pop(); node; node = stack.pop()) {
      yield node;
      for (let i = node.right.length - 1; i >= 0; i--) stack.push(node.right[i] as CharNode);
      for (let i = node.left.length - 1; i >= 0; i--) stack.push(node.left[i] as CharNode);
    }
  }

  #insertAfter(origin: CharNode, content: string, mint: () => Stamp): CharNode[] {
    const added: CharNode[] = [];
    let previous = origin;
    for (const char of content) {
      let node: CharNode;
      if (previous.right.length === 0) {
        node = createNode(mint(), char, previous, 'right');
      } else {
        // The origin already has text after it, so hang from the left of whatever comes next. That
        // neighbour is inside the origin's right branch, which means its left side is empty.
        const order = this.#ordered();
        const next = previous === this.#root ? order[0] : order[order.indexOf(previous) + 1];
        node = createNode(mint(), char, next as CharNode, 'left');
      }
      this.#attach(node);
      added.push(node);
      previous = node;
    }
    return added;
  }

  #attach(node: CharNode): void {
    const parent = node.parent as CharNode;
    const siblings = node.side === 'left' ? parent.left : parent.right;
    // An only child stands right beside its parent, so there is no need to read the tree again.
    if (this.#order && siblings.length === 0) this.#place(node, this.#order);
    else this.#order = null;
    insertSorted(siblings, node);
    this.#nodes.set(node.stamp, node);
    this.#string = null;
  }

  #place(node: CharNode, order: CharNode[]): void {
    const parent = node.parent as CharNode;
    // The root is not in the order, and its place comes out as -1, which is just what is needed.
    const at = order[this.#lastIndex] === parent ? this.#lastIndex : order.indexOf(parent);
    this.#lastIndex = node.side === 'left' ? at : at + 1;
    order.splice(this.#lastIndex, 0, node);
  }

  #nodeBefore(offset: number): CharNode {
    let position = 0;
    let previous = this.#root;
    for (const node of this.#ordered()) {
      if (node.char === null) continue;
      if (position + node.char.length > offset) break;
      position += node.char.length;
      previous = node;
    }
    return previous;
  }

  #ordered(): CharNode[] {
    if (this.#order) return this.#order;
    // Typing makes long chains of right children, so recursion would overflow the stack.
    const order: CharNode[] = [];
    const stack: { node: CharNode; opened: boolean }[] = [];
    const push = (siblings: CharNode[]) => {
      for (let i = siblings.length - 1; i >= 0; i--) {
        stack.push({ node: siblings[i] as CharNode, opened: false });
      }
    };
    push(this.#root.right);
    for (let frame = stack.pop(); frame; frame = stack.pop()) {
      const { node, opened } = frame;
      if (opened) {
        order.push(node);
        continue;
      }
      push(node.right);
      stack.push({ node, opened: true });
      push(node.left);
    }
    this.#order = order;
    return order;
  }
}
