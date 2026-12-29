import { useSyncExternalStore } from 'react';
import type { BoardSession, SyncStatus } from '../session/session.ts';

function describe({ relay, direct, isCutOff, isSaved, saveFailed, inSync }: SyncStatus): {
  tone: 'good' | 'busy' | 'away' | 'bad';
  label: string;
  detail: string;
} {
  if (saveFailed) {
    return {
      tone: 'bad',
      label: 'Not saved',
      detail: 'This browser refused to store the board. Export a copy before you close the tab.',
    };
  }
  if (relay === 'offline') {
    return {
      tone: 'away',
      label: 'Working offline',
      detail: 'Your changes are saved here and will be merged when the connection is back.',
    };
  }
  if (relay === 'connecting')
    return { tone: 'busy', label: 'Connecting', detail: 'Reaching the relay.' };
  if (relay === 'online') {
    return inSync
      ? { tone: 'good', label: 'Live', detail: 'Everyone on the board has your changes.' }
      : { tone: 'good', label: 'Live', detail: 'Sending your changes.' };
  }
  if (direct > 0) {
    const whom = direct === 1 ? 'one other browser' : `${direct} other browsers`;
    return {
      tone: 'good',
      label: 'Live',
      detail: `Connected directly to ${whom}. ${inSync ? 'They have your changes.' : 'Sending your changes.'}`,
    };
  }
  if (isCutOff) {
    return {
      tone: 'away',
      label: 'Working offline',
      detail:
        'The other browser has gone. Your changes are saved here, and merge when you reconnect.',
    };
  }
  return isSaved
    ? {
        tone: 'good',
        label: 'On this device',
        detail: 'Saved in this browser. Nothing has left it.',
      }
    : { tone: 'good', label: 'On this device', detail: 'Saving in this browser.' };
}

export function useStatus(session: BoardSession): SyncStatus {
  return useSyncExternalStore(
    (listener) => session.onStatus(listener),
    () => session.status,
  );
}

export function Status({ session }: { session: BoardSession }) {
  const { tone, label, detail } = describe(useStatus(session));
  return (
    <p className="status" data-tone={tone} title={detail} role="status">
      {label}
    </p>
  );
}
