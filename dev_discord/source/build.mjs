import { build } from 'esbuild';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { here, settings } from './bundle.mjs';
import { findTokens } from './tokens.mjs';

const root = path.join(here, '..');
const outfile = path.join(root, 'dist/server.js');

const stopOnToken = (when, found) => {
  if (!found.length) return;
  console.error(`Stopped ${when}: a bot token is written in ${found.join(', ')}. Remove it there. It belongs only in server.cfg.`);
  process.exit(1);
};

stopOnToken('before building', findTokens(root).filter((file) => file !== 'dist/server.js'));
await build({ ...settings, entryPoints: [path.join(here, 'src/main.ts')], outfile, format: 'iife', legalComments: 'inline', logLevel: 'info' });
const found = findTokens(root);
if (found.includes('dist/server.js')) rmSync(outfile);
stopOnToken('after building', found);