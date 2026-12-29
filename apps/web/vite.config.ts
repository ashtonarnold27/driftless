import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Writes the service worker, with the names of the files that this build produced. */
function offline(): Plugin {
  return {
    name: 'driftless-offline',
    apply: 'build',
    generateBundle(_, bundle) {
      const built = Object.keys(bundle).filter((name) => name.startsWith('assets/'));
      const files = ['./', './icon.svg', './manifest.webmanifest', ...built.map((n) => `./${n}`)];
      const page = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
      const version = createHash('sha256').update(files.join()).update(page).digest('hex');
      const source = readFileSync(new URL('./worker.js', import.meta.url), 'utf8')
        .replace('__VERSION__', version.slice(0, 12))
        .replace("['__FILES__']", JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'worker.js', source });
    },
  };
}

export default defineConfig({
  // Relative paths let the same build run at a domain root and under /driftless/ on GitHub Pages.
  base: './',
  plugins: [react(), offline()],
  build: { target: 'es2023' },
});
