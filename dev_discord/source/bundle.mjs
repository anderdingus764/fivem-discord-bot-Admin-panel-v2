import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';

export const here = path.dirname(fileURLToPath(import.meta.url));

function pack(file) {
  const data = readFileSync(file);
  const folder = path.join(tmpdir(), 'dev_discord-packed');
  const saved = path.join(folder, createHash('sha256').update(data).digest('hex'));
  if (!existsSync(saved)) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(`${saved}.${process.pid}`, brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }).toString('base64'));
    renameSync(`${saved}.${process.pid}`, saved);
  }
  return readFileSync(saved, 'utf8');
}

const packed = {
  name: 'packed',
  setup(b) {
    b.onLoad({ filter: /\.(ttf|wasm)$/ }, ({ path: file }) => ({ contents: pack(file), loader: 'text' }));
    b.onResolve({ filter: /binary-?trie/i }, (a) => (/unicode-properties/.test(a.importer) ? { path: path.join(here, 'node_modules/unicode-properties/binaryTrie.browser.js') } : null));
  },
};

const blocked = {
  name: 'blocked',
  setup: (b) => b.onResolve({ filter: /^(node:)?(child_process|worker_threads)$/ }, () => ({ path: path.join(here, 'stubs/blocked.cjs') })),
};

export const settings = {
  absWorkingDir: here,
  bundle: true,
  platform: 'node',
  target: 'node22',
  charset: 'ascii',
  preserveSymlinks: true,
  alias: { fontkit: './node_modules/fontkit/dist/browser/index.js' },
  plugins: [packed, blocked],
  external: ['zlib-sync', 'bufferutil', 'utf-8-validate', '@discordjs/opus', 'erlpack'],
};