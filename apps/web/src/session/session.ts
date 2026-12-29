import { Editor } from '@driftless/board';
import { Doc } from '@driftless/crdt';
import { Room } from '@driftless/sync';
import { RelayLink, type RelayState, relayUrl } from '../net/relay.ts';
import { connectTabs } from '../net/tabs.ts';
import { measureText } from '../stage/measure.ts';
import type { Database } from '../store/database.ts';
import { Disk } from '../store/disk.ts';
import { PresenceSender } from './presence-sender.ts';
import type { Profile } from './profile.ts';

/** Where facts about the board itself live, next to the shapes. */
const BOARD_ENTITY = 'board';

const FLUSH_INTERVAL = 33;
const HEARTBEAT = 10_000;

export interface SyncStatus {
  /** Null while the board has not been shared. */
  readonly relay: RelayState | null;
  readonly isSaved: boolean;
  readonly saveFailed: boolean;
  /** Everything here has reached the relay. */
  readonly inSync: boolean;
}

/** One open board: the document, what the person sees of it, and every place it is kept. */
export class BoardSession {
  readonly id: string;
  readonly doc: Doc;
  readonly room: Room;
  readonly editor: Editor;
  readonly presence: PresenceSender;
  readonly #db: Database;
  readonly #disk: Disk;
  readonly #listeners = new Set<() => void>();
  readonly #cleanup: (() => void)[] = [];
  #relay: RelayLink | null = null;
  #isClosed = false;
  #recordTimer: ReturnType<typeof setTimeout> | null = null;
  #status: SyncStatus = { relay: null, isSaved: true, saveFailed: false, inSync: false };

  private constructor(id: string, db: Database, doc: Doc, disk: Disk, profile: Profile) {
    this.id = id;
    this.doc = doc;
    this.#db = db;
    this.#disk = disk;
    this.room = new Room(doc, { schedule: (flush) => setTimeout(flush, FLUSH_INTERVAL) });
    this.editor = new Editor(doc, measureText);
    this.presence = new PresenceSender(this.room, this.editor, profile);
    this.#cleanup.push(connectTabs(this.room, id));

    const heartbeat = setInterval(() => this.room.heartbeat(), HEARTBEAT);
    // A page can be closed without warning, so save as soon as it is out of sight.
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      void disk.save();
      void this.#updateRecord();
    };
    document.addEventListener('visibilitychange', onHide);
    // Without this, others would see the cursor of a closed tab until it timed out. The browser may
    // also bring a closed page back to life, and then it has to say hello again.
    const onLeave = () => this.room.setPresence(null);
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
    this.#relay = new RelayLink(relayUrl(relay, this.id), this.room, () => this.#refresh());
    // Agreement with the relay is reached by messages, not by changes here, so look again shortly.
    const timer = setInterval(() => this.#refresh(), 500);
    this.#cleanup.push(() => clearInterval(timer));
    this.#refresh();
  }

  async close(): Promise<void> {
    this.#isClosed = true;
    this.editor.stopEditing();
    this.presence.stop();
    this.room.dispose();
    this.#relay?.close();
    for (const stop of this.#cleanup) stop();
    this.editor.dispose();
    this.#listeners.clear();
    await Promise.all([this.#disk.close(), this.#updateRecord()]);
  }

  /** Keeps the list of boards current, without writing to it on every movement of a drag. */
  async #updateRecord(): Promise<void> {
    if (this.#recordTimer === null) return;
    clearTimeout(this.#recordTimer);
    this.#recordTimer = null;
    await this.#db.updateBoard(this.id, { name: this.name, updatedAt: Date.now() });
  }

  #refresh(): void {
    const next = {
      relay: this.#relay?.state ?? null,
      isSaved: this.#disk.isSaved,
      saveFailed: this.#disk.error !== null,
      inSync: this.#relay?.inSync ?? false,
    };
    const old = this.#status;
    const same =
      next.relay === old.relay &&
      next.isSaved === old.isSaved &&
      next.saveFailed === old.saveFailed &&
      next.inSync === old.inSync;
    if (same) return;
    this.#status = next;
    for (const listener of this.#listeners) listener();
  }
}
