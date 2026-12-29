# 2. Store state, not a log of operations

**Problem.** Most CRDTs keep every operation, or something close to it. Dragging a shape across the
board writes its position hundreds of times, and all but the last are worthless.

**Decision.** Keep only the winning write of each field, with its stamp. A stamp says who wrote it and
when in their own count, so a version vector is enough to tell whether another copy has it. A
difference between two copies is worked out by looking, not by replaying.

**Why that is safe.** A delta says which writes it builds on and which it brings the receiver up to. It
may leave out a write that has since been overwritten, because the write that replaced it has a higher
stamp and is either in the same delta or already there.

**Cost.** There is no history to scroll back through. When that was wanted, it had to be
[recorded separately](0012-history-is-a-chain-of-deltas.md). Finding a difference means looking at every entity, so while editing the room
notes which ones changed and looks only at those.
