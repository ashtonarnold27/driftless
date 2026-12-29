import { newId } from '@driftless/board';
import type { ByteConnection, Room } from '@driftless/sync';

interface TabMessage {
  readonly from: string;
  /** Null speaks to every tab. */
  readonly to: string | null;
  readonly type: 'hello' | 'data' | 'bye';
  readonly bytes?: Uint8Array;
  /** The sender holds a lock under its name for as long as it lives. */
  readonly isLocked?: boolean;
}

/** Missing in a page that was not served over HTTPS. */
const locks: LockManager | undefined = navigator.locks;

/**
 * Connects a room to the same board in other tabs. It needs no server and works offline.
 *
 * A tab says goodbye when it is closed, but a browser does not always deliver that, and a tab that
 * crashes says nothing. So each tab also holds a lock, and the others queue for it. The browser gives
 * them the lock when its owner is gone, whatever the reason was.
 */
export function connectTabs(room: Room, board: string): () => void {
  const self = newId();
  const channel = new BroadcastChannel(`driftless:${board}`);
  const peers = new Map<string, ByteConnection>();
  const closing = new AbortController();
  let isLocked = false;
  const post = (message: Omit<TabMessage, 'from'>) =>
    channel.postMessage({ from: self, isLocked, ...message });

  const meet = (peer: string): ByteConnection => {
    const connection = room.connect((bytes) => post({ to: peer, type: 'data', bytes }));
    peers.set(peer, connection);
    return connection;
  };
  const forget = (peer: string) => {
    const connection = peers.get(peer);
    if (connection) room.disconnect(connection);
    peers.delete(peer);
  };
  const outlive = (peer: string) => {
    locks
      ?.request(lockOf(peer), { signal: closing.signal }, () => forget(peer))
      // This tab was closed first.
      .catch(() => {});
  };

  channel.onmessage = ({ data }: MessageEvent<TabMessage>) => {
    if (data.to !== null && data.to !== self) return;
    const known = peers.get(data.from);
    if (data.type === 'bye') {
      forget(data.from);
      return;
    }
    if (data.type === 'hello') {
      if (known) return;
      // Answer only a general greeting, or two tabs would greet each other forever.
      if (data.to === null) post({ to: data.from, type: 'hello' });
      meet(data.from);
      if (data.isLocked) outlive(data.from);
      return;
    }
    if (data.bytes) (known ?? meet(data.from)).receive(data.bytes);
  };
  const greet = () => {
    if (!closing.signal.aborted) post({ to: null, type: 'hello' });
  };
  if (locks) {
    const release = new Promise<void>((resolve) => {
      closing.signal.addEventListener('abort', () => resolve());
    });
    locks
      .request(lockOf(self), () => {
        isLocked = true;
        greet();
        return release;
      })
      .catch(greet);
  } else {
    greet();
  }

  return () => {
    closing.abort();
    post({ to: null, type: 'bye' });
    for (const connection of peers.values()) room.disconnect(connection);
    channel.close();
  };
}

const lockOf = (tab: string) => `driftless:tab:${tab}`;
