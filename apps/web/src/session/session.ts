import { Editor } from '@driftless/board';
import { Doc } from '@driftless/crdt';
import { Room } from '@driftless/sync';
import { DirectLink } from '../net/direct.ts';
import { RelayLink, type RelayState } from '../net/relay.ts';
import { connectTabs } from '../net/tabs.ts';
import { measureText } from '../stage/measure.ts';
import type { Database } from '../store/database.ts';
import { Disk } from '../store/disk.ts';
import { Recorder } from '../store/recorder.ts';
import { PresenceSender } from './presence-sender.ts';
import type { Profile } from './profile.ts';

/** Where facts about the board itself live, next to the shapes. */
const BOARD_ENTITY = 'board';

const FLUSH_INTERVAL = 33;
const HEARTBEAT = 10_000;

export interface SyncStatus {
  /** Null while the board has not been shared. */
  readonly relay: RelayState | null;
  /** Open connections straight to other browsers. */
  readonly direct: number;
  /** There was such a connection, and now there is none. */
  readonly isCutOff: boolean;
  readonly isSaved: boolean;
  readonly saveFailed: boolean;
  /** Everything here has reached the relay, or whoever is connected directly. */
  readonly inSync: boolean;
}

/** One open board: the document, what the person sees of it, and every place it is kept. */
export class BoardSession {
  readonly id: string;
  readonly doc: Doc;
  readonly room: Room;
  readonly editor: Editor;
  readonly presence: PresenceSender;
  readonly recorder: Recorder;
  readonly #db: Database;
  readonly #disk: Disk;
  readonly #listeners = new Set<() => void>();
  readonly #cleanup: (() => void)[] = [];
  #relay: RelayLink | null = null;
  #invitation: { link: DirectLink; code: string } | null = null;
  readonly #direct = new Set<DirectLink>();
  #hadDirect = false;
  #watcher: ReturnType<typeof setInterval> | null = null;
  #isClosed = false;
  #recordTimer: ReturnType<typeof setTimeout> | null = null;
  #status: SyncStatus = {
    relay: null,
    direct: 0,
    isCutOff: false,
    isSaved: true,
    saveFailed: false,
    inSync: false,
  };

  private constructor(id: string, db: Database, doc: Doc, disk: Disk, profile: Profile) {
    this.id = id;
    this.doc = doc;
    this.#db = db;
    this.#disk = disk;
    this.room = new Room(doc, { schedule: (flush) => setTimeout(flush, FLUSH_INTERVAL) });
    this.editor = new Editor(doc, measureText);
    this.presence = new PresenceSender(this.room, this.editor, profile);
    this.recorder = new Recorder(db, id, doc);
    this.#cleanup.push(connectTabs(this.room, id));

    const heartbeat = setInterval(() => this.room.heartbeat(), HEARTBEAT);
    // A page can be closed without warning, so save as soon as it is out of sight.
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      void disk.save();
      void this.recorder.record();
      void this.#updateRecord();
    };
    document.addEventListener('visibilitychange', onHide);
    // Without this, others would see the cursor of a closed tab until it timed out. The browser may
    // also bring a closed page back to life, and then it has to say hello again.
    const onLeave = () => {
      this.room.setPresence(null);
      // Without this the other side would take half a minute to notice.
      for (const link of this.#direct) link.close();
    };
    const onReturn = ({ persisted }: PageTransitionEvent) => persisted && this.presence.resend();
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('pageshow', onReturn);
    this.#cleanup.push(
      () => clearInterval(heartbeat),
      () => document.removeEventListener('visibilitychange', onHide),
      () => window.removeEventListener('pagehide', onLeave),
      () => window.removeEventListener('pageshow', onReturn),
      doc.onChange(({ origin }) => {
        if (origin !== 'disk')
          this.#recordTimer ??= setTimeout(() => void this.#updateRecord(), 1000);
        this.#refresh();
      }),
    );
  }

  static async open(id: string, db: Database, profile: Profile): Promise<BoardSession> {
    const doc = new Doc();
    let refresh = () => {};
    const disk = await Disk.attach(db, id, doc, () => refresh());
    const session = new BoardSession(id, db, doc, disk, profile);
    refresh = () => session.#refresh();
    return session;
  }

  get name(): string {
    const name = this.doc.get(BOARD_ENTITY, 'name');
    return typeof name === 'string' ? name : '';
  }

  rename(name: string): void {
    this.doc.transact(
      () => this.doc.set(BOARD_ENTITY, 'name', name.trim().slice(0, 120)),
      'rename',
    );
  }

  get status(): SyncStatus {
    return this.#status;
  }

  onStatus(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  goOnline(relay: string): void {
    if (this.#relay || this.#isClosed) return;
    this.#relay = new RelayLink(relay, this.id, this.room, () => this.#refresh());
    this.#watch();
  }

  /** An invitation that nobody has answered yet. It outlives the dialog that made it. */
  get invitation(): { link: DirectLink; code: string } | null {
    return this.#invitation?.link.state === 'waiting' ? this.#invitation : null;
  }

  /** Starts a direct connection. The code in `invitation` is then ready to send to somebody. */
  async invite(): Promise<void> {
    this.invitation?.link.close();
    this.#invitation = await this.#adopt((refresh) => DirectLink.invite(this.room, refresh));
  }

  /** Takes up somebody's invitation. Resolves to the code to send back to them. */
  async reply(invitation: string): Promise<{ link: DirectLink; code: string }> {
    return this.#adopt((refresh) => DirectLink.reply(this.room, invitation, refresh));
  }

  async #adopt(
    start: (refresh: () => void) => Promise<{ link: DirectLink; code: string }>,
  ): Promise<{ link: DirectLink; code: string }> {
    const started = await start(() => this.#refresh());
    // The board may have been closed while the browser was looking up its addresses.
    if (this.#isClosed) started.link.close();
    this.#direct.add(started.link);
    this.#watch();
    return started;
  }

  /** Agreement is reached by messages, not by changes here, so look again every so often. */
  #watch(): void {
    if (this.#watcher === null && !this.#isClosed) {
      this.#watcher = setInterval(() => this.#refresh(), 500);
    }
    this.#refresh();
  }

  async close(): Promise<void> {
    this.#isClosed = true;
    this.editor.stopEditing();
    this.presence.stop();
    this.room.dispose();
    this.#relay?.close();
    for (const link of this.#direct) link.close();
    if (this.#watcher !== null) clearInterval(this.#watcher);
    for (const stop of this.#cleanup) stop();
    this.editor.dispose();
    this.#listeners.clear();
    await Promise.all([this.#disk.close(), this.recorder.close(), this.#updateRecord()]);
  }

  /** Keeps the list of boards current, without writing to it on every movement of a drag. */
  async #updateRecord(): Promise<void> {
    if (this.#recordTimer === null) return;
    clearTimeout(this.#recordTimer);
    this.#recordTimer = null;
    await this.#db.updateBoard(this.id, { name: this.name, updatedAt: Date.now() });
  }

  #refresh(): void {
    for (const link of this.#direct) if (link.state === 'closed') this.#direct.delete(link);
    const open = [...this.#direct].filter(({ state }) => state === 'open');
    this.#hadDirect ||= open.length > 0;
    const next: SyncStatus = {
      relay: this.#relay?.state ?? null,
      direct: open.length,
      isCutOff: this.#hadDirect && open.length === 0,
      isSaved: this.#disk.isSaved,
      saveFailed: this.#disk.error !== null,
      inSync: (this.#relay?.inSync ?? true) && open.every(({ inSync }) => inSync),
    };
    const old = this.#status;
    if (Object.entries(next).every(([key, value]) => old[key as keyof SyncStatus] === value))
      return;
    this.#status = next;
    for (const listener of this.#listeners) listener();
  }
}
