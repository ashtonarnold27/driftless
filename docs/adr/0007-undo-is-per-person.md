# 7. Undo reverses writes, not states

**Problem.** Going back to an earlier state of a shared board would take other people's work with it.

**Decision.** Each person's undo stack holds only their own writes, together with what each replaced.
Undoing writes the old value again, as a new write, but only if the field still holds what this person
put there. If someone else has changed it since, that field is skipped. A step in which everything was
skipped does nothing visible, so undo moves on to the next one.

Two details take most of the code:

- An undo has a new stamp, so a second undo would not recognise the value as its own. A small table
  remembers which earlier write each one stands for.
- A deleted letter cannot come back, because deletions are permanent. Undo types it again beside the
  old one, and remembers that later steps which mention the old letter mean the new one.

A gesture is one step, however many writes it made. So is a burst of typing. A new note and its first
words are one step together.

**Cost.** Undo can seem to skip something when someone else has just touched the same field. The
alternative, silently undoing them, is worse. Undo does not survive a reload.
