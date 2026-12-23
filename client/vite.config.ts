import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** Writes sw.js with the list of built files, so the whole app is on the device after the first visit. */
const offline = (): Plugin => ({
  name: 'offline', apply: 'build',
  generateBundle(_o, bundle) {
    // Bangla and Nepali letters are large and only needed on some paper, so those fonts are saved when first used.
    const files = ['/', '/icon.svg', '/theme.js', '/manifest.webmanifest', ...Object.keys(bundle).filter((f) => /\.(js|css|woff2)$/.test(f) && !/(bengali|devanagari|vietnamese|cyrillic|greek)/.test(f)).map((f) => `/${f}`)];
    const version = createHash('sha256').update(files.join()).digest('hex').slice(0, 12), source = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8').replace('self.__FILES', JSON.stringify(files)).replace('${self.__VERSION}', version);
    this.emitFile({ type: 'asset', fileName: 'sw.js', source });
  },
});
const api = process.env.API_URL ?? 'http://localhost:4000';
export default defineConfig({
  plugins: [react(), tailwindcss(), offline()],
  resolve: { alias: { '@': new URL('./src', import.meta.url).pathname } },
  server: { port: 5173, proxy: { '/api': api, '/health': api } },
  build: { target: 'es2022', sourcemap: true },
});
