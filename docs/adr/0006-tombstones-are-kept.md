# 6. Keep tombstones forever

**Problem.** A deleted shape or letter has to leave something behind. Otherwise a copy that still has
it looks like a copy with something new, and the deleted thing comes back.

**Decision.** Never remove the traces. A deleted shape keeps its fields, and a deleted letter keeps its
place in the tree without its character. The one exception is the bytes of a picture, which are
cleared when it is deleted.

**Alternatives.** They could be dropped once every copy has seen the deletion. But nobody knows who all
the copies are: one may be a file in an old email. Any rule such as "after 30 days" is a promise that
somebody's laptop will eventually break, by quietly bringing back what was deleted.

**Cost.** A board only grows. Runs of deleted letters are stored as one number, and a deleted shape is
around a hundred bytes, so a board has to be used very hard before this matters. The way out, for one
that is, would be copying what is visible into a new board.
