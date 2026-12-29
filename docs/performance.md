# Performance

Measured on one core of a shared cloud machine without a graphics card, with Node 22 and headless
Chromium. Treat the numbers as proportions, not promises. `npm run measure` and `npm run compare`
produce the tables.

## The engine

| Shapes |       Size |    Encode | Decode and merge | Build scene | Move one shape | Find 50 in view |
| -----: | ---------: | --------: | ---------------: | ----------: | -------------: | --------------: |
|    100 |    11.3 KB |   0.53 ms |          0.94 ms |     71.3 µs |         2.4 µs |          4.7 µs |
|  1,000 |   118.1 KB |   4.51 ms |         16.44 ms |     0.95 ms |         3.2 µs |          6.2 µs |
| 10,000 | 1,223.6 KB | 104.88 ms |        180.64 ms |    23.68 ms |        12.9 µs |          8.4 µs |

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

Yjs is the library that most products would pick, and it is very good. Doing the same work with both
shows what a much smaller engine gives up.

|                                        | Driftless |      Yjs |
| -------------------------------------- | --------: | -------: |
| 5,000 labelled shapes: size            |  552.6 KB | 940.6 KB |
| 5,000 labelled shapes: open            |   75.3 ms |  31.7 ms |
| Growth after 10,000 moves              |       3 B |     37 B |
| 500 characters typed in places: time   |    0.6 ms |   2.4 ms |
| 500 characters typed in places: size   |    0.9 KB |   1.2 KB |
| 5,000 characters typed in places: time |   14.7 ms |  16.2 ms |
| 5,000 characters typed in places: size |    8.8 KB |  12.4 KB |

- **Smaller**, because the format is made for this shape of data: field names are written once, and
  coordinates are hundredths.
- **Slower to open**, by about two times. Every character is an object here. Yjs keeps a run of typing
  as one item.
- **Level at typing, up to a point.** Finding an offset still walks the text, so a keystroke costs time
  in proportion to its length. At 5,000 characters that is about 3 µs and cannot be felt. A word
  processor would want a balanced tree of runs.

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

- **Typing 5,000 scattered characters went from 281 ms to 15 ms.** Every insertion used to throw away
  the order of the letters and read it from the tree again. But a character that is its parent's only
  child stands right beside it, so it can be put straight in its place. A property test compares the
  result with a copy that reads the whole tree afresh.
- **Merging a board of 10,000 shapes went from 504 ms to about 180 ms** by indexing characters by two
  levels of numbers, not by a string made from both. Making the strings was most of the work.
- **Repainting only the area that changed** halved the frame time on crowded boards. A browser test
  compares the result with a full repaint, since the failure to fear is a stale patch of screen.
- **Sliding the canvas on a pan** means that only the strips along two edges are drawn.
