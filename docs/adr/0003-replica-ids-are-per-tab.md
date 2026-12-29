# 3. Give every tab a new replica id

**Problem.** Everything rests on one promise: a replica never uses the same counter twice. If it does,
two different writes share a stamp, and copies disagree forever without noticing.

The obvious id is one per device, saved in the browser. But two tabs would share it. So would a tab
restored from a backup, or a profile copied to a second computer, and those would start counting again
from an old number.

**Decision.** Pick 48 random bits each time a board is opened, and never store them.

**Cost.** A board's version vector gains an entry, about nine bytes, for each session that wrote
something. A thousand sessions add about 9 KB. The chance of two ids colliding among a million sessions
on one board is about 1 in 560.
