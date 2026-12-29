import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths let the same build run at a domain root and under /driftless/ on GitHub Pages.
  base: './',
  plugins: [react()],
  build: { target: 'es2023' },
});
