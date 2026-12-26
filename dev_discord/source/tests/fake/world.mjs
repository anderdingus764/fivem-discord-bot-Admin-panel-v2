import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { FakeDatabase } from './database.mjs';
import { FakeDiscord } from './discord.mjs';
import { delay, FakeServer, until } from './server.mjs';

export const ID = { owner: '500000000000000001', senior: '500000000000000002', admin: '500000000000000003', mod: '500000000000000004', helper: '500000000000000005', member: '500000000000000006', other: '500000000000000007', cop: '500000000000000008', admin2: '500000000000000009' };

export async function world(options = {}) {
  const discord = await new FakeDiscord(options.discord).start();
  const guild = options.guild === false ? null : discord.addGuild(options.guild);
  if (guild) for (const [name, id] of Object.entries(ID)) if (id !== ID.owner) discord.addMember(guild, id, name);
  const database = new FakeDatabase();
  const server = new FakeServer({ discord, database, ...options.server });
  return { discord, guild, database, server };
}

export const finished = (server) => until(() => server.text().includes('failed\n====') && server.text().includes('Commands:'), 'the start-up report', 40_000).catch((e) => { throw new Error(`${e.message}\n${server.text()}`); });

export const online = ({ server, discord }) =>
  until(() => {
    const text = server.output.slice(server.began).join('\n').replace(/\^\d/g, '');
    return discord.sessions.size === 1 && text.includes('failed\n====') && text.includes('Commands:');
  }, 'the bot to be back in Discord', 40_000);

const root = fileURLToPath(new URL('../../../', import.meta.url));
const migrations = readdirSync(`${root}migrations`).sort().map((f) => f.replace('.sql', ''));

export function applyMigrations(database, names = migrations) {
  for (const name of names) {
    const migration = readFileSync(`${root}migrations/${name}.sql`, 'utf8').replace(/^--.*$/gm, '');
    for (const statement of migration.split(';')) if (statement.trim()) database.run('query', statement, []);
  }
}

function insertRows(database, tables) {
  for (const [table, rows] of Object.entries(tables)) {
    if (table === 'dev_discord_migrations') database.run('query', 'CREATE TABLE IF NOT EXISTS dev_discord_migrations (name VARCHAR(64) NOT NULL PRIMARY KEY, applied_at BIGINT NOT NULL)', []);
    for (const row of rows) database.run('insert', `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
  }
}

function snapshotFile() {
  const hash = createHash('sha256');
  for (const file of ['dist/server.js', 'config/config.js', 'config/community.js', 'source/tests/fake/world.mjs', 'source/tests/fake/discord.mjs', ...migrations.map((m) => `migrations/${m}.sql`)]) hash.update(readFileSync(root + file));
  return `${tmpdir()}/dev_discord-test-${hash.digest('hex').slice(0, 16)}.json`;
}

export async function saveSetup() {
  const file = snapshotFile();
  if (existsSync(file)) return;
  const w = await world();
  w.server.start();
  await finished(w.server);
  const { guild, database } = w;
  await until(() => database.all('SELECT * FROM dev_discord_rosters').length === 7, 'the rosters', 40_000);
  const tables = Object.fromEntries(database.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map(({ name }) => [name, database.all(`SELECT * FROM ${name}`)]));
  const state = {
    botPosition: guild.roles.get(guild.botRole).position,
    ownerRoles: guild.members.get(ID.owner).roles,
    roles: [...guild.roles.values()].filter((r) => r.id !== guild.id && r.id !== guild.botRole),
    channels: [...guild.channels.values()],
    messages: [...guild.messages.values()].map((m) => ({ ...m, file: undefined, files: m.files.map(({ name, info }) => ({ name, info })) })),
    tables,
  };
  await finish(w);
  writeFileSync(`${file}.${process.pid}`, JSON.stringify(state));
  renameSync(`${file}.${process.pid}`, file);
}

function loadSetup({ guild, database }) {
  const state = JSON.parse(readFileSync(snapshotFile(), 'utf8'));
  for (const r of state.roles) guild.roles.set(r.id, r);
  guild.roles.get(guild.botRole).position = state.botPosition;
  guild.members.get(ID.owner).roles = state.ownerRoles;
  for (const c of state.channels) guild.channels.set(c.id, c);
  for (const m of state.messages) guild.messages.set(m.id, m);
  applyMigrations(database);
  insertRows(database, Object.fromEntries(Object.entries(state.tables).filter(([name]) => name !== 'dev_discord_audit_log')));
  database.statements.clear();
}

export async function ready(options) {
  const w = await world(options);
  if (!options?.guild && existsSync(snapshotFile())) loadSetup(w);
  options?.before?.(w);
  w.server.start();
  await finished(w.server);
  const give = (id, ...names) => w.discord.setRoles(w.guild, id, names.map((n) => w.discord.role(w.guild, n).id));
  give(ID.senior, 'Senior Admin');
  give(ID.admin, 'Admin');
  give(ID.admin2, 'Admin');
  give(ID.mod, 'Moderator');
  give(ID.helper, 'Helper');
  give(ID.member, 'Verified Member');
  give(ID.cop, 'Police', 'EMS', 'Developer', 'Verified Member');
  return { ...w, give };
}

export async function upgraded(change = () => {}, from = '1.0') {
  const w = await world();
  const { discord, guild, database } = w;
  const old = JSON.parse(readFileSync(new URL(from === '1.0' ? './v1-state.json' : './v12-state.json', import.meta.url), 'utf8'));
  for (const r of old.roles) guild.roles.set(r.id, r);
  guild.roles.get(guild.botRole).position = old.roles.length + 1;
  for (const c of old.channels) guild.channels.set(c.id, c);
  for (const m of old.messages) guild.messages.set(m.id, { files: [], attachments: [], ...m });
  for (const m of old.members ?? []) if (guild.members.has(m.id)) guild.members.get(m.id).roles = m.roles;
  applyMigrations(database, from === '1.0' ? ['001_initial'] : ['001_initial', '002_duty']);
  insertRows(database, old.tables);
  database.statements.clear();
  change({ ...w, channel: (name) => discord.channel(guild, name), role: (name) => discord.role(guild, name) });
  w.server.start();
  await finished(w.server);
  return w;
}

export async function restartDuringSave({ server, database, discord }, table) {
  const run = database.run;
  let again = null;
  database.run = function (kind, sql, ...rest) {
    const answer = run.call(this, kind, sql, ...rest);
    if (!again && sql.includes(`UPDATE ${table} SET last_seen_at`)) again = server.restart();
    return answer;
  };
  server.advance(61_000);
  await until(() => again !== null, 'the save of every minute');
  database.run = run;
  await again;
  await online({ server, discord });
  await delay(400);
}

export async function finish({ discord, server, database }) {
  await server.stopResource();
  for (let i = 0; i < 100 && discord.sessions.size; i++) await delay(20);
  const left = discord.sessions.size;
  await discord.stop();
  await server.agent.destroy();
  const text = server.text();
  assert.deepEqual(server.offThread, [], 'a native ran off the main thread');
  assert.ok(!text.includes('SCRIPT ERROR'), text);
  assert.ok(!text.includes(discord.token), 'the token was printed');
  assert.ok(!database.all("SELECT name FROM sqlite_master WHERE type = 'table'").some((t) => database.all(`SELECT * FROM ${t.name}`).some((r) => JSON.stringify(r).includes(discord.token))), 'the token was stored');
  assert.ok(!JSON.stringify(server.netEvents).includes(discord.token), 'the token was sent to a client');
  assert.ok(!JSON.stringify(server.netEvents).includes('license:'), 'an identifier was sent to a client');
  assert.deepEqual(discord.pings, [], 'a message could ping people');
  assert.equal(left, 0, 'the Discord session was not closed');
  assert.ok(discord.maxSessions <= 1, 'more than one Discord session was open');
}
