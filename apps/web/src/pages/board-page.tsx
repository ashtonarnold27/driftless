import { useEffect, useRef, useState } from 'react';
import { defaultRelay } from '../net/relay.ts';
import { exportPng, exportSvg, fileName, saveFile, thumbnail } from '../session/export.ts';
import { encodeFile, FILE_EXTENSION } from '../session/file.ts';
import type { Person } from '../session/people.ts';
import { loadProfile, saveProfile } from '../session/profile.ts';
import { BoardSession } from '../session/session.ts';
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
import { plantStarter } from './starter.ts';

export interface BoardPageProps {
  readonly db: Database;
  readonly id: string;
  /** Came by a link that somebody shared, rather than from the list on this device. */
  readonly isInvited: boolean;
  readonly isStarter: boolean;
}

export function BoardPage({ db, id, isInvited, isStarter }: BoardPageProps) {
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
      if (!record && isStarter) plantStarter(next);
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
  return session ? <OpenBoard key={id} db={db} session={session} /> : <div className="board" />;
}

function OpenBoard({ db, session }: { db: Database; session: BoardSession }) {
  const { editor, room } = session;
  const theme = useTheme();
  const [people, setPeople] = useState<readonly Person[]>([]);
  const [following, setFollowing] = useState<number | null>(null);
  const [dialog, setDialog] = useState<'share' | 'export' | 'keys' | null>(null);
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

  return (
    <div className="board">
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
      <ToolRail editor={editor} />
      <main
        className="sheet"
        data-following={following !== null || undefined}
        onPointerDownCapture={() => setFollowing(null)}
        onWheelCapture={() => setFollowing(null)}
      >
        <Neatline editor={editor} />
        <Stage
          editor={editor}
          room={room}
          theme={theme}
          label="Board"
          onCursor={(point) => session.presence.setCursor(point)}
          onPeople={onPeople}
          onReady={() => editor.zoomToFit()}
          ownsKeyboard={dialog === null}
        />
        <StylePanel editor={editor} theme={theme} />
        <EmptyHint session={session} />
      </main>
      <footer className="collar">
        <ScaleBar editor={editor} />
        <button type="button" className="quiet keys-link" onClick={() => setDialog('keys')}>
          Shortcuts
        </button>
      </footer>
      {dialog === 'share' && (
        <ShareDialog db={db} session={session} onClose={() => setDialog(null)} />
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
  return <p className="empty-hint">Pick a tool, or double-click anywhere to write.</p>;
}

function ShareDialog({
  db,
  session,
  onClose,
}: {
  db: Database;
  session: BoardSession;
  onClose: () => void;
}) {
  const relay = defaultRelay();
  const [profile, setProfile] = useState(loadProfile);
  const [isShared, setIsShared] = useState(session.status.relay !== null);
  const [isCopied, setIsCopied] = useState(false);
  const linkField = useRef<HTMLInputElement>(null);
  const link = `${location.origin}${location.pathname}#/join/${session.id}`;

  const share = async () => {
    if (!relay) return;
    session.goOnline(relay);
    setIsShared(true);
    await db.updateBoard(session.id, { shared: true });
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setIsCopied(true);
    } catch {
      // Not allowed, or missing because the page came over plain HTTP. The link is there to copy.
      linkField.current?.select();
    }
  };

  return (
    <Dialog title="Share this board" onClose={onClose}>
      <label className="field">
        Your name, as others see it
        <input
          value={profile.name}
          maxLength={40}
          onChange={(event) => {
            const next = { ...profile, name: event.target.value };
            setProfile(next);
            saveProfile(next);
            session.presence.setProfile(next);
          }}
        />
      </label>
      {relay && !isShared && (
        <>
          <p>
            This board is only on your device. Sharing it leaves an encrypted copy with the relay,
            which cannot read it. Anyone with the link can open and edit the board.
          </p>
          <button type="button" className="primary" onClick={share}>
            Start sharing
          </button>
        </>
      )}
      {relay && isShared && (
        <>
          <p>Anyone with this link can open and edit the board.</p>
          <div className="copy-row">
            <input
              ref={linkField}
              readOnly
              value={link}
              aria-label="Link to this board"
              onFocus={(e) => e.target.select()}
            />
            <button type="button" className="primary" onClick={copy}>
              {isCopied ? 'Copied' : 'Copy link'}
            </button>
          </div>
        </>
      )}
      {!relay && (
        <>
          <p>
            This copy of Driftless is running without a relay, so boards stay in this browser. Open
            this one in a second tab to watch the two merge.
          </p>
          <p>
            To work with someone else, export the board as a file. When they send theirs back,
            opening it merges their changes into yours.
          </p>
          <a className="button primary" href={location.href} target="_blank" rel="noreferrer">
            Open a second tab
          </a>
        </>
      )}
    </Dialog>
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
