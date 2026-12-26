import assert from 'node:assert/strict';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findTokens } from '../../../dev_discord/source/tokens.mjs';
import { manifestFiles, read } from './fake/world.mjs';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const server = manifestFiles('server_script');
const client = manifestFiles('client_script');
const shared = manifestFiles('shared_script');
const permissions = [...read('server/permissions.lua').matchAll(/\{ name = '([\w.]+)', rank = '(\w+)', group = '[^']+', label = '([^']+)' \}/g)].map((m) => ({ name: m[1], rank: m[2], label: m[3] }));

test('the manifest names every file once and keeps server files away from players', () => {
  const lua = require('luaparse');
  lua.parse(read('fxmanifest.lua'));
  const listed = [...shared, ...server, ...client];
  assert.equal(new Set(listed).size, listed.length);
  for (const f of listed) lua.parse(read(f), { luaVersion: '5.3' });
  const onDisk = ['server', 'server/panel', 'client', 'client/panel', 'config'].flatMap((d) => readdirSync(root + d).filter((f) => f !== 'panel').map((f) => `${d}/${f}`)).sort();
  assert.deepEqual([...listed].sort(), onDisk, 'nothing is missing or left over');
  assert.ok(!/dependenc(y|ies) /.test(read('fxmanifest.lua')));
  assert.deepEqual(manifestFiles('file'), ['ui/index.html', 'ui/assets/*'], 'players download the panel and nothing else');
  assert.match(read('fxmanifest.lua'), /ui_page 'ui\/index\.html'/);
  assert.ok([...shared, ...client].every((f) => !f.startsWith('server/')));
});

test('the panel files belong together, load nothing from the internet and hold no sample data', () => {
  const page = read('ui/index.html');
  const files = readdirSync(`${root}ui/assets`);
  const used = [...page.matchAll(/(?:src|href)="\.\/assets\/([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(used.sort(), ['panel.css', 'panel.js']);
  for (const f of used) assert.ok(files.includes(f), f);
  const css = read('ui/assets/panel.css'), code = read('ui/assets/panel.js');
  for (const [, url] of css.matchAll(/url\(([^)]+)\)/g)) assert.ok(url.startsWith('data:') || files.includes(url.replace(/^["']?\.\//, '').replace(/["']$/, '')), url);
  for (const f of files.filter((x) => x.endsWith('.woff2'))) assert.ok(css.includes(f), `${f} is not used`);
  const links = [...new Set([...`${page}${css}${code}`.matchAll(/https?:\/\/[\w.${}/-]+/g)].map((m) => m[0]))];
  for (const link of links) assert.match(link, /^http:\/\/www\.w3\.org\/|^https:\/\/react\.dev\/errors\/|^https:\/\/\$\{\w+\}\/\$\{\w+\}$/, link);
  assert.ok(!/Sample Staff|driftwood|overcast77|innerHTML\s*=\s*[^=]*reason/.test(code), 'sample data in the game build');
  assert.ok(!/:has\(|@container|color-mix\(|oklch\(|\d+dvh|@layer/.test(css), 'something the browser in the game cannot do');
});

test('the default ranks are exactly the approved ones', () => {
  const approved = {
    helper: 'open dashboard.view players.view players.message players.teleport players.bring players.return players.notes reports.view reports.handle',
    moderator: 'players.spectate players.freeze players.heal players.revive players.identifiers players.warn players.kick protection.view staff.noclip staff.invisible staff.names staff.blips logs.view',
    admin: 'players.ban.temporary protection.review staff.godmode staff.coordinates staff.inspect inventory.view inventory.modify vehicles.use world.use world.announce',
    senior_admin: 'players.ban.permanent players.unban protection.exceptions inventory.clear world.cleanup logs.export staff.view',
    owner: 'resources.view resources.control settings.manage',
  };
  assert.equal(permissions.length, 43);
  for (const [rank, names] of Object.entries(approved)) assert.deepEqual(permissions.filter((p) => p.rank === rank).map((p) => p.name).sort(), names.split(' ').sort(), rank);
  const doc = read('docs/PERMISSIONS.md');
  const names = { helper: 'Helper', moderator: 'Moderator', admin: 'Admin', senior_admin: 'Senior Admin', owner: 'Owner' };
  for (const p of permissions) assert.ok(doc.includes(`| \`dev_admin.${p.name}\` | ${p.label} | ${names[p.rank]} |`), p.name);
  assert.ok(!/^\s*add_ace.*dev_admin\.(?!name\.of\.permission)/m.test(require('node:fs').readFileSync(`${root}../dev_discord/config/permissions.cfg`, 'utf8').replace(/^#\s*/gm, '')), 'the bot ships no lines that would replace these ranks');
});

test('source rules: every client message is guarded, and nothing can run code or commands', () => {
  for (const f of server) {
    const text = read(f);
    if (f !== 'server/guard.lua') assert.ok(!/RegisterNetEvent|RegisterServerEvent/.test(text), `${f} registers an event without Guard.on`);
    assert.ok(!/(?<![.\w])(load|loadstring|dofile)\s*\(|=\s*(load|loadstring|dofile)\b|\b(ExecuteCommand|SetHttpHandler)\b|(?<![.\w])(io|debug)\.|(?<![.\w])os\.(?!time)/.test(text), f);
    assert.equal(/PerformHttpRequest/.test(text), f === 'server/vpn.lua', `${f}: only the VPN check may use the internet`);
    for (const [, head] of text.matchAll(/Database\.insertRows\(([^,\n]+)/g)) if (!head.startsWith('head')) assert.match(head, /^('INSERT INTO dev_admin_\w+ \([\w$]*|HEAD$)/, `${f}: ${head}`);
    if (f !== 'server/database.lua') for (const [, , sql, tail] of text.matchAll(/Database\.(?:query|insert|update)\(\(?(\[\[|'|")([\s\S]*?)(?:\]\]|\1)(\)?:format\([^\n]*)?/g)) {
      assert.ok(!/\.\.|%d/.test(sql), `${f} builds SQL from text`);
      const places = sql.match(/%s/g)?.length ?? 0;
      assert.equal(places > 0, Boolean(tail), `${f}: ${sql}`);
      if (tail) assert.match(tail, /^\)?:format\((marks(, marks)*|Database\.marks\(#\w+\)(, Database\.marks\(#\w+\))*)\)/, `${f}: ${sql}`);
    }
    assert.ok(!/GetConvar\([^)]*\)[^\n]*(Log\.|print|TriggerClientEvent)/.test(text), f);
  }
  const all = server.map(read).join('\n');
  assert.ok(!/(UPDATE|DELETE FROM) dev_admin_actions/i.test(all), 'the history is append-only');
  assert.deepEqual([...new Set([...all.matchAll(/GetConvar\('([\w]+)'/g)].map((m) => m[1]))].sort(), ['dev_admin_hash_secret', 'dev_admin_protection', 'dev_admin_vpn_key', 'sv_projectName']);
  for (const f of [...shared, ...client]) assert.ok(!/GetConvar|identifier|license|token/i.test(read(f)), f);
  for (const f of [...shared, ...server, ...client]) assert.ok(!/TODO|FIXME|lorem/i.test(read(f)), f);
});

test('every table and statement is valid MariaDB and drops nothing', () => {
  const { Parser } = require('node-sql-parser');
  const parser = new Parser();
  const statements = [
    ...readdirSync(`${root}migrations`).flatMap((f) => read(`migrations/${f}`).split(';')),
    ...[...read('server/database.lua').matchAll(/(?:\[\[|')((?:SELECT|INSERT|CREATE)[\s\S]*?)(?:\]\]|')/g)].map((m) => m[1]),
  ].map((s) => s.trim()).filter(Boolean);
  assert.ok(statements.length >= 5);
  for (const sql of statements) {
    assert.doesNotThrow(() => parser.astify(sql.replace(/\?/g, '1'), { database: 'MariaDB' }), sql);
    assert.ok(!/\b(DROP|TRUNCATE|DELETE)\b/i.test(sql), sql);
    for (const [, table] of sql.matchAll(/(?:TABLE IF NOT EXISTS|INTO|FROM) (\w+)/g)) assert.match(table, /^dev_admin_/);
  }
});

test('no file that ships contains a token or a path of the computer that built it', () => {
  assert.deepEqual(findTokens(root), []);
  const walk = (dir) => readdirSync(dir).filter((f) => f !== 'node_modules').flatMap((f) => (statSync(`${dir}/${f}`).isDirectory() ? walk(`${dir}/${f}`) : [`${dir}/${f}`]));
  for (const f of walk(root.replace(/[\\/]$/, ''))) assert.ok(!/[A-Z]:[\\/]Users[\\/]\w/i.test(read(f.slice(root.length))), f);
  for (const f of ['docs/GUIDE.md', 'docs/PERMISSIONS.md', 'docs/LIVE-TESTS.md', 'docs/TEST-RESULTS.md']) assert.ok(existsSync(root + f), f);
});

test('no code file has a comment', () => {
  for (const f of ['fxmanifest.lua', ...shared, ...server, ...client]) assert.deepEqual(require('luaparse').parse(read(f), { luaVersion: '5.3', comments: true }).comments.map((c) => c.raw), [], f);
  for (const f of readdirSync(`${root}migrations`)) assert.ok(!/--|\/\*|^\s*#/m.test(read(`migrations/${f}`)), f);
});
