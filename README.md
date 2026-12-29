# Driftless

A shared whiteboard that keeps working when the network does not. Everyone has a full copy of the
board. Draw on a plane, let someone else rearrange the same board on the ground, and when you
reconnect both copies end up identical, with both people's work in them.

**[Try it in your browser](https://ashtonarnold27.github.io/driftless/)**, or go straight to
[the lab](https://ashtonarnold27.github.io/driftless/#/lab).

The part that makes this possible, a conflict-free replicated data type (CRDT), is written from
scratch here: no sync library, no backend service, no account.

![A trip plan on the board, with somebody else's cursor and selection](docs/images/board.png)

## See it merge

The lab puts two real copies of a board side by side, joined by a wire you can cut. Change both,
join the wire, and watch the merge. The table underneath shows what each copy has stored and who
wrote it, which is all there is to the decision.

![Two copies are typed in while disconnected, then joined, and agree](docs/images/lab.gif)

## See it remember

Every board keeps its own past, thinner the longer ago it was. Any moment can be brought back.

![The example board is played from its first contour line to its last arrow](docs/images/history.gif)

## What it does

- **Works offline.** Boards live in the browser. The network is only ever used to share them.
- **Merges field by field.** One person moves a note while another recolors it: both changes hold.
- **Merges text letter by letter.** Two people can write in the same note at once, and their words
  never interleave.
- **Undoes only your own work.** Undo never reverts somebody else, and undoing a deletion keeps what
  others changed in the meantime.
- **Remembers.** Slide back through how a board came to be, play it, and restore any moment of it.
  Restoring is an edit: it merges with what others do meanwhile, and can be undone.
  [How](docs/adr/0012-history-is-a-chain-of-deltas.md).
- **Draws everything a whiteboard needs.** Pressure-sensitive ink, notes, shapes, text, pictures, and
  arrows that stay attached to what they point at and carry their own words. Snapping, aligning, stacking, day and night.
- **Or shares through a small relay,** so that people need not be there at the same time. Boards are
  encrypted before they leave the browser, and the relay cannot read them. [How](docs/adr/0010-the-relay-cannot-read.md).
- **Needs no server to share.** Two browsers can connect directly after exchanging a link and a reply,
  even from the [public demo](https://ashtonarnold27.github.io/driftless/), which is only files. A board can
  also travel as a file that merges when it is opened, and tabs find each other by themselves.
  [How](docs/adr/0011-introductions-by-hand.md). Links also come as a QR code for a phone, drawn by
  [a small encoder](apps/web/src/ui/qr.ts) of its own.
- **Can be used without a mouse or a screen.** Tab, Enter and C are enough to make a diagram, and a screen
  reader is told what is on the board and what changes. [How](docs/adr/0014-a-canvas-that-can-be-heard.md).
- **Exports** PNG and SVG that match the screen.

## Run it

You need Node 22.18 or newer.

```sh
npm install
npm run build
npm run relay        # http://localhost:8787, with sharing between people
```

Or as a container, which is one process that serves the app and relays changes:

```sh
docker build -t driftless .
docker run -p 8787:8787 -v driftless:/data driftless
```

For development, `npm run dev` starts the app without a relay. Tabs still sync with each other.

## How it works

```mermaid
flowchart LR
  subgraph tab[Browser tab]
    ui[React page and canvas] --> editor[Editor and scene]
    editor --> doc[(Replicated document)]
  end
  doc <--> disk[(IndexedDB)]
  doc <--> other[Other tabs]
  doc <--> relay[Relay]
  relay <--> people[Other people]
  doc <-->|WebRTC| friend[Another browser]
```

A board is a set of shapes. Each field of a shape remembers the stamp of the write that won it, and
each character remembers the one it was typed next to. To sync, one copy says which writes it has
seen, and the other answers with whatever is missing. The disk, another tab and the relay are all
just other copies, so there is one way of syncing and not three.

| Package                                | What is in it                                            | Depends on           |
| -------------------------------------- | -------------------------------------------------------- | -------------------- |
| [`packages/crdt`](packages/crdt/src)   | The replicated document, text, undo and byte format      | nothing              |
| [`packages/sync`](packages/sync/src)   | The conversation between two copies, and who is present  | `crdt`               |
| [`packages/seal`](packages/seal/src)   | Keys, encryption, and the way through a relay            | `sync`, noble        |
| [`packages/board`](packages/board/src) | Shapes, geometry, gestures, drawing. No browser needed   | `crdt`               |
| [`apps/web`](apps/web/src)             | The page: canvas, pointer, storage, connections, the lab | all four             |
| [`apps/relay`](apps/relay/src)         | An always-on copy that also serves the page              | `crdt`, `sync`, `ws` |

Read [the architecture](docs/architecture.md) first, then [the decisions](docs/adr) and what each one
cost. [The format](docs/format.md) and [the measurements](docs/performance.md) have their own pages.

## How it is tested

The claim is that copies always agree, whatever order things arrive in, so that is what is tested.
Property tests make up histories: several copies writing, deleting and typing while messages are
delayed, repeated, reordered and lost. Every history has to end with all copies equal. Simulated
time makes each failure repeatable.

```sh
npm test                 # engine, board, relay
npm run test:browser -- --project=chromium   # going offline and merging, for real
npm run typecheck && npm run lint
npm run measure          # speed and message sizes
npm run compare          # the same work, next to Yjs
npm run load             # a relay full of people
```

## What it does not do

- **It has no accounts.** Anyone with a board's link can edit it. The link holds 128 random bits.
- **It does not hide that you are there.** The relay cannot read boards, but it sees when people connect,
  from where, and how much they write.
- **Deleted things leave a trace.** About a hundred bytes per deleted shape, and less per letter, stay behind, so that
  somebody returning after a month offline still merges correctly.
  [Why](docs/adr/0006-tombstones-are-kept.md).
- **It has not been held in many hands.** The browser tests run in Chromium, Firefox and WebKit, the
  engine of Safari, at the size of a desktop, a phone and a tablet. Real phones, tablets and pens are
  still untried, and so is a screen reader in the hands of somebody who needs one.

## The name

The Driftless Area is the corner of the American Midwest that the glaciers went around. Everything
around it was flattened, and it kept its shape. The look comes from the United States Geological
Survey's printed maps: their inks, contour lines and margins.

[MIT](LICENSE)
