import { useEffect, useRef, useState } from 'react';
import { defaultRelay } from '../net/relay.ts';
import { exportPng, exportSvg, fileName, saveFile, thumbnail } from '../session/export.ts';
import { encodeFile, FILE_EXTENSION } from '../session/file.ts';
import type { Person } from '../session/people.ts';
import { loadProfile } from '../session/profile.ts';
import { Replay } from '../session/replay.ts';
import { BoardSession } from '../session/session.ts';
import { Announcer, Outline } from '../stage/narrator.tsx';
import { Stage } from '../stage/stage.tsx';
import type { Database } from '../store/database.ts';
import { Avatars } from '../ui/avatars.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { Icon, Logo } from '../ui/icons.tsx';
import { Neatline, ScaleBar } from '../ui/neatline.tsx';
import { Status } from '../ui/status.tsx';
import { StylePanel } from '../ui/style-panel.tsx';
import { toggleTheme, useTheme } from '../ui/theme.ts';
import { ToolRail } from '../ui/tool-rail.tsx';
import { useEditor } from '../ui/use-editor.ts';
import { HistoryBar } from './history-bar.tsx';
import { JoinDialog, ShareDialog } from './share-dialog.tsx';
import { plantStarter } from './starter.ts';

export interface BoardPageProps {
  readonly db: Database;
  readonly id: string;
  /** Came by a link that somebody shared, rather than from the list on this device. */
  readonly isInvited: boolean;
  /** The code in a link that asks for a direct connection, or an empty string. */
  readonly invitation: string;
  readonly isStarter: boolean;
}

export function BoardPage({ db, id, isInvited, invitation, isStarter }: BoardPageProps) {
  const [session, setSession] = useState<BoardSession | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let isOpen = true;
    let opened: BoardSession | null = null;
    void (async () => {
      const record = await db.board(id);
      const next = await BoardSession.open(id, db, loadProfile());
      if (!isOpen) return void next.close();
      opened = next;
      const relay = defaultRelay();
      const isShared = record?.shared || isInvited;
      if (isShared && !record?.shared) await db.updateBoard(id, { shared: true });
      if (!record && isStarter) next.recorder.compose(() => plantStarter(next));
      // The page can be closed between saving a board and noting its name in the list.
      if (!record || record.name !== next.name) await db.updateBoard(id, { name: next.name });
      if (relay && isShared) next.goOnline(relay);
      if (isOpen) setSession(next);
    })().catch((error: unknown) => {
      if (isOpen) setFailure(error instanceof Error ? error.message : String(error));
    });
    return () => {
      isOpen = false;
      setSession(null);
      if (!opened) return;
      const closing = opened;
      // The picture has to be taken before closing empties the scene.
      const picture = thumbnail(closing.editor);
      void closing.close();
      void picture.then((image) => db.updateBoard(id, { thumbnail: image }));
    };
  }, [db, id, isInvited, isStarter]);

  if (failure) {
    return (
      <main className="failure">
        <h1>This board could not be opened</h1>
        <p>
          Nothing has been deleted. Reload to try again, or go back to <a href="#/">all boards</a>.
        </p>
        <small>{failure}</small>
      </main>
    );
  }
  if (!session) return <div className="board" />;
  return <OpenBoard key={id} db={db} session={session} invitation={invitation} />;
}

function OpenBoard({
  db,
  session,
  invitation,
}: {
  db: Database;
  session: BoardSession;
  invitation: string;
}) {
  const { editor, room } = session;
  const theme = useTheme();
  const [people, setPeople] = useState<readonly Person[]>([]);
  const [following, setFollowing] = useState<number | null>(null);
  const [dialog, setDialog] = useState<'share' | 'join' | 'export' | 'keys' | null>(
    invitation ? 'join' : null,
  );
  const [replay, setReplay] = useState<Replay | null>(null);
  const shown = replay?.editor ?? editor;
  const roster = useRef('');
  const followed = useRef<number | null>(null);
  followed.current = following;

  // A board that was opened from a link starts out empty and arrives a moment later.
  useEffect(() => {
    if (editor.scene.size > 0) return;
    const stop = session.doc.onChange(({ edits }) => {
      if (editor.scene.size === 0) return;
      if (edits.length === 0) editor.zoomToFit();
      stop();
    });
    return stop;
  }, [editor, session]);

  const onPeople = (now: readonly Person[]) => {
    const target = now.find(({ replica }) => replica === followed.current);
    if (target) {
      const { x, y, zoom } = target.camera;
      const { view, camera } = editor;
      const next = { x: x - view.w / zoom / 2, y: y - view.h / zoom / 2, zoom };
      const gap = Math.hypot(next.x - camera.x, next.y - camera.y) * zoom;
      if (gap > 0.5 || Math.abs(camera.zoom - zoom) > 0.001) editor.setCamera(next);
    }
    // Cursors move all the time, but the list of names rarely changes.
    const names = now.map(({ replica, name, color }) => `${replica}${name}${color}`).join();
    if (names === roster.current) return;
    roster.current = names;
    setPeople(now);
  };

  const toggleReplay = async () => {
    if (replay) return setReplay(null);
    editor.stopEditing();
    setFollowing(null);
    setReplay(await Replay.open(session));
  };
  useEffect(() => () => replay?.dispose(), [replay]);

  return (
    <div className="board" data-past={replay !== null || undefined}>
      <header className="title-block">
        <a href="#/" className="home-link" aria-label="All boards">
          <Logo />
        </a>
        <BoardName session={session} />
        <Status session={session} />
        <div className="title-actions">
          <Avatars people={people} theme={theme} following={following} onFollow={setFollowing} />
          <button
            type="button"
            className="quiet history-button"
            aria-label="Look back at earlier versions"
            aria-pressed={replay !== null}
            title="History"
            onClick={toggleReplay}
          >
            <Icon name="history" size={18} />
          </button>
          <button
            type="button"
            className="quiet"
            aria-label="Switch between day and night"
            onClick={toggleTheme}
          >
            <Icon name={theme === 'day' ? 'moon' : 'sun'} size={18} />
          </button>
          <button type="button" className="secondary" onClick={() => setDialog('export')}>
            Export
          </button>
          <button type="button" className="primary" onClick={() => setDialog('share')}>
            Share
          </button>
        </div>
      </header>
      <aside className="through" aria-label="Tool rail">
        <ToolRail editor={editor} isAsleep={replay !== null} />
      </aside>
      <main
        className="sheet"
        data-following={following !== null || undefined}
        onPointerDownCapture={() => setFollowing(null)}
        onWheelCapture={() => setFollowing(null)}
      >
        <Neatline editor={shown} />
        <Stage
          editor={editor}
          room={room}
          theme={theme}
          label="Board"
          onCursor={(point) => session.presence.setCursor(point)}
          onPeople={onPeople}
          onReady={() => editor.zoomToFit()}
          ownsKeyboard={dialog === null && !replay}
        />
        {!replay && <StylePanel editor={editor} theme={theme} />}
        <EmptyHint session={session} />
        <Outline editor={shown} label="What is on the board" />
        <Announcer editor={shown} people={people} />
        {replay && (
          <div className="past">
            <Stage
              editor={replay.editor}
              room={replay.room}
              theme={theme}
              label="An earlier version of the board"
              ownsKeyboard={dialog === null}
            />
            <HistoryBar replay={replay} onClose={() => setReplay(null)} />
          </div>
        )}
      </main>
      <footer className="collar">
        <ScaleBar editor={shown} />
        <button type="button" className="quiet keys-link" onClick={() => setDialog('keys')}>
          Shortcuts
        </button>
      </footer>
      {dialog === 'share' && (
        <ShareDialog db={db} session={session} onClose={() => setDialog(null)} />
      )}
      {dialog === 'join' && (
        <JoinDialog session={session} invitation={invitation} onClose={() => setDialog(null)} />
      )}
      {dialog === 'export' && <ExportDialog session={session} onClose={() => setDialog(null)} />}
      {dialog === 'keys' && <KeysDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

function BoardName({ session }: { session: BoardSession }) {
  const name = useEditor(session.editor, () => session.name);
  return (
    <input
      key={name}
      className="board-name"
      aria-label="Board name"
      placeholder="Untitled board"
      defaultValue={name}
      // For browsers that cannot size a field to its content.
      size={Math.max(name.length, 14)}
      onInput={({ currentTarget }) => {
        currentTarget.size = Math.max(currentTarget.value.length, 14);
      }}
      maxLength={120}
      onBlur={(event) => session.rename(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          event.currentTarget.value = name;
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function EmptyHint({ session }: { session: BoardSession }) {
  const isEmpty = useEditor(session.editor, ({ scene, isBusy }) => scene.size === 0 && !isBusy);
  if (!isEmpty) return null;
  const isTouched = matchMedia('(pointer: coarse)').matches;
  return (
    <p className="empty-hint">
      Pick a tool, or {isTouched ? 'double-tap' : 'double-click'} anywhere to write.
    </p>
  );
}

function ExportDialog({ session, onClose }: { session: BoardSession; onClose: () => void }) {
  const theme = useTheme();
  const { editor, name } = session;
  const what = editor.selection.size > 0 ? 'the selected shapes' : 'the whole board';
  const isEmpty = editor.scene.size === 0;
  const run = (work: () => unknown) => () => {
    void work();
    onClose();
  };
  return (
    <Dialog title="Export" onClose={onClose}>
      {isEmpty && <p>There is nothing on this board to make a picture of yet.</p>}
      <div className="choices">
        <button
          type="button"
          disabled={isEmpty}
          onClick={run(() => exportPng(editor, theme, name))}
        >
          <strong>PNG</strong>A picture of {what}
        </button>
        <button
          type="button"
          disabled={isEmpty}
          onClick={run(() => exportSvg(editor, theme, name))}
        >
          <strong>SVG</strong>Lines that stay sharp at any size
        </button>
        <button
          type="button"
          onClick={run(() =>
            saveFile(
              encodeFile(session.id, session.doc),
              'application/octet-stream',
              fileName(name, FILE_EXTENSION),
            ),
          )}
        >
          <strong>Board file</strong>Opens in Driftless and merges with other copies
        </button>
      </div>
    </Dialog>
  );
}

const KEY_LIST: readonly (readonly [string, string])[] = [
  ['V H D E', 'Select, pan, draw, erase'],
  ['N R O G', 'Note, rectangle, ellipse, diamond'],
  ['A T', 'Arrow, text'],
  ['Tab', 'Go to the next shape'],
  ['Enter', 'Write in it, or put down a new one'],
  ['C', 'Connect two shapes'],
  ['Space + drag', 'Pan with any tool'],
  ['Ctrl + scroll', 'Zoom'],
  ['Shift + 1', 'Fit everything'],
  ['Shift + 2', 'Fit the selection'],
  ['Alt + drag', 'Drag out a copy'],
  ['Shift + drag', 'Keep proportions, or move straight'],
  ['[ and ]', 'Send backward, bring forward'],
  ['Ctrl + D', 'Duplicate'],
  ['Ctrl + Z', 'Undo your own last change'],
];

function KeysDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Shortcuts" onClose={onClose}>
      <dl className="keys">
        {KEY_LIST.map(([keys, action]) => (
          <div key={keys}>
            <dt>{keys}</dt>
            <dd>{action}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
