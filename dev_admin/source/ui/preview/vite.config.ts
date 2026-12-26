import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const pictures = here('../../../../[ox]/ox_inventory/web/images/');
const NAMES = ['water', 'burger', 'sprunk', 'bandage', 'medikit', 'phone', 'radio', 'lockpick', 'armour', 'money', 'black_money', 'parachute', 'scrapmetal', 'card_id', 'carkey', 'WEAPON_PISTOL', 'WEAPON_FLASHLIGHT', 'ammo-9', 'fries', 'donut'];
const picture = (name: string) => `data:image/png;base64,${readFileSync(`${pictures}${name}.png`).toString('base64')}`;

const itemImages: Plugin = {
  name: 'item-images',
  resolveId: (id) => (id === 'virtual:item-images' ? '\0item-images' : null),
  load: (id) => (id === '\0item-images' ? `export default ${JSON.stringify(Object.fromEntries(NAMES.filter((n) => existsSync(`${pictures}${n}.png`)).map((n) => [n, picture(n)])))}` : null),
};

const oneFile: Plugin = {
  name: 'one-file',
  enforce: 'post',
  generateBundle(_, bundle) {
    const files = Object.values(bundle);
    const page = files.find((f) => f.fileName.endsWith('.html'));
    if (!page || page.type !== 'asset') throw new Error('no page');
    let html = String(page.source).replace(/\s*<script type="module"[^>]*><\/script>/g, '').replace(/\s*<link rel="stylesheet"[^>]*>/g, '');
    for (const f of files) {
      if (f === page) continue;
      if (f.type === 'chunk') html = html.replace('</body>', () => `<script type="module">${f.code.replace(/<\/script/g, '<\\/script')}</script></body>`);
      else if (f.fileName.endsWith('.css')) html = html.replace('</head>', () => `<style>${String(f.source)}</style>\n</head>`);
      else throw new Error(`${f.fileName} is not inside the page`);
      delete bundle[f.fileName];
    }
    page.source = html;
  },
};

export default defineConfig({
  root: here('.'),
  base: './',
  plugins: [react(), itemImages, oneFile],
  build: { target: 'chrome103', cssTarget: 'chrome103', assetsInlineLimit: 10_000_000, modulePreload: false, outDir: process.env.PREVIEW_OUT ?? here('build'), emptyOutDir: true, rollupOptions: { input: here(process.env.PREVIEW_PAGE ?? 'index.html') } },
});
