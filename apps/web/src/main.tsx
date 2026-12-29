import '@fontsource-variable/overpass';
import '@fontsource-variable/overpass-mono';
import '@fontsource-variable/shantell-sans';
import './styles/base.css';
import './styles/board.css';
import './styles/home.css';
import './styles/lab.css';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';

if (import.meta.env.PROD) {
  // Without it, or where it is not allowed, everything works except opening the app offline.
  navigator.serviceWorker?.register('./worker.js').catch(() => {});
}

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
