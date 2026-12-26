import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildSync } from 'esbuild';
import { PANEL_COUNT } from './fake/expected.mjs';
import { delay } from './fake/server.mjs';
import { finish, finished, ID, ready, world } from './fake/world.mjs';
import { findTokens, hasToken } from '../tokens.mjs';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const load = (file) => {
  const out = buildSync({ entryPoints: [`${root}source/src/${file}`], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent' }).outputFiles[0].text;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out)(module, module.exports, require);
  return module.exports;
};
const communityFile = () => { const box = {}; vm.runInNewContext(read('config/community.js'), box); return JSON.parse(JSON.stringify(box.DevDiscordCommunity)); };
const configFile = () => { const box = {}; vm.runInNewContext(read('config/config.js'), box); return JSON.parse(JSON.stringify(box.DevDiscordConfig)); };

test('the manifest lists files that exist and Lua files are valid', () => {
  const lua = require('luaparse');
  const manifest = read('fxmanifest.lua');
  lua.parse(manifest);
  lua.parse(read('client/main.lua').replace(/`/g, ''), { luaVersion: '5.3' });
  for (const [, file] of manifest.matchAll(/'((?:config|dist|client|migrations)\/[^'*]+)'/g)) assert.ok(existsSync(root + file), file);
  assert.match(manifest, /node_version '22'/);
  assert.ok(!/config\.js|permissions\.cfg|server\.js/.test(manifest.split(/client_scripts?|files/).slice(1).join('').split('server_scripts')[0]), 'server files are never sent to clients');
});

test('no file that ships contains a bot token or a path of the computer that built it', () => {
  const id = Buffer.from('123456789012345678').toString('base64url');
  assert.ok(hasToken(`x = "${id}.Gabcde.${'a1B2'.repeat(10)}"`), 'the check itself works');
  assert.ok(!hasToken('some.ordinary.code and.a_very_long_identifier_name_here.like.this_one_that_goes_on_and_on'));
  assert.deepEqual(findTokens(root), []);
  assert.ok(!/AppData|[A-Z]:[\\/]Users|scratchpad/i.test(read('dist/server.js')));
});

test('the documentation names every role, channel and command that exists', async () => {
  const { CATEGORY_PLAN } = load('setup/plan.ts');
  const { roles } = load('config/config.ts').buildConfig({}, {}).config;
  const text = read('docs/PERMISSIONS.md');
  for (const c of CATEGORY_PLAN) for (const x of c.channels) assert.ok(text.includes(`| ${x.icon} ${x.name} | \`${x.key}\` |`), x.key);
  for (const r of Object.values(roles)) assert.ok(text.includes(r.name), r.name);
  const numbers = `${Object.keys(roles).length} roles, ${CATEGORY_PLAN.length} categories, ${CATEGORY_PLAN.flatMap((c) => c.channels).length} channels`;
  assert.ok(read('docs/LIVE-TESTS.md').includes(numbers), numbers);
  const { COMMAND_HELP } = load('commands/guide.ts');
  const help = COMMAND_HELP.map((c) => c.command).join('\n');
  const w = await ready();
  assert.equal(w.discord.commands.length, 16);
  for (const c of w.discord.commands) {
    if (c.name === 'help') continue;
    for (const sub of c.options.filter((o) => o.type === 1)) assert.match(help, new RegExp(`/${c.name} [^\n]*\\b${sub.name}\\b`), `/${c.name} ${sub.name}`);
  }
  await finish(w);
});

test('config.js equals the built-in defaults', () => {
  const { DEFAULTS, loadConfig } = load('config/config.ts');
  assert.deepEqual(configFile(), JSON.parse(JSON.stringify(DEFAULTS)));
  assert.deepEqual(loadConfig(configFile()).problems, []);
});

test('community.js equals the built-in defaults, and bad values in it are named', () => {
  const { COMMUNITY_DEFAULTS, loadCommunity } = load('config/community.ts');
  assert.deepEqual(communityFile(), JSON.parse(JSON.stringify(COMMUNITY_DEFAULTS)));
  assert.deepEqual(loadCommunity(communityFile()).problems, []);
  for (const raw of [undefined, null, 5, 'x', []]) {
    const r = loadCommunity(raw);
    assert.deepEqual(r.community, COMMUNITY_DEFAULTS);
    assert.ok(r.problems.length);
  }
  const c = communityFile();
  c.rosters.paper = 'napkin';
  c.leave.maxDays = -4;
  c.departments.lspd.short = { toString: 1 };
  c.departments.ems.ranks = 'none';
  c.messages.how_to_join = 7;
  const r = loadCommunity(c);
  assert.ok(r.problems.length >= 5, r.problems.join('\n'));
  assert.deepEqual([r.community.rosters.paper, r.community.departments.lspd.short, r.community.departments.ems.ranks, r.community.messages.how_to_join], [COMMUNITY_DEFAULTS.rosters.paper, 'LSPD', COMMUNITY_DEFAULTS.departments.ems.ranks, COMMUNITY_DEFAULTS.messages.how_to_join]);
  assert.ok(r.community.leave.maxDays >= 1);
});

test('bad settings are replaced by defaults and named', () => {
  const { DEFAULTS, loadConfig } = load('config/config.ts');
  for (const raw of [undefined, null, 5, 'x', []]) {
    const r = loadConfig(raw);
    assert.deepEqual(r.config, DEFAULTS);
    assert.ok(r.problems.length);
  }
  const c = configFile();
  c.permissions.outageMinutes = 600;
  c.branding.color = 'red';
  c.minimumRank.staffManage = 'everyone';
  c.tickets.categories = [{ id: 'bad:id', label: '', description: 5 }];
  c.applications.staff.questions = ['x'.repeat(80)];
  c.reports.categories = 'Bug';
  c.layout.separator = 'abc def';
  c.layout.skip = ['roleplay', 'staff', 7];
  c.roles.admin.icon = 'admin';
  c.roles.admin.color2 = 'gold';
  c.branding.bannerUrl = 'http://example.com/a.png';
  c.branding.connectUrl = 'javascript:alert(1)';
  c.text.rules = ['One plain line', { title: 'Two', text: 'With a title' }];
  c.text.questions = [{ question: 'Only a question' }];
  const r = loadConfig(c);
  assert.deepEqual([r.config.layout.separator, r.config.layout.skip, r.config.roles.admin.icon, r.config.roles.admin.color2, r.config.branding.bannerUrl, r.config.branding.connectUrl], ['┃', ['roleplay'], '', '', '', '']);
  assert.deepEqual(r.config.text.rules, [{ title: '', text: 'One plain line' }, { title: 'Two', text: 'With a title' }], 'the old way to write rules still works');
  assert.deepEqual(r.config.text.questions, DEFAULTS.text.questions);
  assert.ok(r.config.permissions.outageMinutes <= 10, 'the outage limit cannot be raised above 10 minutes');
  assert.equal(r.config.branding.color, DEFAULTS.branding.color);
  assert.equal(r.config.minimumRank.staffManage, 'admin');
  assert.ok(r.config.applications.staff.questions.every((q) => q.length <= 45));
  assert.ok(Array.isArray(r.config.reports.categories));
  assert.ok(r.problems.length >= 5, r.problems.join('\n'));
});

test('the bundle needs nothing except Node.js itself', async () => {
  const w = await world();
  w.server.start();
  await finished(w.server);
  const { isBuiltin } = require('node:module');
  const outside = [...w.server.required].filter((id) => !isBuiltin(id));
  assert.deepEqual(outside.filter((id) => !['bufferutil', 'utf-8-validate', 'zlib-sync'].includes(id)), []);
  assert.match(w.server.text(), /0 failed/);
  await finish(w);
});

test('everything the bundle loads is allowed under the Node.js permission model FXServer uses', () => {
  const { spawnSync } = require('node:child_process');
  const { isBuiltin } = require('node:module');
  const modules = [...new Set([...read('dist/server.js').matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]))].filter(isBuiltin);
  assert.ok(modules.length > 20);
  assert.ok(!modules.some((m) => /child_process|worker_threads|cluster|\bvm\b|inspector/.test(m)), 'no way to start a program or a worker');
  const r = spawnSync(process.execPath, ['--permission', '--allow-fs-read=*', '-e', `for (const m of ${JSON.stringify(modules)}) require(m); console.log('ok')`], { encoding: 'utf8' });
  assert.equal(r.stdout.trim(), 'ok', r.stderr);
});

test('the longest allowed texts still fit in Discord messages', () => {
  const { buildConfig } = load('config/config.ts');
  const { panelsFor } = load('setup/panels.ts');
  const c = configFile();
  const community = communityFile();
  for (const m of Object.values(community.messages)) m.title = 'x'.repeat(80);
  let n = 0;
  const long = (size) => 'x'.repeat(size - 3) + String(++n).padStart(3, '0');
  for (const d of Object.values(community.departments)) {
    Object.assign(d, { name: long(60), short: long(12) });
    for (const r of [...Object.values(d.ranks), ...Object.values(d.divisions)]) r.role = long(100);
  }
  const x = (n) => 'x'.repeat(n);
  Object.assign(c.branding, { serverName: x(80), footer: x(80), bannerUrl: `https://${x(400)}`, connectUrl: `https://${x(400)}` });
  for (const r of Object.values(c.roles)) r.name = long(100);
  c.tickets.categories = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, label: x(80), description: x(100) }));
  Object.assign(c.text, { welcome: x(2000), ruleBreaks: x(800), verify: x(2000), tickets: x(1500), applications: x(1500) });
  c.text.rules = Array.from({ length: 11 }, () => ({ title: x(6), text: x(300) }));
  c.text.questions = Array.from({ length: 6 }, () => ({ question: x(150), answer: x(500) }));
  for (const key of Object.keys(c.minimumRank)) c.minimumRank[key] = 'helper';
  const { config, problems } = buildConfig(c, community);
  assert.deepEqual(problems, []);
  const ctx = { serverIcon: 'https://cdn.discordapp.com/icon.png', has: () => true, channel: () => '<#12345678901234567890>', role: () => '<@&12345678901234567890>', url: () => 'https://discord.com/channels/12345678901234567890/12345678901234567890' };
  const list = panelsFor(config);
  assert.ok(list.length >= PANEL_COUNT);
  for (const panel of list) {
    const payload = panel.build(config, ctx);
    let total = 0;
    for (const e of payload.embeds.map((b) => b.toJSON())) {
      total += [e.title, e.description, e.footer?.text, ...(e.fields ?? []).flatMap((f) => [f.name, f.value])].reduce((n, t) => n + (t?.length ?? 0), 0);
      for (const f of e.fields ?? []) assert.ok(f.value.length <= 1024 && f.name.length <= 256, `${panel.key}: ${f.name}`);
    }
    assert.ok(total <= 6000, `${panel.key} has ${total} characters`);
    payload.components?.forEach((row) => row.toJSON());
  }
});

test('a broken config.js still starts with defaults and says so', async () => {
  const w = await world();
  w.server.start('/* the file did not load */');
  await finished(w.server);
  assert.match(w.server.text(), /WARN {2}Configuration/);
  await finish(w);
});

test('permissions.cfg only grants what it should', () => {
  const lines = read('config/permissions.cfg').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const l of lines) assert.match(l, /^add_(ace group\.dd_\w+ [\w.]+ allow|principal group\.dd_\w+ group\.dd_\w+)$/, l);
  assert.ok(!lines.some((l) => /group\.admin| command/.test(l)), 'no raw server commands');
  assert.ok(!lines.some((l) => /dd_(police|ems|developer)/.test(l)), 'job and developer roles grant nothing');
});

test('rank rules hold for every combination', () => {
  const { refuseRankChange } = load('permissions/ranks.ts');
  const ranks = [null, 'helper', 'moderator', 'admin', 'senior_admin', 'owner'];
  const level = (r) => ranks.indexOf(r);
  let allowed = 0;
  for (const actorRank of ranks) for (const targetRank of ranks) for (const newRank of ranks) for (const self of [true, false]) for (const guildOwner of [true, false]) for (const targetOwner of [true, false]) {
    const ok = refuseRankChange({ actorId: 'a', targetId: self ? 'a' : 'b', actorRank, targetRank, newRank, actorIsGuildOwner: guildOwner, targetIsGuildOwner: targetOwner }) === null;
    if (!ok) continue;
    allowed++;
    assert.ok(!self && !targetOwner && targetRank !== newRank);
    if (!guildOwner) assert.ok(level(newRank) < level(actorRank) && level(targetRank) < level(actorRank) && newRank !== 'owner');
  }
  assert.ok(allowed > 0);
});

test('every SQL statement is valid MariaDB', async () => {
  const { Parser } = require('node-sql-parser');
  const parser = new Parser();
  const w = await ready();
  const { discord, guild, server } = w;
  server.join(1, 'Hel', ID.helper);
  server.join(2, 'Player', ID.member);
  await delay(150);
  await discord.command(guild, ID.helper, 'duty', 'on');
  await discord.command(guild, ID.helper, 'duty', 'hours');
  await discord.modal(guild, ID.member, 'dd:ticket:create:bug', { subject: 'Subject', description: 'A longer description' });
  await discord.command(guild, ID.helper, 'ticket', 'add', { user: ID.other }, 'ticket-0001');
  await discord.modal(guild, ID.helper, 'dd:ticket:closing:1', { reason: 'done now' }, 'ticket-0001');
  await discord.button(guild, ID.helper, 'dd:ticket:reopen:1', 'ticket-0001');
  await discord.modal(guild, ID.member, 'dd:app:submit:ems', { q0: 'a', q1: 'b', q2: 'c', q3: 'd' });
  await discord.button(guild, ID.admin, 'dd:app:approve:1');
  server.fire('dev_discord:report:create', [{ category: 'Bug', description: 'A longer description' }], 2);
  await delay(200);
  await discord.button(guild, ID.helper, 'dd:report:claim:1');
  await discord.modal(guild, ID.helper, 'dd:report:resolving:1', { text: 'solved' });
  await discord.button(guild, ID.helper, 'dd:report:reopen:1');
  server.advance(61_000);
  await delay(200);
  await discord.command(guild, ID.helper, 'duty', 'off');
  await discord.command(guild, ID.helper, 'duty', 'on');
  for (const [name, ...args] of [['getStaffActivity', 7], ['getReports', 1, {}], ['getReports', 1, { status: 'resolved', before: 5 }]]) assert.equal((await server.ask(name, ...args)).ok, true, name);
  assert.ok(w.database.statements.size > 40, `only ${w.database.statements.size} statements were seen`);
  for (const sql of w.database.statements) {
    assert.doesNotThrow(() => parser.astify(sql.replace(/\?/g, '1').replace(/\bstatus\b/g, '`status`'), {
 database: 'MariaDB' }), sql);
    assert.ok(!/\b(DROP|TRUNCATE)\b/i.test(sql) && (!/\bALTER\b/i.test(sql) || /^ALTER TABLE dev_discord_(\w+ ADD COLUMN IF NOT EXISTS [^,]+|role_cache MODIFY COLUMN roles TEXT NOT NULL)$/.test(sql.trim())), sql);
    assert.ok(!/(DELETE FROM|UPDATE) dev_discord_audit_log/.test(sql), 'the audit log is append-only');
  }
  await finish(w);
});

test('a migration that stopped halfway continues without losing data', async () => {
  const w = await world();
  w.database.failOn = /CREATE TABLE IF NOT EXISTS dev_discord_tickets/;
  w.server.start();
  for (let i = 0; i < 40 && !/FAIL {2}Database/.test(w.server.text()); i++) await delay(50);
  assert.match(w.server.text(), /FAIL {2}Database/);
  w.database.failOn = null;
  w.server.output.length = 0;
  await w.server.restart();
  await finished(w.server);
  assert.match(w.server.text(), /PASS {2}Database/);
  await finish(w);
});

test('source rules: no eval, shell, raw query input or unlisted network targets', () => {
  const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = `${dir}/${f}`; return statSync(p).isDirectory() ? walk(p) : [p]; });
  for (const file of walk(`${root}source/src`)) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!/\beval\(|new Function|child_process|worker_threads|ExecuteCommand\(`(?!(add|remove)_principal player\.\$\{)/.test(text), file);
    assert.ok(!/TODO|FIXME|lorem/i.test(text), file);
    assert.ok(!/MessageContent|GuildMessages|Administrator/.test(text), file);
    for (const [, inner] of text.matchAll(/(?:SELECT|UPDATE|INSERT|DELETE)[^`'"]*\$\{([^}]*)\}/g)) assert.ok(/^((?:areas|ids|part)\.map\(\(\) => '\?'\)|Math\.min\(500, Math\.max\(1, Math\.floor\(limit\)\)\))/.test(inner), `${file}: ${inner}`);
  }
  assert.ok(!/setr |sets /.test(read('config/permissions.cfg')));
});
