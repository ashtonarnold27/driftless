import '@fontsource-variable/overpass';
import '@fontsource-variable/overpass-mono';
import '@fontsource-variable/shantell-sans';
import './styles/base.css';
import './styles/board.css';
import './styles/home.css';
import './styles/lab.css';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
