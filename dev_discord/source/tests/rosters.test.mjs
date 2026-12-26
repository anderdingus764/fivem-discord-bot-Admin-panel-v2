import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { buildSync } from 'esbuild';
import { PERMS } from './fake/discord.mjs';
import { delay, until } from './fake/server.mjs';
import { finish, finished, ID, ready, world } from './fake/world.mjs';

const DAY = 86_400_000;
const CHANNEL = { staff: 'staff-rosters', lspd: 'lspd-roster', bcso: 'bcso-roster', sahp: 'sahp-roster', law: 'police-roster', ems: 'ems-roster', fire: 'fire-roster' };
const KEYS = Object.keys(CHANNEL);
const cmd = (w, actor, name, options = {}, sub) => w.discord.command(w.guild, actor, name, sub, options);
const rosterRows = (w) => w.database.all("SELECT name FROM sqlite_master WHERE name = 'dev_discord_rosters'").length ? w.database.all('SELECT * FROM dev_discord_rosters') : [];
const posted = (w) => until(() => rosterRows(w).length === KEYS.length, 'all rosters', 40_000);
const message = (w, key) => w.discord.messagesIn(w.guild, CHANNEL[key]).at(-1);
const file = (m, kind) => (m.files ?? m.__files).find((f) => f.name.endsWith(`.${kind}`));
const csv = (m) => file(m, 'csv').data.toString('utf8');
const audit = (w, action) => w.database.all('SELECT * FROM dev_discord_audit_log WHERE action = ? ORDER BY id', action);
const member = (w, id, d) => w.database.all("SELECT * FROM dev_discord_members WHERE discord_id = ? AND department = ? AND status = 'active'", id, d)[0];
const edits = (w) => Object.fromEntries(KEYS.map((k) => [k, message(w, k)?.edits]));
const problems = (w) => w.discord.messagesIn(w.guild, 'bot-errors').map((m) => JSON.stringify(m.embeds)).join('\n');

function unzip(data) {
  const out = {};
  let at = data.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const count = data.readUInt16LE(at + 10);
  at = data.readUInt32LE(at + 16);
  for (let i = 0; i < count; i++) {
    const [method, size, name, extra, note, from] = [data.readUInt16LE(at + 10), data.readUInt32LE(at + 20), data.readUInt16LE(at + 28), data.readUInt16LE(at + 30), data.readUInt16LE(at + 32), data.readUInt32LE(at + 42)];
    const start = from + 30 + data.readUInt16LE(from + 26) + data.readUInt16LE(from + 28);
    const body = data.subarray(start, start + size);
    out[data.toString('utf8', at + 46, at + 46 + name)] = method ? inflateRawSync(body) : body;
    at += 46 + name + extra + note;
  }
  return out;
}

function sound(m, kinds = ['png', 'pdf', 'xlsx', 'csv']) {
  assert.deepEqual((m.files ?? m.__files).map((f) => f.name.split('.').pop()), kinds);
  for (const kind of kinds) {
    const { data, name } = file(m, kind);
    assert.ok(data.length > 200 && data.length < 8 * 1024 * 1024, `${name} has ${data.length} bytes`);
    if (kind === 'png') assert.equal(data.toString('latin1', 1, 4), 'PNG');
    if (kind === 'pdf') assert.ok(data.toString('latin1', 0, 5) === '%PDF-' && data.toString('latin1').trimEnd().endsWith('%%EOF'));
    if (kind === 'xlsx') assert.ok(unzip(data)['xl/worksheets/sheet1.xml'].toString().endsWith('</worksheet>'));
    if (kind === 'csv') assert.ok(data.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), 'the CSV opens with the right letters in Excel');
  }
}

async function withChief(options) {
  const w = await ready(options);
  await delay(300);
  w.give(ID.other, 'Chief of Police', 'Verified Member');
  await until(() => member(w, ID.other, 'lspd') && w.database.all('SELECT * FROM dev_discord_member_history WHERE discord_id = ?', ID.other).length, 'the chief on the roster', 30_000);
  return w;
}

async function settle(w, ...keys) {
  const before = edits(w);
  const done = () => keys.every((k) => message(w, k).edits > before[k]);
  for (let i = 0; i < 4 && !done(); i++) {
    w.server.advance(31_000);
    await until(done, 'this round', 8000).catch(() => undefined);
  }
  assert.ok(done(), `new files for ${keys}\n${w.server.text().slice(-2500)}\n${problems(w)}`);
}

test('every roster is posted once in its own private channel, and a restart changes nothing', async () => {
  const w = await world();
  w.server.start();
  await finished(w.server);
  await posted(w);
  const { discord, guild, database } = w;
  for (const key of KEYS) {
    const all = discord.messagesIn(guild, CHANNEL[key]);
    assert.equal(all.length, 1, key);
    sound(all[0]);
    assert.equal(all[0].embeds[0].image.url, `attachment://${file(all[0], 'png').name}`);
    assert.deepEqual(all[0].components[0].components.map((c) => c.label), ['Download Excel', 'Download PDF', 'Refresh', 'View history']);
    assert.ok(!discord.canIn(guild, discord.channel(guild, CHANNEL[key]), [discord.role(guild, 'Verified Member').id], PERMS.view), `${key} is private`);
  }
  const styles = database.all('SELECT * FROM dev_discord_roster_styles');
  for (const what of ['design', 'palette', 'seal']) assert.equal(new Set(styles.map((s) => s[what])).size, KEYS.length, `every roster has its own ${what}`);
  for (const what of ['callsign_format', 'badge_from']) assert.equal(new Set(styles.map((s) => s[what]).filter(Boolean)).size, 5);
  const ids = KEYS.map((k) => message(w, k).id);

  await w.server.restart();
  await until(() => (w.server.text().match(/failed\n====/g) ?? []).length === 2, 'the second start', 30_000);
  await delay(1500);
  assert.deepEqual(KEYS.map((k) => message(w, k).id), ids);
  assert.deepEqual(Object.values(edits(w)), KEYS.map(() => 0), 'nothing changed, so nothing is made again');
  assert.deepEqual(database.all('SELECT * FROM dev_discord_roster_styles'), styles, 'looks stay the same');
  assert.equal(database.all("SELECT * FROM dev_discord_roster_copies WHERE message_id <> '0'").length, 0, 'no weekly copy of a week before the rosters existed');
  await finish(w);
});

test('quick changes are grouped into one update with real data only', async () => {
  const w = await withChief();
  await cmd(w, ID.other, 'hire', { user: ID.member });
  await cmd(w, ID.other, 'promote', { user: ID.member, reason: 'Good work' });
  await cmd(w, ID.other, 'training', { user: ID.member, certification: 'Radar' }, 'add');
  assert.match((await cmd(w, ID.other, 'roster', { user: ID.member, text: '=SUM(A1:A9) and more' }, 'note')).text, /^Note saved/);
  const quiet = () => ({ ...edits(w), staff: null });
  const before = quiet();
  await delay(300);
  assert.deepEqual(quiet(), before, 'nothing is posted before the half minute is over');
  await settle(w, 'lspd', 'law');
  await delay(600);
  const after = edits(w);
  assert.deepEqual([after.lspd, after.law, after.ems, after.bcso], [1, 1, 0, 0], 'one update for five changes');
  const m = message(w, 'lspd');
  sound(m);
  const row = member(w, ID.member, 'lspd');
  const line = csv(m).split('\r\n').find((l) => l.includes(row.callsign));
  assert.ok(line.includes(String(row.badge)) && line.includes('member') && line.includes('Officer') && line.includes('Radar'), line);
  assert.ok(line.includes("'=SUM(A1:A9)"), 'a formula in a note stays text');
  assert.ok(/Not recorded/.test(line), 'hours nobody recorded are not invented');
  assert.match(m.embeds[0].description, /2 of \d+ places filled/);
  assert.ok(csv(m).includes('Vacant'));
  const everything = KEYS.flatMap((k) => message(w, k).files.filter((f) => f.data).map((f) => (f.name.endsWith('xlsx') ? Object.values(unzip(f.data)).join('') : f.data.toString('latin1')))).join('');
  for (const secret of [...Object.values(ID), 'license:', '@example']) assert.ok(!everything.includes(secret), `${secret} is in a file`);

  await cmd(w, ID.other, 'discharge', { user: ID.member, reason: 'Moved away' });
  await settle(w, 'lspd');
  assert.ok(!csv(message(w, 'lspd')).includes(row.callsign));
  await finish(w);
});

test('every click checks the permission again and is written to the log', async () => {
  const w = await withChief();
  const { discord, guild } = w;
  const click = (id, action, key) => discord.button(guild, id, `dd:roster:${action}:${key}`, CHANNEL[key]);
  for (const action of ['xlsx', 'pdf', 'refresh', 'history']) for (const key of ['lspd', 'staff', 'law']) assert.match((await click(ID.member, action, key)).text, /^Not done/, `${action} ${key}`), w.server.advance(3000);
  assert.equal(audit(w, 'Roster downloaded').length, 0);
  assert.ok(audit(w, 'Attempt denied').length >= 12);

  await cmd(w, ID.other, 'hire', { user: ID.member });
  const excel = await click(ID.member, 'xlsx', 'lspd');
  assert.ok(excel.ephemeral, 'only the person who clicked sees the file');
  sound(excel.last, ['xlsx']);
  assert.ok(unzip(file(excel.last, 'xlsx').data)['xl/sharedStrings.xml'].toString().includes(member(w, ID.member, 'lspd').callsign), 'a download has the newest data, also before the message is updated');
  sound((await click(ID.member, 'pdf', 'law')).last, ['pdf']);
  assert.match((await click(ID.member, 'history', 'lspd')).text, /Only LSPD Command/);
  assert.match((await click(ID.member, 'refresh', 'lspd')).text, /Only LSPD Command/);
  assert.match((await click(ID.member, 'xlsx', 'ems')).text, /Only EMS members/);
  assert.match((await click(ID.member, 'xlsx', 'nothing')).text, /not used on this server/);
  w.server.advance(11_000);
  assert.match((await click(ID.other, 'history', 'lspd')).text, /member\*\*: Hired/);
  assert.match((await click(ID.admin, 'history', 'lspd')).text, /Only LSPD Command/, 'an Admin may read a department, not run it');
  assert.match((await click(ID.other, 'refresh', 'lspd')).text, /^Roster updated/);
  assert.match((await click(ID.other, 'refresh', 'lspd')).text, /less than a minute ago/);
  assert.match((await click(ID.other, 'refresh', 'staff')).text, /Only Admins/);

  const all = await cmd(w, ID.member, 'roster', {}, 'download');
  sound(all.last);
  const view = await cmd(w, ID.member, 'roster', {}, 'view');
  sound(view.last, ['png']);
  await cmd(w, ID.other, 'discharge', { user: ID.member, reason: 'Moved away' });
  assert.match((await click(ID.member, 'xlsx', 'lspd')).text, /Only LSPD members/);
  assert.deepEqual([audit(w, 'Roster downloaded').length, audit(w, 'Roster history viewed').length, audit(w, 'Roster refreshed').length, audit(w, 'Roster viewed').length], [3, 1, 1, 1]);
  await until(() => /Roster downloaded/.test(JSON.stringify(discord.messagesIn(guild, 'roster-log').map((m) => m.embeds))), 'the roster log');
  await finish(w);
});

test('a new look is chosen from three previews by an Owner and survives restarts', async () => {
  const w = await withChief();
  const { discord, guild, database } = w;
  const styles = () => Object.fromEntries(database.all('SELECT * FROM dev_discord_roster_styles').map((s) => [s.roster, s]));
  const before = styles();
  for (const id of [ID.other, ID.senior]) assert.match((await cmd(w, id, 'roster', { roster: 'lspd' }, 'restyle')).text, /Only an Owner/);
  const shown = await cmd(w, ID.owner, 'roster', { roster: 'lspd' }, 'restyle');
  await until(() => shown.last.__files?.length === 3, 'three previews', 20_000);
  assert.deepEqual(styles(), before, 'a preview changes nothing');
  const ids = shown.last.components[0].components.map((c) => c.custom_id);
  assert.equal(ids.length, 4);
  const designs = ids.slice(0, 3).map((id) => id.split('.')[1]);
  assert.equal(new Set([...designs, before.lspd.design]).size, 4, 'three different designs');
  for (const d of designs) assert.ok(!Object.values(before).some((s) => s.design === d), 'none of them is used by another roster');

  assert.match((await discord.button(guild, ID.senior, ids[1], 'admin-chat')).text, /Only an Owner/);
  const picked = await discord.button(guild, ID.owner, ids[1], 'admin-chat');
  await until(() => styles().lspd.design === designs[1] && /Open the roster message/.test(picked.last.embeds[0].description), 'the new look', 20_000);
  const after = styles();
  assert.deepEqual([after.lspd.badge_from, after.lspd.callsign_format], [before.lspd.badge_from, before.lspd.callsign_format], 'numbers and callsigns stay');
  assert.deepEqual({ ...after, lspd: null }, { ...before, lspd: null });
  assert.equal(audit(w, 'Roster restyled').length, 1);
  assert.match((await discord.button(guild, ID.owner, `dd:roster:pick:ems.${designs[1]}.${after.lspd.palette}.${after.lspd.seal}`, 'admin-chat')).text, /Another roster just took/);
  assert.match((await discord.button(guild, ID.owner, 'dd:roster:pick:ems.none.none.none', 'admin-chat')).text, /does not exist any more/);

  const { edits: made } = message(w, 'lspd');
  await w.server.restart();
  await until(() => (w.server.text().match(/failed\n====/g) ?? []).length === 2, 'the second start', 30_000);
  await delay(800);
  assert.deepEqual(styles(), after);
  assert.equal(message(w, 'lspd').edits, made);
  await finish(w);
});

test('the combined police history keeps the notes and reasons of each department private', async () => {
  const w = await withChief();
  const run = (name, options, sub) => cmd(w, ID.senior, name, { user: ID.member, department: 'bcso', ...options }, sub);
  assert.match((await run('hire', {})).text, /Hired/);
  assert.match((await run('promote', { reason: 'Private reason' })).text, /Promoted/);
  assert.match((await run('roster', { text: 'Private note' }, 'note')).text, /Note saved/);
  const law = async (id) => (await cmd(w, id, 'roster', { roster: 'law' }, 'history')).text;
  const lspd = await law(ID.other);
  assert.match(lspd, /member\*\*: Promoted/);
  assert.match(lspd, /member\*\*: Note changed, by/);
  assert.ok(!/Private/.test(lspd), lspd);
  const senior = await law(ID.senior);
  assert.ok(/Private reason/.test(senior) && /Private note/.test(senior), senior);
  await settle(w, 'law');
  assert.ok(csv(message(w, 'law')).includes('member') && !/Private/.test(csv(message(w, 'law'))));
  await finish(w);
});

test('samples are marked, go only to Management and are never saved', async () => {
  const w = await withChief();
  const { discord, guild, database } = w;
  const count = () => ['members', "member_history WHERE area <> 'staff'", 'certifications', 'shifts', 'rosters', 'leave'].map((t) => database.all(`SELECT COUNT(*) AS n FROM dev_discord_${t}`)[0].n);
  const before = count();
  assert.match((await cmd(w, ID.admin, 'roster', { roster: 'ems' }, 'sample')).text, /Only Senior Admin and above/);
  const answers = await Promise.all(['ems', 'law'].map((roster, i) => cmd(w, [ID.senior, ID.owner][i], 'roster', { roster }, 'sample')));
  await until(() => discord.messagesIn(guild, 'management-rosters').filter((m) => m.files.length).length === 2, 'two samples', 25_000);
  for (const a of answers) assert.match(a.text, /^Sample made/);
  for (const m of discord.messagesIn(guild, 'management-rosters').filter((x) => x.files.length)) {
    sound(m);
    assert.ok(m.files.every((f) => f.name.includes('SAMPLE')) && /SAMPLE/.test(m.embeds[0].description));
    assert.match(csv(m), /SAMPLE/);
    const book = unzip(file(m, 'xlsx').data);
    assert.match(book['xl/sharedStrings.xml'].toString(), /SAMPLE/);
  }
  assert.deepEqual(count(), before);
  const others = [...guild.messages.values()].filter((m) => m.files.some((f) => /SAMPLE/.test(f.name)) && m.channel_id !== discord.channel(guild, 'management-rosters').id);
  assert.equal(others.length, 0);
  assert.ok(!KEYS.some((k) => JSON.stringify(message(w, k).embeds).includes('SAMPLE')));
  const text = await cmd(w, ID.senior, 'roster', {}, 'settings');
  assert.match(JSON.stringify(text.last.embeds), /Hours count with the shift buttons/);
  assert.equal(text.last.embeds[0].fields.length, 8);
  await finish(w);
});

test('when one file type fails the others are still delivered and the reason is reported', async () => {
  const real = WebAssembly.instantiate;
  WebAssembly.instantiate = async (code, ...rest) => { if (code.byteLength > 1_000_000) throw new Error('no picture engine here'); return real(code, ...rest); };
  try {
    const w = await world();
    w.server.start();
    await finished(w.server);
    await posted(w);
    const m = message(w, 'fire');
    sound(m, ['pdf', 'xlsx', 'csv']);
    assert.equal(m.embeds[0].image, undefined);
    assert.match(m.embeds[0].description, /The picture could not be made this time/);
    await until(() => /no picture engine here/.test(problems(w)), 'the report in bot-errors');
    w.give = (id, name) => w.discord.setRoles(w.guild, id, [w.discord.role(w.guild, name).id]);
    w.give(ID.senior, 'Senior Admin');
    await delay(100);
    assert.match(JSON.stringify((await cmd(w, ID.senior, 'roster', {}, 'settings')).last.embeds), /picture of the Fire roster could not be made: .*no picture engine/);
    assert.match(JSON.stringify((await cmd(w, ID.senior, 'roster', { roster: 'fire', file: 'png' }, 'download')).last.embeds), /Picture file could not be made right now/);
    w.discord.setRoles(w.guild, ID.other, []);
    await delay(100);
    await w.discord.button(w.guild, ID.other, 'dd:verify:accept', 'verify');
    await until(() => w.discord.messagesIn(w.guild, 'general').some((m) => /just joined/.test(m.embeds[0]?.description) && !m.files.length && !m.embeds[0].image), 'a plain welcome message');
    WebAssembly.instantiate = real;
    assert.match((await cmd(w, ID.owner, 'roster', { roster: 'fire' }, 'refresh')).text, /^Roster updated/);
    sound(message(w, 'fire'));
    assert.doesNotMatch(message(w, 'fire').embeds[0].description, /could not be made/);
    await finish(w);
  } finally {
    WebAssembly.instantiate = real;
  }
});

function weekly(w) {
  const { discord, guild, server } = w;
  const now = new Date(Date.now());
  const monday = new Date(now);
  monday.setDate(now.getDate() + ((8 - now.getDay()) % 7 || 7));
  monday.setHours(5, 0, 20, 0);
  server.advance(monday.getTime() - now.getTime());
  const thread = (key) => [...guild.threads.values()].find((t) => t.parent_id === discord.channel(guild, CHANNEL[key]).id);
  const inThread = (key) => [...guild.messages.values()].filter((m) => m.channel_id === thread(key)?.id);
  const summaries = (key) => discord.messagesIn(guild, `${key}-command`).filter((m) => /weekly summary/.test(m.embeds[0]?.title ?? ''));
  return { thread, inThread, summaries };
}

test('the weekly copy and the weekly summary are saved once, dated, in the right place', async () => {
  const w = await withChief();
  await cmd(w, ID.other, 'hire', { user: ID.member });
  const { thread, inThread, summaries } = weekly(w);
  await until(() => KEYS.every((k) => inThread(k).length === 1) && ['lspd', 'bcso', 'sahp', 'ems', 'fire'].every((k) => summaries(k).length === 1), 'weekly copies and summaries', 40_000);
  for (const key of KEYS) sound(inThread(key)[0]);
  assert.match(inThread('lspd')[0].embeds[0].title, /^LSPD roster, \d+ \w{3} \d{4}$/);
  assert.equal(thread('lspd').id, message(w, 'lspd').id, 'the thread hangs on the roster message');
  const summary = JSON.stringify(summaries('lspd')[0].embeds);
  assert.match(summary, /2 of \d+ places filled/);
  assert.match(summary, /Not recorded yet/);
  assert.match(summary, /Hired: 1/);
  await finish(w);
});

test('an interrupted weekly copy is not sent twice, and the next week uses the same thread', async () => {
  const w = await withChief();
  const { guild, database, server } = w;
  const { inThread, summaries } = weekly(w);
  await until(() => KEYS.every((k) => inThread(k).length === 1) && database.all('SELECT * FROM dev_discord_roster_copies WHERE message_id IS NULL').length === 0, 'the first copies', 40_000);
  database.run('update', "UPDATE dev_discord_roster_copies SET message_id = NULL WHERE roster = 'lspd' AND message_id <> '0'", []);
  await server.restart();
  await until(() => (server.text().match(/failed\n====/g) ?? []).length === 2, 'the second start', 30_000);
  await until(() => database.all("SELECT * FROM dev_discord_roster_copies WHERE message_id IS NULL").length === 0, 'the interrupted copy is found again');
  await delay(500);
  assert.equal(inThread('lspd').length, 1, 'a copy whose answer was lost is not sent twice');
  assert.equal(guild.threads.size, KEYS.length);
  server.advance(7 * DAY);
  await until(() => inThread('fire').length === 2 && summaries('fire').length === 2, 'the copy of the next week in the same thread', 40_000);
  assert.equal(guild.threads.size, KEYS.length);
  await finish(w);
});

test('without thread permission everything else works and the reason is shown', async () => {
  const w = await withChief({ before: (x) => { x.discord.guilds.get(x.guild.id).roles.get(x.guild.botRole).permissions = (BigInt(x.guild.roles.get(x.guild.botRole).permissions) & ~PERMS.publicThreads).toString(); x.guild.roles.get(x.guild.id).permissions = (BigInt(x.guild.roles.get(x.guild.id).permissions) & ~PERMS.publicThreads).toString(); for (const c of x.guild.channels.values()) c.permission_overwrites = c.permission_overwrites.map((o) => ({ ...o, allow: (BigInt(o.allow) & ~PERMS.publicThreads).toString() })); } });
  w.server.advance(8 * DAY);
  await until(() => /Create Public Threads and Send Messages in Threads/.test(problems(w)), 'the reason', 40_000);
  assert.equal(w.guild.threads.size, 0);
  await until(() => w.discord.messagesIn(w.guild, 'ems-command').some((m) => /weekly summary/.test(m.embeds[0]?.title ?? '')), 'the summary still arrives', 30_000);
  assert.ok(message(w, 'lspd').edits >= 1, 'the daily refresh still runs');
  await finish(w);
});

test('a roster is not posted in a channel that everyone can read', async () => {
  const w = await withChief();
  const { discord, guild } = w;
  const c = discord.channel(guild, 'lspd-roster');
  const verified = discord.role(guild, 'Verified Member').id;
  const saved = c.permission_overwrites;
  c.permission_overwrites = [...saved, { id: verified, type: 0, allow: PERMS.view.toString(), deny: '0' }];
  discord.dispatch('CHANNEL_UPDATE', c);
  await delay(50);
  assert.match((await cmd(w, ID.other, 'roster', {}, 'refresh')).text, /can be read by the Verified Member role/);
  assert.equal(message(w, 'lspd').edits, 0);
  c.permission_overwrites = saved;
  discord.dispatch('CHANNEL_UPDATE', c);
  w.server.advance(121_000);
  await until(() => message(w, 'lspd').edits === 1, 'the next try', 40_000);
  await finish(w);
});

test('a deleted message is posted again once, also when Discord loses the answer', async () => {
  const w = await withChief();
  const { discord, guild, database } = w;
  guild.messages.delete(message(w, 'lspd').id);
  discord.loseAnswerOnly = true;
  discord.loseAnswerAt = discord.creations + 1;
  assert.match((await cmd(w, ID.other, 'roster', {}, 'refresh')).text, /^Roster updated/);
  assert.equal(discord.messagesIn(guild, 'lspd-roster').length, 1);
  assert.equal(rosterRows(w).find((r) => r.roster === 'lspd').message_id, message(w, 'lspd').id);

  database.run('update', "DELETE FROM dev_discord_rosters WHERE roster = 'ems'", []);
  const { id } = message(w, 'ems');
  await w.server.restart();
  await until(() => rosterRows(w).some((r) => r.roster === 'ems'), 'the forgotten message is found again', 30_000);
  assert.deepEqual(discord.messagesIn(guild, 'ems-roster').map((m) => m.id), [id]);
  await finish(w);
});

test('a database that fails once at the start does not leave the rosters standing still', async () => {
  const w = await ready({ before: ({ database }) => { database.failOn = /^SELECT roster, channel_id/; } });
  await until(() => /Recovering the rosters failed/.test(w.server.text()), 'the failed start', 30_000);
  w.database.failOn = null;
  const shown = () => {
    const m = message(w, 'staff');
    return Boolean(m && file(m, 'csv')?.data?.toString('utf8').includes('helper'));
  };
  await delay(200);
  assert.ok(!shown());
  for (let i = 0; i < 5 && !shown(); i++) {
    w.server.advance(31_000);
    await until(shown, 'this round', 8000).catch(() => undefined);
  }
  assert.ok(shown(), `the change arrives without a restart\n${w.server.text().slice(-1200)}`);
  await finish(w);
});

test('staff changes reach the staff roster and its history, by the bot or by hand', async () => {
  const w = await ready();
  await settle(w, 'staff');
  const text = csv(message(w, 'staff'));
  for (const name of ['senior', 'admin', 'helper', 'the_owner']) assert.ok(text.includes(name), name);
  assert.ok(!text.includes('cop') && !text.includes('other'), 'only staff are on it');
  await cmd(w, ID.owner, 'staff', { user: ID.helper, reason: 'Good work' }, 'promote');
  w.give(ID.mod, 'Admin');
  await delay(200);
  w.server.advance(5000);
  await until(() => w.database.all("SELECT * FROM dev_discord_member_history WHERE area = 'staff' AND discord_id = ? AND after_value = 'Admin'", ID.mod).length, 'the change made by hand', 20_000);
  const byHand = (id) => audit(w, 'Staff rank changed').filter((a) => a.target_id === id).map((a) => `${a.before_value} to ${a.after_value}`);
  const own = () => byHand(ID.helper).filter((x) => x !== 'none to Helper');
  assert.deepEqual(own(), [], 'a change made with the bot is logged once');
  const shown = (await cmd(w, ID.admin, 'roster', { roster: 'staff' }, 'history')).text;
  assert.match(shown, /mod\*\*: Changed in Discord, Moderator to Admin/);
  assert.match(shown, /helper\*\*: Staff rank set, Helper to Moderator, by the\\?_owner/);
  assert.match((await cmd(w, ID.helper, 'roster', { roster: 'staff' }, 'history')).text, /Only Admins/);
  sound((await cmd(w, ID.helper, 'roster', { roster: 'staff', file: 'xlsx' }, 'download')).last, ['xlsx']);
  w.give(ID.helper, 'Admin');
  await until(() => own().length, 'a change by hand right after one with the bot');
  assert.deepEqual(own(), ['Moderator to Admin']);
  await finish(w);
});

test('two hundred members with long, foreign and hostile names stay complete and fast', async () => {
  const odd = ['=HYPERLINK("http://x.example","click")', '+1+1', '@everyone', '-2+3', 'Ærøskøbing Þórður Ólafsson', 'Олександра Шевченко', '\u202eevil', '王小明', '👮 Officer Emoji', 'W'.repeat(100), '<script>&"\'</script>', '\tTab, "comma"; semicolon'];
  const w = await ready({
    before: ({ database, discord, guild }) => {
      const style = database.all("SELECT * FROM dev_discord_roster_styles WHERE roster = 'lspd'")[0];
      const cadet = discord.role(guild, 'LSPD Cadet').id;
      const more = ['LSPD', 'Police'].map((n) => discord.role(guild, n).id);
      for (let i = 0; i < 200; i++) {
        const id = `6000000000000${String(i).padStart(5, '0')}`;
        const name = odd[i] ?? `Member Number ${i}`;
        discord.addMember(guild, id, `user${i}`, [cadet, ...more]);
        guild.members.get(id).nick = name.slice(0, 32).trim();
        const badge = style.badge_from + i;
        database.run('insert', "INSERT INTO dev_discord_members (guild_id, discord_id, name, department, rank_key, badge, callsign, notes, status, joined_at, created_at, updated_at, active_key, badge_key, callsign_key) VALUES (?, ?, ?, 'lspd', 'lspd_cadet', ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)", [guild.id, id, name, badge, `T-${i}`, odd[i] ?? '', Date.now(), Date.now(), Date.now(), `${guild.id}:lspd:${id}`, `${guild.id}:${badge}`, `${guild.id}:T-${i}`]);
      }
    },
  });
  await until(() => message(w, 'lspd').edits >= 1 && message(w, 'law').edits >= 1, 'the big rosters', 30_000).catch((e) => { throw new Error(`${e.message}\n${w.server.text().slice(-1500)}\n${problems(w)}`); });
  await delay(100);
  const m = message(w, 'lspd');
  sound(m);
  assert.match(m.embeds[0].description, /^200 members, 35 places planned/);
  const text = csv(m);
  for (let i = 0; i < 200; i++) assert.ok(text.includes(`T-${i}`), `T-${i}`);
  for (const line of text.split('\r\n')) for (const value of line.split(',')) assert.ok(!/^"?[=+@\t]/.test(value), `a formula in ${value}`);
  const book = unzip(file(m, 'xlsx').data);
  const sheet = book['xl/worksheets/sheet1.xml'].toString();
  assert.ok(!/<f>[^<]*HYPERLINK/.test(sheet) && !Object.keys(book).some((n) => /external|macro|vba/i.test(n)));
  assert.ok(book['xl/sharedStrings.xml'].toString().includes('=HYPERLINK(&quot;http://x.example&quot;'), 'the name is kept as text');
  const strings = [...book['xl/sharedStrings.xml'].toString().matchAll(/<si><t[^>]*>([^<]*)<\/t><\/si>/g)].map((x) => x[1]);
  const height = (callsign) => Number(new RegExp(`<row r="\\d+" ht="(\\d+)"(?:(?!</row>).)*t="s"><v>${strings.indexOf(callsign)}</v>`).exec(sheet)[1]);
  assert.ok(height('T-9') > 60 && height('T-50') === 19, 'a long note gets a higher row');
  assert.ok((file(m, 'pdf').data.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length >= 7, 'the PDF has enough pages');
  assert.ok(!w.discord.pings.length);
  await finish(w);
});

test('a new member gets a welcome picture', async () => {
  const w = await ready();
  const { discord, guild } = w;
  discord.setRoles(guild, ID.other, []);
  await delay(100);
  await discord.button(guild, ID.other, 'dd:verify:accept', 'verify');
  await until(() => discord.messagesIn(guild, 'general').some((m) => m.files.some((f) => f.name === 'welcome.png')), 'the welcome picture', 20_000);
  await finish(w);
});

test('looks, callsigns and badge ranges never collide', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const out = `${tmpdir()}/dev_discord-units-${process.pid}.cjs`;
  buildSync({ stdin: { contents: "export * from './src/rosters/catalog'; export { assign } from './src/rosters/styles'; export * from './src/rosters/schedule'; export { isoWeek } from './src/rosters/model';", resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: out, external: ['zlib-sync', 'bufferutil', 'utf-8-validate', '@discordjs/voice'], logLevel: 'error' });
  const m = createRequire(import.meta.url)(out);
  assert.ok(m.DESIGNS.length >= 8);
  for (let i = 0; i < 300; i++) {
    const found = m.assign(m.ROSTER_KEYS, m.DESIGNS, new Set());
    assert.equal(new Set([...found.values()].map((d) => d.key)).size, m.ROSTER_KEYS.length);
  }
  const seen = new Set();
  for (const f of m.CALLSIGNS) for (let i = 0; i < f.size; i++) { const c = f.make(i); assert.ok(!seen.has(c) && c.length <= 24, `${f.key} ${c}`); seen.add(c); }
  const ranges = [...m.BADGES].sort((a, b) => a.from - b.from);
  for (let i = 1; i < ranges.length; i++) assert.ok(ranges[i].from > ranges[i - 1].to);
  const at = (y, mo, d, h) => new Date(y, mo - 1, d, h).getTime();
  assert.equal(m.lastDaily(at(2026, 12, 25, 4), 5), at(2026, 12, 24, 5));
  assert.equal(m.lastDaily(at(2026, 12, 25, 5), 5), at(2026, 12, 25, 5));
  assert.equal(m.lastWeekly(at(2026, 12, 25, 12), 5, 1), at(2026, 12, 21, 5));
  assert.equal(m.lastWeekly(at(2026, 12, 21, 4), 5, 1), at(2026, 12, 14, 5));
  assert.equal(m.nextWeekly(at(2026, 12, 31, 12), 5, 1), at(2027, 1, 4, 5));
  assert.deepEqual([at(2026, 12, 31, 5), at(2027, 1, 3, 5), at(2027, 1, 4, 5)].map(m.isoWeek), ['2026-W53', '2026-W53', '2027-W01']);
});
