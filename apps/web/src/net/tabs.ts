import { newId } from '@driftless/board';
import type { ByteConnection, Room } from '@driftless/sync';

interface TabMessage {
  readonly from: string;
  /** Null speaks to every tab. */
  readonly to: string | null;
  readonly type: 'hello' | 'data' | 'bye';
  readonly bytes?: Uint8Array;
}

/** Connects a room to the same board in other tabs. It needs no server and works offline. */
export function connectTabs(room: Room, board: string): () => void {
  const self = newId();
  const channel = new BroadcastChannel(`driftless:${board}`);
  const peers = new Map<string, ByteConnection>();
  const post = (message: Omit<TabMessage, 'from'>) =>
    channel.postMessage({ from: self, ...message });

  const meet = (peer: string): ByteConnection => {
    const connection = room.connect((bytes) => post({ to: peer, type: 'data', bytes }));
    peers.set(peer, connection);
    return connection;
  };

  channel.onmessage = ({ data }: MessageEvent<TabMessage>) => {
    if (data.to !== null && data.to !== self) return;
    const known = peers.get(data.from);
    if (data.type === 'bye') {
      if (known) room.disconnect(known);
      peers.delete(data.from);
      return;
    }
    if (data.type === 'hello') {
      if (known) return;
      // Answer only a general greeting, or two tabs would greet each other forever.
      if (data.to === null) post({ to: data.from, type: 'hello' });
      meet(data.from);
      return;
    }
    if (data.bytes) (known ?? meet(data.from)).receive(data.bytes);
  };
  post({ to: null, type: 'hello' });

  return () => {
    post({ to: null, type: 'bye' });
    for (const connection of peers.values()) room.disconnect(connection);
    channel.close();
  };
}
