# 12. History is a chain of deltas

**Problem.** People want to see how a board looked an hour ago, and go back to it. But this engine
[stores state, not a log](0002-state-not-a-log.md): what has been overwritten is gone.

**Decision.** Every three seconds while something is changing, take the delta since the last time and keep
it. A delta says what is different between two versions, so a chain of them, replayed up to some point,
is the board at that point. It needed no new kind of data and no new format.

**Thinning.** The chain gets coarser with age: every ten seconds of the last hour, every five minutes of
the last day, then every six hours, then every week. Leaving out a moment is replaying the chain and
taking a delta over the longer stretch, which drops whatever was overwritten on the way. A property test
checks that the moments which stay look exactly as before.

**Going back is an edit.** Restoring compares the board with its past and writes every field that is
different, with new stamps. So it reaches everyone, merges with what they are doing meanwhile, and is
undone in one step like anything else. Putting the old state back in place would have done none of that:
the next message from anybody else would have brought the present back.

The page uses the same function to show the past. It has a second document that is made to look like one
moment after another, and the ordinary canvas draws it with an editor that refuses to write.

**Alternatives.** Whole copies are simpler, but a board with pictures may be megabytes, and a copy every
few seconds is out of the question. Keeping every write would show who did what, at the price of the log
that decision 2 avoids.

**Cost.** Each browser records on its own, only while it has the board open, and does not share what it
recorded. Somebody new sees the board as it is and not how it came to be. Going backward replays the
chain from the start, which takes longer on a board with many pictures.
