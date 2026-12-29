import { useEffect, useState, useSyncExternalStore } from 'react';
import { LabPage } from './lab/lab-page.tsx';
import { BoardPage } from './pages/board-page.tsx';
import { exampleId } from './pages/example.ts';
import { HomePage } from './pages/home-page.tsx';
import { isBoardId } from './session/file.ts';
import { Database } from './store/database.ts';

/** Routes live after the #, so the app can be served as plain files from any folder. */
function useHash(): string {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener('hashchange', listener);
      return () => window.removeEventListener('hashchange', listener);
    },
    () => location.hash,
  );
}

export function App() {
  const [db, setDb] = useState<Database | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [, page = '', id = '', code = ''] = useHash().split('/');

  useEffect(() => {
    Database.open().then(setDb, (error: unknown) => {
      setFailure(error instanceof Error ? error.message : String(error));
    });
  }, []);

  if (page === 'lab') return <LabPage />;
  if (failure) {
    return (
      <main className="failure">
        <h1>This browser won’t let Driftless store boards</h1>
        <p>That usually means a private window or blocked site data. Allow storage, then reload.</p>
        <small>{failure}</small>
      </main>
    );
  }
  if (!db) return null;
  if (page === 'example') {
    const example = exampleId();
    return (
      <BoardPage key={example} db={db} id={example} isInvited={false} invitation="" isStarter />
    );
  }
  if (['b', 'join', 'meet'].includes(page) && isBoardId(id)) {
    return (
      <BoardPage
        // A second invitation to a board that is already open starts afresh.
        key={`${id}/${code}`}
        db={db}
        id={id}
        isInvited={page === 'join'}
        invitation={page === 'meet' ? code : ''}
        isStarter={false}
      />
    );
  }
  return <HomePage db={db} />;
}
