# 8. The relay is a peer that can read

_Replaced by [decision 10](0010-the-relay-cannot-read.md). Kept because the reasoning, and the hole in it, are
worth reading._

**Problem.** Two browsers cannot easily reach each other, and somebody has to have the board when only
one person is online.

**Decision.** The relay runs the same `Room` as a tab. It merges what it receives, so it can answer
someone who was away with exactly what they miss, and it can refuse something malformed before that
reaches anyone else.

**Alternatives.** An encrypted relay that stores messages it cannot read would be better for privacy.
But it could not combine them, so it would have to keep every message and send all of them to each
newcomer, or trust clients to replace them with summaries. Direct connections between browsers still
need a server for introductions, and fail behind some routers.

**Cost.** Whoever runs the relay can read the boards on it. The app says that sharing sends a copy, and
a board that is not shared never leaves the browser. The relay is one process: it could be split by
board id, since boards have nothing to do with each other, but nothing here does that.
