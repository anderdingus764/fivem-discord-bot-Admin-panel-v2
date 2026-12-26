import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export function hasToken(text) {
  for (const [, id] of text.matchAll(/([\w-]{22,30})\.[\w-]{5,8}\.[\w-]{25,}/g)) {
    if (/^\d{17,20}$/.test(Buffer.from(id, 'base64url').toString('latin1'))) return true;
  }
  return false;
}

export function findTokens(root) {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.name === 'node_modules' || full === path.join(root, 'source', 'tests')) return [];
      return entry.isDirectory() ? walk(full) : [full];
    });
  return walk(root)
    .filter((file) => hasToken(readFileSync(file, 'latin1')))
    .map((file) => path.relative(root, file).replaceAll('\\', '/'));
}
