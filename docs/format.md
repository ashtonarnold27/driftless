# The byte format

One format is used on the network, in IndexedDB and in `.driftless` files. The
code is [`codec.ts`](../packages/crdt/src/codec.ts) and [`bytes.ts`](../packages/crdt/src/bytes.ts).

## Basics

| Name        | Encoding                                                                        |
| ----------- | ------------------------------------------------------------------------------- |
| `uint`      | Seven bits to a byte, lowest first. The high bit says that another byte follows |
| `float`     | 64-bit IEEE 754, little-endian                                                  |
| `bytes`     | A `uint` length, then that many bytes                                           |
| `string`    | `bytes` holding UTF-8                                                           |
| `list of T` | A `uint` count, then the items                                                  |
| `vector`    | List of: `uint` replica, `uint` counter                                         |

## Delta

| Field                            | Type                                              |
| -------------------------------- | ------------------------------------------------- |
| Format version, currently 2      | byte                                              |
| What the delta builds on         | `vector`                                          |
| Every replica mentioned below    | list of `uint`                                    |
| Every field name mentioned below | list of `string`                                  |
| How far each replica moved       | list of: index into the replicas, `uint` distance |
| Entities                         | list                                              |

An **entity** is its id as a `string`, a list of registers and a list of texts. From here on, replicas
and field names are written as an index into the tables above, which is usually one byte in place of
six or more.

- A **stamp** is a replica index and a `uint` counter.
- A **register** is a name index, a stamp and a value.
- A **text** is a name index, a list of runs, and a list of deletions. A deletion is the stamp of the
  first character, the stamp of its deletion, and a `uint` for how many follow both without a gap. Version 1
  had no number there and listed every character. It can still be read.

### Runs

A character needs a stamp, a parent and a side. Written out one by one that is about ten bytes for
one letter. But someone typing makes a chain: each character hangs from the right of the last, and
its counter is one higher. A run stores the first character in full and the rest as plain text:

| Field                                                            | Type               |
| ---------------------------------------------------------------- | ------------------ |
| Flags: 1 for the left side, 2 for having a parent, 4 for deleted | byte               |
| Stamp of the first character                                     | stamp              |
| Its parent, if it has one                                        | stamp              |
| The characters, or only their number if they were deleted        | `string` or `uint` |

600 characters typed in one go take 633 bytes, everything included.

### Values

One byte says what follows: nothing (a cleared field), null, false, true, a positive or negative whole
number, a positive or negative number of hundredths, a float, a string, bytes, or a list of values.
Hundredths are there because the board rounds every coordinate to two decimals, and a `uint` is then
two to four bytes where a float is eight.

## Messages between copies

One byte for the type, then:

| Type        | Contents                                                                     |
| ----------- | ---------------------------------------------------------------------------- |
| 1, have     | `vector`                                                                     |
| 2, delta    | A delta                                                                      |
| 3, presence | `uint` replica, `uint` clock, a JSON `string`                                |
| 4, part     | `uint` message number, `uint` index, `uint` count, then a piece of a message |

## Messages to and from a relay

One byte for the type, then:

| Type         | Contents                                                                             |
| ------------ | ------------------------------------------------------------------------------------ |
| 1, have      | `vector`                                                                             |
| 2, write     | What it builds on as a `vector`, the entries that it moves as a `vector`, then a box |
| 3, signal    | `uint` number of the member it came from, then a box                                 |
| 4, part      | As above                                                                             |
| 5, joined    | Nothing. Somebody has come in and does not know who is here                          |
| 6, left      | `uint` number of the member                                                          |
| 7, summarize | Nothing. A request for a write that builds on nothing                                |

A **box** is a random nonce of 24 bytes, then the content encrypted with XChaCha20-Poly1305, then a tag of 16
bytes. In a write the content is a delta, and the two vectors are authenticated along with it. In a signal it
is a presence message.

From the board's id, HKDF-SHA256 derives the 16 bytes that name the board to the relay (with the info
string `driftless relay address 1`) and the 32-byte key (`driftless board key 1`).

The relay's file for a board is its writes one after another, each with its length in front as 32 bits.

## Files

A `.driftless` file is the ten letters `DRIFTLESS1`, the board's id as a `string`, and a delta that
builds on nothing. Because it carries the id and the real history, opening somebody's edited copy
merges it into yours.

## Reading what a stranger sent

- A count is refused if it is larger than the number of bytes left, so that a tiny message cannot ask
  for a huge loop. A deleted run has no bytes to compare with and has a ceiling of a million.
- Counters above 2^48 are refused. Everyone's counter jumps to the highest seen, so one absurd number
  would otherwise be permanent.
- Every index is checked against its table, lists nest at most eight deep, and leftover bytes are an
  error.
- A delta is checked as a whole before any of it is applied: every stamp has to be within the range
  that it claims, and every character has to hang from one that exists.
