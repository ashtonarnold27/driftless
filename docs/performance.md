# Performance

Measured on one core of a shared cloud machine without a graphics card, with Node 22 and headless
Chromium. Treat the numbers as proportions, not promises. `npm run measure` and `npm run compare`
produce the tables.

## The engine

| Shapes |       Size |   Encode | Decode and merge | Build scene | Move one shape | Find 50 in view |
| -----: | ---------: | -------: | ---------------: | ----------: | -------------: | --------------: |
|    100 |    11.3 KB |  0.44 ms |          0.20 ms |     69.7 µs |         2.4 µs |          4.8 µs |
|  1,000 |   118.1 KB |  3.84 ms |          1.89 ms |     1.00 ms |         3.2 µs |          6.1 µs |
| 10,000 | 1,223.6 KB | 39.73 ms |         41.51 ms |    19.11 ms |        12.8 µs |          8.9 µs |

The last two columns are what happens on every frame of a drag, and they hardly grow with the board.

| What happened                                          |   Sent |
| ------------------------------------------------------ | -----: |
| A shape was dragged for 5 seconds, 600 positions, live | 6.3 KB |
| The same, done offline and sent afterwards             |   35 B |
| 600 characters were typed, 120 a second, live          | 7.1 KB |
| The same, done offline and sent afterwards             |  633 B |

The second and fourth rows are what storing state instead of a log buys. An hour of dragging things
around offline costs as much to send as where they ended up.

## Next to Yjs

Yjs is the library that most products would pick, and it is very good. This is the same work done with
both.

|                                          | Driftless |      Yjs |
| ---------------------------------------- | --------: | -------: |
| 5,000 labelled shapes: size              |  552.6 KB | 940.6 KB |
| 5,000 labelled shapes: open              |   15.8 ms |  34.0 ms |
| Growth after 10,000 moves                |       3 B |     37 B |
| 500 characters typed in places: time     |    1.0 ms |   3.1 ms |
| 500 characters typed in places: size     |    0.7 KB |   1.1 KB |
| 5,000 characters typed in places: time   |    2.7 ms |  14.4 ms |
| 5,000 characters typed in places: size   |    7.0 KB |  12.4 KB |
| 100,000 characters typed in places: time |   90.0 ms | 358.8 ms |
| 100,000 characters typed in places: size |  146.9 KB | 261.7 KB |

This is not a fair fight, and the table does not say that Driftless is better. It does much less. Yjs has
lists that can hold anything, nested types, rich text, snapshots and garbage collection, and years of use in
which other people found its mistakes. An engine made for one kind of data can leave all of that out, and
that is where the difference comes from:

- **Smaller**, because field names are written once and coordinates are hundredths.
- **Faster to open**, because the fields of a shape need no order among themselves, and a label is one
  run of typing.
- **Faster to type into**, because a text is only a text.

## The relay

Everyone moves a cursor 25 times a second, and one person on each board is dragging a shape. The times
are from one person's change to another person's copy, over the loopback network and with encryption at
both ends. They include the 33 ms for which a browser collects changes into one message. `npm run load`
does this.

| Boards | People on each | Half arrive within | 99% arrive within | Relay is busy |
| -----: | -------------: | -----------------: | ----------------: | ------------: |
|     10 |              5 |              33 ms |             35 ms |            8% |
|     50 |              5 |              34 ms |             38 ms |           23% |
|    100 |              5 |              42 ms |             57 ms |           45% |
|      1 |             25 |              34 ms |             36 ms |            6% |
|      1 |             50 |              34 ms |             40 ms |           16% |

So one small process carries 500 active people. Before boards were encrypted the relay merged every change
itself, and the same crowd kept it busy 59% of the time. Work on a single board grows with the square of
the people on it, because everyone's cursor goes to everyone else.

## Drawing

Time from one frame to the next while dragging a shape. On a 60 Hz screen, 16.7 ms is as smooth as it gets.

| Shapes in view | Repainting everything | Repainting what changed |
| -------------: | --------------------: | ----------------------: |
|          1,000 |               16.7 ms |                 16.7 ms |
|          5,000 |                 33 ms |                 16.6 ms |

## What made the difference

- **Typing 5,000 scattered characters went from 281 ms to 2.7 ms, in two steps.** Every insertion used to
  throw away the order of the letters and read it from the tree again. Putting a letter straight beside its
  parent brought it to 15 ms. Keeping runs and not letters did the rest.
  ([Decision 13](adr/0013-text-is-kept-as-runs.md).)
- **Opening 10,000 shapes went from 504 ms to about 41 ms.** First by indexing characters by two levels of
  numbers, not by a string made from both. Then by not having an object for each character at all.
- **Repainting only the area that changed** halved the frame time on crowded boards. A browser test
  compares the result with a full repaint, since the failure to fear is a stale patch of screen.
- **Sliding the canvas on a pan** means that only the strips along two edges are drawn.
