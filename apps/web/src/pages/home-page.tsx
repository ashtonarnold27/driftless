import { Doc } from '@driftless/crdt';
import { useCallback, useEffect, useRef, useState } from 'react';
import { decodeFile, FILE_EXTENSION, newBoardId } from '../session/file.ts';
import type { BoardRecord, Database } from '../store/database.ts';
import { Disk } from '../store/disk.ts';
import { Dialog } from '../ui/dialog.tsx';
import { Icon, Logo } from '../ui/icons.tsx';
import { toggleTheme, useTheme } from '../ui/theme.ts';
import { exampleId } from './example.ts';
import { Hero } from './hero.tsx';

export function HomePage({ db }: { db: Database }) {
  const theme = useTheme();
  const [boards, setBoards] = useState<readonly BoardRecord[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [doomed, setDoomed] = useState<BoardRecord | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const all = await db.boards();
    setBoards(all.sort((a, b) => b.updatedAt - a.updatedAt));
  }, [db]);
  useEffect(() => {
    void load();
    // The board that was just left finishes saving after this page has appeared.
    return db.onBoardsChange(load);
  }, [db, load]);

  const openFile = async (file: File) => {
    try {
      const { board, delta } = decodeFile(new Uint8Array(await file.arrayBuffer()));
      const doc = new Doc();
      const disk = await Disk.attach(db, board, doc);
      doc.merge(delta);
      await disk.close();
      if (disk.error) throw new Error('There is no room to store this board in this browser');
      const name = doc.get('board', 'name');
      await db.updateBoard(board, {
        name: typeof name === 'string' ? name : '',
        updatedAt: Date.now(),
      });
      location.hash = `#/b/${board}`;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'That file could not be opened');
    }
  };

  return (
    <div className="home">
      <header className="home-bar">
        <span className="wordmark">
          <Logo size={30} />
          Driftless
        </span>
        <nav>
          <a href="#/lab">The lab</a>
          <a href="https://github.com/ashtonarnold27/driftless">Source</a>
          <button
            type="button"
            className="quiet"
            aria-label="Switch between day and night"
            onClick={toggleTheme}
          >
            <Icon name={theme === 'day' ? 'moon' : 'sun'} size={18} />
          </button>
        </nav>
      </header>
      <main className="through">
        <section className="hero">
          <Hero />
          <div className="hero-words">
            <h1>A whiteboard that keeps working when the network doesn’t</h1>
            <p>
              Everyone draws on their own copy. When copies meet again they merge by themselves,
              with no conflicts to sort out.
            </p>
            <div className="hero-actions">
              <a className="button primary" href={`#/b/${newBoardId()}`}>
                New board
              </a>
              <a className="button secondary" href="#/lab">
                Watch two copies merge
              </a>
              <a className="hero-more" href="#/example">
                Look at a finished board
              </a>
            </div>
          </div>
        </section>
        <section className="shelf">
          <div className="shelf-head">
            <h2>On this device</h2>
            <button type="button" className="secondary" onClick={() => picker.current?.click()}>
              Open a board file
            </button>
            <input
              ref={picker}
              type="file"
              accept={FILE_EXTENSION}
              hidden
              onChange={(event) => {
                const [file] = event.target.files ?? [];
                event.target.value = '';
                if (file) void openFile(file);
              }}
            />
          </div>
          {problem && (
            <p className="problem" role="alert">
              {problem}
            </p>
          )}
          <ul className="boards">
            {boards?.map((board) => (
              <li key={board.id}>
                <a href={`#/b/${board.id}`}>
                  <Thumbnail image={board.thumbnail} />
                  <strong>{nameOf(board)}</strong>
                  <small>
                    {formatDate(board.updatedAt)}
                    {board.shared && ', shared'}
                  </small>
                </a>
                <button
                  type="button"
                  className="quiet"
                  aria-label={`Delete ${nameOf(board)}`}
                  onClick={() => setDoomed(board)}
                >
                  <Icon name="trash" size={16} />
                </button>
              </li>
            ))}
            {boards && !boards.some(({ id }) => id === exampleId()) && (
              <li>
                <a href="#/example">
                  <span className="thumb thumb-starter">
                    <Logo size={64} />
                  </span>
                  <strong>A weekend in the Driftless</strong>
                  <small>A finished board to explore</small>
                </a>
              </li>
            )}
          </ul>
        </section>
      </main>
      {doomed && (
        <Dialog title={`Delete ${nameOf(doomed)}?`} onClose={() => setDoomed(null)}>
          <p>
            {doomed.shared
              ? 'This removes it from this device. Anyone you shared it with keeps their copy.'
              : 'It is only on this device, so there is no way to get it back.'}
          </p>
          <button
            type="button"
            className="primary"
            onClick={() => {
              void db.deleteBoard(doomed.id);
              setDoomed(null);
            }}
          >
            Delete board
          </button>
        </Dialog>
      )}
    </div>
  );
}

const nameOf = ({ name }: BoardRecord) => name || 'Untitled board';

function Thumbnail({ image }: { image: Blob | null }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!image) return;
    const next = URL.createObjectURL(image);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [image]);
  return <span className="thumb">{url && <img src={url} alt="" />}</span>;
}

function formatDate(time: number): string {
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return new Date(time).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}
