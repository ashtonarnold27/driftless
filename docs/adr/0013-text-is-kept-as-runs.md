# 13. Keep text as runs, and check it against the plain version

**Problem.** [Decision 4](0004-text-is-a-fugue-tree.md) kept one object for every character ever typed. A
[comparison with Yjs](../performance.md) showed what that costs: boards took twice as long to open, and
finding a place in a text meant walking over all of it.

**Decision.** Keep the same tree, but not as nodes. Nearly all typing is a chain in which each character
hangs from the right of the last. A chain is one `Run`: a first stamp, a string, and what it hangs from.

- **A run is cut wherever the tree branches.** So other runs hang only from the left of a run's first
  character or the right of its last, and no character inside a run needs to be looked at to place
  something.
- **Two ways to find a run.** By stamp, with a binary search in the list of what one replica wrote. By
  offset, with a list of blocks of up to 64 neighbouring runs, each of which knows how much text it holds.
- **Deltas are made of the same runs,** so opening a board no longer takes strings apart and puts them
  together again.

**Is it the same tree?** It is the kind of change that is easy to get almost right. The old version, one
node per character and a recursive walk, is now 70 lines
[in the tests](../../packages/crdt/test/letter-tree.ts). Random histories by three people are played into
the real one, and both have to read the same, letter for letter and at every offset. Each rule for
placing a run was also broken on purpose, and the tests noticed every time.

**Alternatives.** A balanced tree would find an offset in logarithmic time. The two-level list is a third
of the code, and in a text of 100,000 characters in 9,500 pieces a keystroke takes one microsecond.

**Cost.** Around 500 lines where there were 220. Two people typing in the same place at once is the slow
case, because the end of the other's branch has to be found by walking down it.
