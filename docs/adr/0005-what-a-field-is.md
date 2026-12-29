# 5. Choose what a field is by what must not be torn apart

**Problem.** Last write wins, but on what? If a whole shape is one field, moving a note loses the
color someone else just gave it. If x and y are separate, two drags can combine into a place where
nobody put the note.

**Decision.** A field is the smallest thing that has to stay whole.

- Position is one field, and so is size.
- Color, line, fill and font size are separate.
- `kind` doubles as the sign that a shape exists. Deleting clears only that, so other people's edits
  to the rest are not lost and undoing the deletion brings them back.
- An arrow stores which shape it points at, and where on it. Its path is worked out when it is drawn.
  Someone who drags a shape therefore writes nothing to the arrows around it, and cannot conflict with
  anyone who is editing them.
- Ink is stored in chunks of 48 points, each a field that is written once. A long stroke can be
  watched while it is drawn without being sent again from the start.
- The place in the stack is a string that sorts. There is always another between any two, and its end
  is random, so two people who insert at the same place get different strings.

**Cost.** Fields that depend on each other could be merged into a combination nobody chose. The shapes
are read so that every combination is valid, and a missing or malformed value falls back to a default.
