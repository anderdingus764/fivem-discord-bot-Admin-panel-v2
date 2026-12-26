import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const out = process.env.PANEL_OUT ?? here('dist');

const noSamples: Plugin = {
  name: 'no-samples',
  enforce: 'post',
  generateBundle(_, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type !== 'chunk') continue;
      const wrong = Object.keys(file.modules).filter((id) => id.replace(/\\/g, '/').includes('/ui/preview/'));
      if (wrong.length) this.error(`Sample data must not be in the game build: ${wrong.join(', ')}`);
    }
  },
};

if (existsSync(`${out}/index.html`)) rmSync(`${out}/assets`, { recursive: true, force: true });

export default defineConfig({
  root: here('.'),
  base: './',
  plugins: [react(), noSamples],
  build: {
    target: 'chrome103', cssTarget: 'chrome103', assetsInlineLimit: 0, modulePreload: false, outDir: out, emptyOutDir: false,
    rollupOptions: { output: { entryFileNames: 'assets/panel.js', chunkFileNames: 'assets/[name].js', assetFileNames: (a) => (a.names.some((n) => n.endsWith('.css')) ? 'assets/panel.css' : 'assets/[name][extname]') } },
  },
});
