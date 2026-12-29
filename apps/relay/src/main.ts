import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startRelay } from './server.ts';
import { FileStore } from './store.ts';

const port = Number(process.env.PORT ?? 8787);
const dataFolder = process.env.DATA_DIR ?? fileURLToPath(new URL('../data', import.meta.url));
const built = process.env.WEB_DIR ?? fileURLToPath(new URL('../../web/dist', import.meta.url));
const webFolder = existsSync(built) ? built : null;

const relay = await startRelay({ port, webFolder, store: new FileStore(dataFolder) });
console.log(`Relay listening on http://localhost:${relay.port}`);
if (!webFolder) console.log('The web app has not been built, so only syncing is available.');

let isStopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (isStopping) process.exit(1);
    isStopping = true;
    // Boards are saved a moment after each change, so leaving at once could lose the last of them.
    await relay.close();
    process.exit(0);
  });
}
