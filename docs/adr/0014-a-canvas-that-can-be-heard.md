# 14. Say in words what the canvas shows

**Problem.** A board is drawn on a canvas, which to a screen reader is one blank picture. And almost
everything on it was done with a pointer. Somebody who cannot see, or cannot use a mouse, had nothing.

**Decision.** Three things, all fed by the same editor as the pointer.

- **An outline.** Every shape has a sentence, such as "Black arrow from Tea to Milk", and a hidden list
  holds them in reading order: rows from the top, each from left to right, and every arrow right after the
  shape that it leaves. A flow chart therefore reads as a flow.
- **A voice.** A live region says what just happened, whoever or whatever made it happen: which shape is
  selected, where it moved, what was deleted, who arrived. It waits for a short silence first, so a drag is
  one sentence.
- **Keys for what only a pointer could do.** Tab goes through the shapes in the order of the outline and
  moves the board to show each one. Enter writes in a shape, or puts down a new one in a free place. C
  connects two shapes.

**Tab must not become a trap.** After the last shape it goes on to the rest of the page, and Escape lets go
of the board at any point.

**Alternatives.** A real, invisible element for each shape over the canvas would give focus and reading for
free. It would also bring back the cost for which a canvas was chosen: thousands of elements to move on
every frame.

**Cost.** Drawing by hand has no keys, and a drawing is only ever called a drawing. The outline stops after
200 shapes. The browser tests make a diagram without a pointer and run axe over every page, but nobody who
depends on a screen reader has tried it yet.
