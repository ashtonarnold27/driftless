# 1. Write the CRDT instead of using a library

**Problem.** Copies that are edited apart have to end up the same. Yjs, Automerge and Loro all solve
this, and a product with a deadline should use one of them.

**Decision.** Write it here. Understanding the merge is the purpose of this project, and a whiteboard
needs little: fields where the last write wins, short texts, and no nesting or lists. Stacking order,
which looks like a list, is a sortable string on each shape.

**Alternatives.** Operational transformation needs a server that puts operations in order, which rules
out two tabs with no server and a file sent by email. Locking a shape while it is edited cannot work
offline.

**Cost.** Correctness is ours to prove. Property tests do most of that work, and the engine was
broken on purpose in several places to check that they notice. It also takes twice as long as
Yjs to open a board ([measured](../performance.md)).
