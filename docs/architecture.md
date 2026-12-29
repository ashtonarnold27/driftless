# Architecture

## One idea

Every place a board exists is a complete copy, and every copy is equal. A tab, the disk under it, a
second tab, the relay and a file attached to an email all hold the same kind of state and are brought
up to date in the same way: compare what each has seen, send what is missing, merge.

That is why there is no loading state while editing, no conflict dialog, no "reconnecting, please
wait", and no separate offline mode that could behave differently.

## The document

`packages/crdt` knows nothing about whiteboards. A document is a map from an id to an entity, and an
entity has two kinds of field:

- A **register** holds one value and the stamp of the write that put it there. The higher stamp wins.
- A **text** holds a tree of characters that merges letter by letter.

A **stamp** is a counter and the id of the copy that wrote it. Counters follow Lamport's rule: each
write is numbered one above the highest number seen so far. So a write that was made knowing about
another always beats it, and the id settles real ties the same way everywhere.

A **version vector** is the highest counter seen from each copy. Since a copy's own counters only
rise, that short list says exactly which writes somebody has.

`deltaSince(vector)` collects every register and character whose stamp the vector does not cover.
`merge(delta)` applies one. Merging is commutative, associative and idempotent, so late, repeated and
reordered messages are harmless. There is no log of operations.
([Decision 1](adr/0001-write-the-crdt.md), [decision 2](adr/0002-state-not-a-log.md).)

### What a merge can and cannot do

| Two people, at the same time                       | Result                                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| Move a note, recolor the same note                 | Both                                                                       |
| Drag the same note two ways                        | One of the two positions, whole. Never the x of one and the y of the other |
| Type in the same note                              | Both sentences, one after the other                                        |
| Delete a shape, edit it                            | Deleted. Undoing the deletion brings it back with the edit                 |
| Move a shape, reattach the arrow that points at it | Both, since the route of an arrow is worked out and not stored             |
| Bring two shapes to the front                      | Both on top, in the same order for everyone                                |

## The conversation

`packages/sync` has four messages.

```mermaid
sequenceDiagram
  participant A
  participant B
  A->>B: have {A:40, B:12}
  B->>A: have {A:31, B:15}
  A->>B: delta: A's writes 32 to 40
  B->>A: delta: B's writes 13 to 15
  Note over A,B: later, each change is sent as it happens
  A->>B: delta: A's write 41
  Note over A,B: a heartbeat repeats "have", which repairs any loss
```

- `have` states a version vector. The answer is whatever it lacks.
- `delta` carries writes, and also the vector they build on. A copy that lacks something underneath
  refuses the delta and answers with `have`, so a lost message is repaired by the next one.
- `presence` carries cursors and names. It is never stored.
- `part` is a piece of a message above 256 KB, such as a picture.

`Room` runs this for any number of connections. The relay runs the same class as a tab.

## Drawing

`packages/board` turns the document into a picture without needing a browser.

- `Scene` keeps shapes in stacking order with a spatial index, and reads again only what changed. A
  shape is an immutable object that is replaced on change, which makes it a safe cache key.
- `Editor` is everything one person can do, driven by plain pointer positions. All of the interaction
  tests run against it in Node.
- `drawShape` describes a shape as paths and lines of text. The canvas and the SVG export both draw
  from that description, so they cannot drift apart.

The page has two canvases. The lower one has the shapes and is repainted only where something looks
different: a pan slides the old picture and draws the strips that come into view. The upper one has
selections and cursors, so someone else's cursor never causes a shape to be drawn.

React renders the toolbar and dialogs, and is not involved in a frame.

## Storage

IndexedDB gets the same treatment as a person: remember which version it has, send it the difference.
After 60 differences they are merged into one. Every open tab saves on its own. That stores some
writes twice, which costs nothing when merged, and means that no tab depends on another.

The app itself is kept by a [service worker](../apps/web/worker.js), so a board opens with no network
at all and does not only survive losing one.

## The relay

One Node process with one dependency, `ws`. It loads a board when the first person arrives, merges
and forwards, writes to disk after a pause of 1.5 seconds, and lets go of the board half a minute
after the last person leaves. Files are written beside the old one and renamed over it, so a crash
leaves either the old version or the new one.

It treats everything it receives as hostile. Messages have a maximum length, each connection has a
sending allowance, boards have a maximum size, and a delta is checked completely before any of it is
applied. If it loses its disk, the boards come back from the people who have them open.
