import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { PERMS } from './fake/discord.mjs';
import { LADDERS, LAYOUT, panels, PANELS, ROLES, TOTAL } from './fake/expected.mjs';
import { delay, until } from './fake/server.mjs';
import { finish, finished, ID, online, ready, restartDuringSave, upgraded } from './fake/world.mjs';

const DAY = 86_400_000;
const names = (w, id) => w.guild.members.get(id).roles.map((r) => w.guild.roles.get(r).name);
const has = (w, id, ...wanted) => wanted.every((n) => names(w, id).includes(n));
const cid = (message, action) => message.components.flatMap((r) => r.components).find((c) => c.custom_id?.includes(`:${action}`))?.custom_id;
const row = (w, id, department) => w.database.all("SELECT * FROM dev_discord_members WHERE discord_id = ? AND department = ? AND status = 'active'", id, department)[0];
const history = (w, id) => w.database.all('SELECT action FROM dev_discord_member_history WHERE discord_id = ? ORDER BY id', id).map((r) => r.action);
const cmd = (w, actor, name, options = {}, sub) => w.discord.command(w.guild, actor, name, sub, options);

async function withChief(options) {
  const w = await ready(options);
  await delay(300);
  w.give(ID.other, 'Chief of Police', 'Verified Member');
  await until(() => row(w, ID.other, 'lspd') && has(w, ID.other, 'LSPD', 'LSPD Command', 'Police', 'Police Command'), 'the chief on the roster');
  return w;
}

test('hiring gives roles, a unique callsign and badge, a welcome and a roster entry', async () => {
  const w = await withChief();
  const { discord, guild, database } = w;
  assert.match((await cmd(w, ID.member, 'hire', { user: ID.mod })).text, /Only department Command/);
  assert.match((await cmd(w, ID.admin, 'hire', { user: ID.member, department: 'lspd' })).text, /Only LSPD Command/, 'an Admin does not command a department');
  assert.match((await cmd(w, ID.other, 'hire', { user: ID.member, department: 'ems' })).text, /Only EMS Command/);
  assert.match((await cmd(w, ID.other, 'hire', { user: ID.other })).text, /for yourself/);
  assert.match((await cmd(w, ID.other, 'hire', { user: ID.member, rank: 'Chief' })).text, /no rank with that name|your own rank or a higher/);
  assert.match((await cmd(w, ID.other, 'hire', { user: ID.member, rank: 'lspd_chief' })).text, /your own rank or a higher/);
  assert.equal(row(w, ID.member, 'lspd'), undefined);

  const choices = await discord.suggest(guild, ID.other, 'hire', undefined, { user: ID.member, rank: '' }, 'rank');
  assert.equal(choices.length, 8);
  assert.ok(!choices.some((c) => /^Chief/.test(c)), 'the own rank is not offered');

  w.server.advance(11_000);
  const [one, two] = await Promise.all([1, 2].map(() => cmd(w, ID.other, 'hire', { user: ID.member })));
  assert.equal([one, two].filter((r) => /^Hired/.test(r.text)).length, 1, 'a double command counts once');
  assert.ok(has(w, ID.member, 'LSPD', 'LSPD Cadet', 'Police', 'Verified Member') && !has(w, ID.member, 'LSPD Command') && !has(w, ID.member, 'Police Command'));
  const m = row(w, ID.member, 'lspd');
  const chief = row(w, ID.other, 'lspd');
  assert.ok(m.badge !== chief.badge && m.callsign !== chief.callsign);
  const hello = discord.messagesIn(guild, 'lspd-chat').at(-1);
  assert.ok(JSON.stringify(hello.embeds).includes(m.callsign) && JSON.stringify(hello.embeds).includes(String(m.badge)));
  assert.deepEqual([...new Set(discord.userPings)], [ID.member], 'only the new member is mentioned');
  assert.deepEqual(history(w, ID.member), ['Hired']);

  await cmd(w, ID.senior, 'hire', { user: ID.member, department: 'fire' });
  assert.ok(has(w, ID.member, 'Fire', 'Fire Cadet', 'LSPD Cadet'), 'someone can be in two departments');
  const all = database.all("SELECT * FROM dev_discord_members WHERE status = 'active'");
  assert.equal(new Set(all.map((x) => x.badge_key)).size, all.length);
  assert.equal(new Set(all.map((x) => x.callsign_key)).size, all.length);
  assert.throws(() => database.run('insert', 'INSERT INTO dev_discord_members (guild_id, discord_id, name, department, rank_key, badge, callsign, status, created_at, updated_at, badge_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [m.guild_id, '1', 'x', 'lspd', 'lspd_cadet', m.badge, 'x', 'active', 1, 1, m.badge_key]), 'the database itself refuses a second use of an active badge');
  await until(() => discord.messagesIn(guild, 'roster-log').some((x) => /Hired/.test(JSON.stringify(x.embeds))), 'the roster log');
  await finish(w);
});

test('promote, demote and discharge respect the ladder and free the badge', async () => {
  const w = await withChief();
  const { discord } = w;
  await cmd(w, ID.other, 'hire', { user: ID.member });
  const reason = 'Good work';
  assert.match((await cmd(w, ID.other, 'promote', { user: ID.member, reason })).text, /Cadet to \*\*/);
  assert.ok(has(w, ID.member, 'Police Officer') && !has(w, ID.member, 'LSPD Cadet'));
  assert.ok(row(w, ID.member, 'lspd').promoted_at > 0);
  await until(() => discord.dms.some((d) => d.to === ID.member && /changed from/.test(JSON.stringify(d))), 'the message about the promotion');
  assert.match((await cmd(w, ID.member, 'promote', { user: ID.member, reason })).text, /Only department Command/);
  assert.match((await cmd(w, ID.other, 'promote', { user: ID.other, reason })).text, /for yourself/);
  await cmd(w, ID.other, 'demote', { user: ID.member, reason });
  assert.match((await cmd(w, ID.other, 'demote', { user: ID.member, reason })).text, /lowest rank/);

  w.give(ID.member, 'Assistant Chief', 'Verified Member');
  await until(() => row(w, ID.member, 'lspd')?.rank_key === 'lspd_assistant_chief', 'the change made in Discord');
  w.server.advance(11_000);
  assert.match((await cmd(w, ID.other, 'promote', { user: ID.member, reason })).text, /your own rank or a higher/, 'nobody can make an equal');
  assert.match((await cmd(w, ID.member, 'demote', { user: ID.other, reason })).text, /your own rank or a higher/);
  assert.match((await cmd(w, ID.member, 'discharge', { user: ID.other, reason })).text, /your own rank or a higher/);
  assert.match((await cmd(w, ID.member, 'discharge', { user: ID.helper, reason })).text, /not on the roster/);

  const { badge, callsign } = row(w, ID.member, 'lspd');
  assert.match((await cmd(w, ID.other, 'discharge', { user: ID.member, reason: 'Moved away' })).text, /^Discharged/);
  assert.deepEqual(names(w, ID.member), ['Verified Member']);
  const ended = w.database.all("SELECT * FROM dev_discord_members WHERE discord_id = ? AND status <> 'active'", ID.member)[0];
  assert.deepEqual([ended.badge, ended.callsign, ended.badge_key, ended.callsign_key, ended.active_key], [badge, callsign, null, null, null], 'the record stays, the numbers are free');
  assert.deepEqual(history(w, ID.member), ['Hired', 'Promoted', 'Demoted', 'Changed in Discord', 'Discharged']);
  await finish(w);
});

test('a rank that Discord refuses to set changes nothing anywhere', async () => {
  const w = await withChief();
  const { discord, database } = w;
  discord.refuseRolesOf = ID.member;
  assert.doesNotMatch((await cmd(w, ID.other, 'hire', { user: ID.member })).text, /^Hired/);
  assert.equal(row(w, ID.member, 'lspd'), undefined);
  discord.refuseRolesOf = null;
  await cmd(w, ID.other, 'hire', { user: ID.member });
  const before = row(w, ID.member, 'lspd');
  discord.refuseRolesOf = ID.member;
  for (const name of ['promote', 'discharge']) assert.doesNotMatch((await cmd(w, ID.other, name, { user: ID.member, reason: 'testing' })).text, /^(Promoted|Discharged)/);
  const after = row(w, ID.member, 'lspd');
  assert.deepEqual([after.rank_key, after.badge, after.callsign, after.promoted_at], [before.rank_key, before.badge, before.callsign, before.promoted_at]);
  assert.ok(has(w, ID.member, 'LSPD Cadet'));
  assert.equal(database.all("SELECT * FROM dev_discord_audit_log WHERE action = 'Roster change undone'").length, 3);

  discord.refuseRolesOf = null;
  w.server.advance(11_000);
  database.failOn = /INSERT INTO dev_discord_audit_log/;
  assert.doesNotMatch((await cmd(w, ID.other, 'promote', { user: ID.member, reason: 'testing' })).text, /^Promoted/);
  database.failOn = null;
  assert.ok(has(w, ID.member, 'LSPD Cadet'), 'no log entry, no change');
  await finish(w);
});

test('transfers: divisions at once, other departments only when their Command accepts', async () => {
  const w = await withChief();
  const { discord, guild } = w;
  w.give(ID.cop, 'Sheriff', 'Verified Member');
  await until(() => row(w, ID.cop, 'bcso'), 'the sheriff on the roster');
  await cmd(w, ID.other, 'hire', { user: ID.member });
  await cmd(w, ID.other, 'promote', { user: ID.member, reason: 'Good work' });

  const divisions = await discord.suggest(guild, ID.other, 'transfer', undefined, { user: ID.member, division: '' }, 'division');
  assert.equal(divisions.length, 7);
  assert.match((await cmd(w, ID.other, 'transfer', { user: ID.member, division: 'lspd_k9' })).text, /moved from Patrol to/);
  assert.ok(has(w, ID.member, 'LSPD K9'));
  assert.match((await cmd(w, ID.other, 'transfer', { user: ID.member, division: 'Navy' })).text, /no division with that name/);
  await cmd(w, ID.other, 'transfer', { user: ID.member, division: 'none' });
  assert.ok(!has(w, ID.member, 'LSPD K9'));

  w.server.advance(11_000);
  assert.match((await cmd(w, ID.other, 'transfer', { user: ID.member, department: 'bcso', reason: 'Wants to move' })).text, /Nothing changes until they accept/);
  assert.ok(has(w, ID.member, 'Police Officer'));
  const request = discord.messagesIn(guild, 'bcso-command').at(-1);
  assert.match((await discord.button(guild, ID.other, cid(request, 'accept'), 'bcso-command', request)).text, /Only the Command of this department/);
  const old = row(w, ID.member, 'lspd');
  await Promise.all([1, 2].map(() => discord.button(guild, ID.cop, cid(request, 'accept'), 'bcso-command', request)));
  assert.equal(row(w, ID.member, 'lspd'), undefined);
  const fresh = row(w, ID.member, 'bcso');
  assert.ok(fresh && fresh.callsign !== old.callsign);
  assert.ok(has(w, ID.member, 'BCSO', 'Deputy', 'Police') && !has(w, ID.member, 'LSPD') && !has(w, ID.member, 'Police Officer'));
  assert.equal(w.database.all("SELECT * FROM dev_discord_members WHERE discord_id = ? AND status = 'active'", ID.member).length, 1, 'a double click moves them once');
  await finish(w);
});

test('certifications: only Command and trainers give them, nobody to themselves', async () => {
  const w = await withChief();
  const { discord, guild } = w;
  await cmd(w, ID.other, 'hire', { user: ID.member });
  await cmd(w, ID.other, 'hire', { user: ID.cop });
  const add = (actor, user, certification = 'Radar', sub = 'add') => cmd(w, actor, 'training', { user, certification }, sub);
  assert.match((await add(ID.cop, ID.member)).text, /Only department Command/);
  w.give(ID.cop, 'LSPD Training', 'LSPD Cadet', 'LSPD', 'Police');
  await until(() => row(w, ID.cop, 'lspd').division === 'lspd_training', 'the training division');
  assert.match((await add(ID.cop, ID.member)).text, /Certification added/);
  assert.match((await add(ID.cop, ID.cop)).text, /your own certifications/);
  assert.match((await add(ID.other, ID.member)).text, /already have/);
  assert.match((await add(ID.other, ID.member, 'Telepathy')).text, /no certification with that name/);
  const left = await discord.suggest(guild, ID.other, 'training', 'add', { user: ID.member, certification: '' }, 'certification');
  assert.ok(left.includes('Pursuit') && !left.includes('Radar'));
  w.server.advance(11_000);
  assert.match((await cmd(w, ID.member, 'training', {}, 'list')).text, /Radar/);
  assert.match((await cmd(w, ID.mod, 'training', { user: ID.member }, 'list')).text, /not on a roster you can see/);
  assert.match((await add(ID.other, ID.member, 'Radar', 'remove')).text, /Certification removed/);
  assert.match((await cmd(w, ID.member, 'training', {}, 'list')).text, /None yet/);
  assert.equal(w.database.all('SELECT * FROM dev_discord_certifications').length, 1, 'the record is kept');
  await finish(w);
});

test('changes made by hand in Discord reach the roster, and a deleted role does not end careers', async () => {
  const w = await withChief();
  const { discord, guild, database } = w;
  const chief = row(w, ID.other, 'lspd');
  assert.ok(chief.joined_at > 0);
  w.give(ID.member, 'SAHP Sergeant', 'SAHP K9');
  await until(() => row(w, ID.member, 'sahp')?.division === 'sahp_k9' && has(w, ID.member, 'SAHP', 'Police'), 'a hire by hand');
  w.give(ID.member, ...names(w, ID.member), 'SAHP Captain');
  await until(() => row(w, ID.member, 'sahp').rank_key === 'sahp_captain' && !has(w, ID.member, 'SAHP Sergeant') && has(w, ID.member, 'SAHP Command'), 'a promotion by hand');

  discord.deleteRole(guild, discord.role(guild, 'SAHP Captain').id);
  await delay(400);
  assert.equal(row(w, ID.member, 'sahp').rank_key, 'sahp_captain', 'still on the roster');
  const repair = await cmd(w, ID.owner, 'setup', {}, 'repair');
  await until(() => repair.history.some((h) => /finished|complete|Repair/i.test(h.embeds[0].title)), 'the repair');
  await until(() => has(w, ID.member, 'SAHP Captain'), 'the role comes back to the person');

  const { badge } = row(w, ID.member, 'sahp');
  w.give(ID.member, 'Verified Member', 'SAHP', 'SAHP Command', 'Police', 'Police Command');
  await until(() => !row(w, ID.member, 'sahp') && !has(w, ID.member, 'SAHP') && !has(w, ID.member, 'Police'), 'a discharge by hand');
  w.give(ID.cop, 'SAHP Cadet');
  await until(() => row(w, ID.cop, 'sahp'), 'someone else');
  assert.ok(row(w, ID.cop, 'sahp').badge > 0 && badge > 0);

  discord.removeMember(guild, ID.other);
  await until(() => !row(w, ID.other, 'lspd'), 'the chief who left');
  assert.equal(database.all('SELECT end_reason FROM dev_discord_members WHERE id = ?', chief.id)[0].end_reason, 'Left the Discord server');

  await w.server.stopResource();
  guild.members.get(ID.cop).roles = [discord.role(guild, 'SAHP Lieutenant').id];
  guild.members.get(ID.helper).roles.push(discord.role(guild, 'EMT').id);
  w.server.start();
  await until(() => row(w, ID.cop, 'sahp')?.rank_key === 'sahp_lieutenant' && row(w, ID.helper, 'ems'), 'changes made while the server was off');
  assert.equal(row(w, ID.helper, 'ems').joined_at, null, 'the day they joined is not known, so it is not made up');
  await finish(w);
});

test('a department role never gives staff access', async () => {
  const w = await withChief();
  const { server } = w;
  server.join(1, 'Chief', ID.other);
  server.join(2, 'Admin', ID.admin);
  await until(() => server.groupsOf(2).length, 'the Admin');
  assert.equal(server.call('getStaffRole', 1), null);
  assert.ok(!server.can(1, 'dev_discord.rank.helper') && !server.groupsOf(1).some((g) => /helper|moderator|admin|owner/.test(g)));
  for (const p of ['staff.kick', 'staff.ban', 'dev_discord.rank.helper']) assert.equal(server.call('hasPermission', 1, p), false, p);
  assert.match((await cmd(w, ID.other, 'staff', { user: ID.member, rank: 'helper', reason: 'testing' }, 'add')).text, /do not have permission/);
  assert.match((await cmd(w, ID.other, 'setup', {}, 'status')).text, /do not have permission|Only/);
  await until(() => ['police', 'lspd', 'lspd_chief'].every((r) => server.call('getMemberRoles', 1).includes(r)), 'other resources find police', 5000);
  assert.equal(server.call('getStaffRole', 1), null);
  assert.ok(!server.groupsOf(1).some((g) => /helper|moderator|admin|owner/.test(g)));
  await finish(w);
});

test('leave: asked, decided by someone above, shown with the role and ended on time', async () => {
  const w = await withChief();
  const { discord, guild, server, database } = w;
  await cmd(w, ID.other, 'hire', { user: ID.member });
  const send = (who, area, until, from = '') => discord.modal(guild, who, `dd:leave:submit:${area}`, { from, until, reason: 'Holiday' });
  assert.ok((await cmd(w, ID.member, 'loa', {}, 'request')).modal);
  assert.match((await cmd(w, ID.mod, 'loa', { for: 'lspd' }, 'request')).text, /not on that roster/);
  assert.match((await send(ID.member, 'lspd', 'soon')).text, /number of days/);
  assert.match((await send(ID.member, 'lspd', '99')).text, /60 days at most/);
  assert.match((await send(ID.member, 'lspd', '2020-01-01')).text, /number of days|before the first day/);
  server.advance(11_000);
  const both = await Promise.all([1, 2].map(() => send(ID.member, 'lspd', '3')));
  assert.equal(both.filter((r) => /Request sent/.test(r.text)).length, 1, 'one open request at a time');
  const request = discord.messagesIn(guild, 'lspd-command').at(-1);
  assert.match((await discord.button(guild, ID.member, cid(request, 'approve'))).text, /your own leave/);
  assert.match((await discord.button(guild, ID.cop, cid(request, 'approve'))).text, /Only LSPD Command/);
  await discord.button(guild, ID.other, cid(request, 'approve'));
  assert.ok(has(w, ID.member, 'Leave of Absence'));
  assert.ok(discord.messagesIn(guild, 'lspd-loa-requests').some((m) => /is away from/.test(JSON.stringify(m.embeds))));

  await server.restart();
  await online(w);
  await delay(500);
  assert.ok(has(w, ID.member, 'Leave of Absence'), 'a restart changes nothing');
  server.advance(4 * DAY);
  await delay(500);
  server.advance(61_000);
  await until(() => !has(w, ID.member, 'Leave of Absence'), 'the end of the leave');
  await until(() => database.all('SELECT status FROM dev_discord_leave WHERE id = 1')[0].status === 'ended', 'the saved end');

  await send(ID.helper, 'staff', '5');
  const staff = discord.messagesIn(guild, 'reviews').at(-1);
  assert.match((await discord.button(guild, ID.mod, cid(staff, 'approve'))).text, /Only Admins/);
  assert.match((await discord.modal(guild, ID.other, 'dd:leave:denying:2', { reason: 'because' })).text, /Only Admins/, 'a chief does not decide about staff');
  await discord.button(guild, ID.admin, cid(staff, 'approve'));
  assert.ok(has(w, ID.helper, 'Leave of Absence'));
  assert.match((await cmd(w, ID.helper, 'loa', {}, 'end')).text, /Welcome back/);
  assert.ok(!has(w, ID.helper, 'Leave of Absence'));

  await send(ID.member, 'lspd', '5');
  await discord.modal(guild, ID.other, 'dd:leave:denying:3', { reason: 'Too many away' });
  await until(() => discord.dms.some((d) => d.to === ID.member && /Too many away/.test(JSON.stringify(d))), 'the reason');
  await send(ID.member, 'lspd', '5');
  await cmd(w, ID.other, 'discharge', { user: ID.member, reason: 'Moved away' });
  await until(() => database.all('SELECT status FROM dev_discord_leave WHERE id = 4')[0].status === 'cancelled', 'leave ends with the career');
  await finish(w);
});

test('hours count by the active job where ox_core has the group, and by button where not', async () => {
  const w = await withChief({ before: ({ server }) => { server.groups = ['lspd', 'mechanic']; } });
  const { discord, guild, server, database } = w;
  assert.match(server.text(), /Department hours: LSPD: counted while that job is active.*BCSO.*shift buttons/);
  const open = () => database.all('SELECT * FROM dev_discord_shifts WHERE ended_at IS NULL');
  await cmd(w, ID.senior, 'hire', { user: ID.member, department: 'ems' });
  assert.match((await discord.button(guild, ID.member, 'dd:shift:start:ems')).text, /Join the game server first/);
  assert.match((await discord.button(guild, ID.member, 'dd:shift:start:fire')).text, /not on the Fire roster/);
  assert.match((await discord.button(guild, ID.member, 'dd:shift:hours:ems')).text, /Not recorded yet/);

  server.join(1, 'Chief', ID.other);
  server.join(2, 'Medic', ID.member);
  await until(() => server.call('getAccess', 1)?.linked && server.call('getAccess', 2)?.linked, 'both players');
  server.advance(61_000);
  await delay(150);
  assert.deepEqual(server.wrongCalls, [], 'ox_core is not asked about a player without a character');
  server.load(1);
  server.load(2);
  server.job(1, 'mechanic');
  await delay(100);
  assert.equal(open().length, 0, 'another job does not count');
  server.job(1, 'lspd');
  await until(() => open().length === 1, 'the shift that starts by itself');
  assert.match((await discord.button(guild, ID.other, 'dd:shift:start:lspd')).text, /count by themselves/);
  const twice = await Promise.all([1, 2].map(() => discord.button(guild, ID.member, 'dd:shift:start:ems')));
  assert.equal(twice.filter((r) => /Shift started/.test(r.text)).length, 1);
  for (let i = 0; i < 4; i++) {
    server.advance(61_000);
    const now = Date.now();
    await until(() => open().every((s) => s.last_seen_at >= now - 1000), 'the save of this minute');
  }

  await restartDuringSave(w, 'dev_discord_shifts');
  assert.equal(open().length, 2, `restarting dev_discord keeps both shifts: ${JSON.stringify(database.all('SELECT * FROM dev_discord_shifts'))} ${Date.now()}`);
  server.job(1, null);
  await until(() => open().length === 1, 'the end of the job');
  server.leave(2);
  await until(() => open().length === 0, 'leaving the game ends the shift');
  server.advance(11_000);
  assert.match((await discord.button(guild, ID.member, 'dd:shift:hours:ems')).text, /Last 7 days:\*\* 5m/);
  server.advance(8 * DAY);
  assert.match((await discord.button(guild, ID.member, 'dd:shift:hours:ems')).text, /Last 7 days:\*\* 0m[\s\S]*Total:\*\* 5m/);

  server.join(3, 'Chief', ID.other);
  await until(() => server.call('getAccess', 3)?.linked, 'the chief again');
  server.load(3);
  server.job(3, 'lspd');
  await until(() => open().length === 1, 'a new shift');
  await server.crash({ whole: true });
  server.advance(3 * 3_600_000);
  server.start();
  await until(() => open().length === 0, 'a crash closes the shift');
  const last = database.all('SELECT * FROM dev_discord_shifts ORDER BY id DESC')[0];
  assert.ok(last.ended_at - last.started_at < 120_000, 'the hours after the crash are not counted');
  await finish(w);
});

test('applications: an interview in private, then a decision by Command', async () => {
  const w = await withChief();
  const { discord, guild } = w;
  const start = await discord.button(guild, ID.member, 'dd:app:start:police', 'police-applications');
  const answers = Object.fromEntries(start.modal.components.map((_, i) => [`q${i}`, `answer ${i}`]));
  await discord.modal(guild, ID.member, 'dd:app:submit:police', answers);
  const post = discord.messagesIn(guild, 'lspd-command').at(-1);
  assert.match(JSON.stringify(post.embeds), /answer 0/);
  assert.equal(discord.messagesIn(guild, 'reviews').length, 0, 'a department reads its own applications');
  assert.match((await discord.button(guild, ID.cop, cid(post, 'interview'))).text, /do not have permission/);
  const opened = await Promise.all([1, 2].map(() => discord.button(guild, ID.other, cid(post, 'interview'))));
  assert.equal(opened.filter((r) => /Interview opened/.test(r.text)).length, 1);
  const room = discord.channel(guild, 'interview-0001');
  const sees = (id, bit = PERMS.view) => discord.canIn(guild, room, guild.members.get(id).roles, bit, id);
  assert.ok(sees(ID.member, PERMS.send) && sees(ID.other, PERMS.send) && sees(ID.admin) && !sees(ID.mod) && !sees(ID.cop) && !discord.canIn(guild, { permission_overwrites: room.born }, [], PERMS.view));

  const buttons = discord.messagesIn(guild, 'interview-0001')[0];
  const both = await Promise.all([ID.other, ID.admin].map((id) => discord.button(guild, id, cid(buttons, 'approve'), 'interview-0001')));
  assert.equal(both.filter((r) => /^Accepted/.test(r.text)).length, 1);
  assert.ok(row(w, ID.member, 'lspd') && has(w, ID.member, 'LSPD Cadet'));
  await until(() => !sees(ID.member), 'the interview is closed for the applicant');
  await until(() => discord.dms.some((d) => d.to === ID.member && /callsign/.test(JSON.stringify(d))), 'the good news');
  assert.match(JSON.stringify(post.embeds), /Accepted by/);
  assert.equal(post.components.length, 0);

  w.server.advance(11_000);
  await discord.modal(guild, ID.mod, 'dd:app:submit:gang', { q0: 'a', q1: 'b', q2: 'c', q3: 'd', q4: 'e' });
  const gang = discord.messagesIn(guild, 'reviews').at(-1);
  assert.match((await discord.button(guild, ID.other, cid(gang, 'approve'))).text, /do not have permission/);
  await discord.button(guild, ID.admin, cid(gang, 'approve'));
  assert.ok(has(w, ID.mod, 'Gang Leader', 'Moderator'));
  assert.match((await discord.button(guild, ID.mod, 'dd:app:start:gang')).text, /already have/);
  await finish(w);
});

test('members: verify, choose notification roles, report players and bugs', async () => {
  const w = await ready();
  const { discord, guild } = w;
  discord.addMember(guild, '500000000000000050', 'newcomer');
  await until(() => has(w, '500000000000000050', 'Unverified'), 'the Unverified role');
  const verify = discord.messagesIn(guild, 'verify')[0];
  assert.match((await discord.button(guild, '500000000000000050', 'dd:roles:open')).text, /Verify first/);
  const welcome = await discord.button(guild, '500000000000000050', cid(verify, 'accept'), 'verify');
  assert.match(welcome.text, /What next\?[\s\S]*1\. [\s\S]*4\. /);
  assert.ok(has(w, '500000000000000050', 'Verified Member') && !has(w, '500000000000000050', 'Unverified'));
  await until(() => discord.messagesIn(guild, 'general').length === 1, 'the welcome card');
  await discord.button(guild, '500000000000000050', cid(verify, 'accept'), 'verify');
  await delay(100);
  assert.equal(discord.messagesIn(guild, 'general').length, 1, 'only one welcome');

  const picker = await discord.button(guild, ID.member, cid(discord.messagesIn(guild, 'choose-roles')[0], 'open'), 'choose-roles');
  const menu = picker.last.components[0].components[0];
  assert.ok(menu.options.length >= 5 && menu.options.every((o) => !/admin|police|owner/i.test(o.value)));
  await discord.select(guild, ID.member, menu.custom_id, ['notify_events', 'notify_polls', 'owner', 'lspd_chief']);
  assert.deepEqual(names(w, ID.member).sort(), ['Event Pings', 'Poll Pings', 'Verified Member'], 'only the offered roles can be chosen');
  await discord.select(guild, ID.member, menu.custom_id, ['notify_polls']);
  assert.deepEqual(names(w, ID.member).sort(), ['Poll Pings', 'Verified Member']);

  w.server.advance(11_000);
  for (const [channel, action, title] of [['report-a-player', 'start', 'Report a player'], ['ban-appeals', 'start', 'Appeal a ban'], ['bug-reports', 'bug', 'Report a bug']]) {
    const r = await discord.button(guild, ID.member, cid(discord.messagesIn(guild, channel)[0], action), channel);
    assert.equal(r.modal.title, title);
    await discord.modal(guild, ID.member, r.modal.custom_id, { subject: `About ${action}`, description: 'It happened at the pier @everyone' });
  }
  assert.equal([...guild.channels.values()].filter((c) => /^ticket-/.test(c.name)).length, 2);
  assert.match(JSON.stringify(discord.messagesIn(guild, 'dev-bugs').at(-1).embeds), /at the pier/);
  assert.match((await discord.button(guild, ID.member, 'dd:ticket:start:__proto__')).text, /no longer used/);
  await finish(w);
});

test('news and polls: only the right people, a ping only when asked for', async () => {
  const w = await ready();
  const { discord, guild } = w;
  const post = (who, channel, ping) => cmd(w, who, 'server', { channel, ...(ping === undefined ? {} : { ping }) }, 'post');
  assert.doesNotMatch((await post(ID.member, 'updates')).text ?? '', /Posted/);
  assert.match((await discord.modal(guild, ID.member, 'dd:news:send:announcements.1', { title: 'Hacked', text: 'by a member' })).text, /may not post/);
  assert.match((await discord.modal(guild, ID.admin, 'dd:news:send:admin_log.1', { title: 'Wrong', text: 'channel' })).text, /cannot be posted/);
  const form = await post(ID.admin, 'updates', true);
  assert.equal(form.modal.custom_id, 'dd:news:send:updates.1');
  assert.match((await discord.modal(guild, ID.admin, form.modal.custom_id, { title: 'New cars', text: 'Six new cars @everyone' })).text, /Update Pings was pinged/);
  assert.deepEqual(discord.rolePings, ['Update Pings']);
  await discord.modal(guild, ID.admin, 'dd:news:send:updates.0', { title: 'Quiet', text: 'No ping here' });
  assert.equal(discord.rolePings.length, 1);

  assert.match((await discord.modal(guild, ID.admin, 'dd:news:send:polls.0', { title: 'Next event?', answers: 'Race' })).text, /2 to 10 answers/);
  await discord.modal(guild, ID.admin, 'dd:news:send:polls.0', { title: 'Next event?', answers: 'Race\nFishing\n\nConcert', text: '' });
  const poll = discord.messagesIn(guild, 'polls').at(-1);
  assert.deepEqual(poll.poll.answers.map((a) => a.poll_media.text), ['Race', 'Fishing', 'Concert']);
  await finish(w);
});

test('without the three extra permissions everything still works and the report says what is missing', async () => {
  const { LEAST } = await import('./fake/discord.mjs');
  const w = await ready({ guild: { botPermissions: LEAST } });
  assert.match(w.server.text(), /WARN {2}Extra bot permissions: Not given/);
  assert.match(w.server.text(), /0 failed/);
  const r = await w.discord.modal(w.guild, ID.admin, 'dd:news:send:updates.1', { title: 'New cars', text: 'Six new cars' });
  assert.match(r.text, /was not pinged/);
  assert.deepEqual(w.discord.rolePings, []);
  await finish(w);
});

test('every department is private, and members of one cannot look into another', async () => {
  const w = await ready();
  const { discord, guild } = w;
  const id = (n) => discord.role(guild, n).id;
  const can = (channel, roles, bit = PERMS.view) => discord.canIn(guild, discord.channel(guild, channel), roles.map(id), bit);
  const all = { LSPD: 'lspd', BCSO: 'bcso', SAHP: 'sahp', EMS: 'ems', Fire: 'fire' };
  const everyone = [[], ['Unverified'], ['Verified Member'], ['Civilian', 'Verified Member'], ['Gang Leader', 'Verified Member'], ['Business Owner', 'Verified Member'], ['Developer', 'Verified Member'], ['Leave of Absence', 'Verified Member']];
  for (const [d, key] of Object.entries(all)) {
    const own = LAYOUT[d.toUpperCase()];
    const member = [d, LADDERS[d].at(-1), 'Verified Member', ...(['LSPD', 'BCSO', 'SAHP'].includes(d) ? ['Police'] : [])];
    const command = [...member, `${d} Command`, LADDERS[d][0], ...(['LSPD', 'BCSO', 'SAHP'].includes(d) ? ['Police Command'] : [])];
    for (const channel of own) {
      for (const roles of everyone) assert.ok(!can(channel, roles), `${roles} can see ${channel}`);
      for (const [other, otherKey] of Object.entries(all)) {
        if (other === d) continue;
        const theirs = [other, `${other} Command`, LADDERS[other][0], 'Verified Member', ...(['LSPD', 'BCSO', 'SAHP'].includes(other) ? ['Police', 'Police Command'] : [])];
        assert.ok(!can(channel, theirs), `${otherKey} Command can see ${channel}`);
      }
      assert.equal(can(channel, member), channel !== `${key}-command`, `${channel} for a ${d} member`);
      assert.ok(can(channel, command), `${channel} for ${d} Command`);
      for (const rank of ['Helper', 'Moderator']) assert.ok(!can(channel, [rank]) || channel !== `${key}-command`, `${rank} can see ${channel}`);
    }
    assert.ok(can(`${key}-chat`, member, PERMS.send) && !can(`${key}-roster`, member, PERMS.send) && !can(`${key}-announcements`, member, PERMS.send));
    for (const channel of [...LAYOUT.STAFF, ...LAYOUT.MANAGEMENT, ...LAYOUT.LOGS]) assert.ok(!can(channel, command), `${d} Command can see ${channel}`);
  }
  for (const channel of LAYOUT.MANAGEMENT) for (const rank of ['Helper', 'Moderator', 'Admin']) assert.ok(!can(channel, [rank]), `${rank} can see ${channel}`);
  for (const channel of LAYOUT.LOGS) for (const rank of ['Helper', 'Moderator']) assert.ok(!can(channel, [rank]), `${rank} can see ${channel}`);
  for (const roles of everyone.slice(0, 2)) for (const channel of [...LAYOUT.COMMUNITY, ...LAYOUT['IN CITY'].filter((n) => n !== 'events'), ...LAYOUT.CIVILIAN, ...LAYOUT.DISPATCH]) assert.ok(!can(channel, roles), `${roles} can see ${channel}`);
  for (const channel of LAYOUT.DISPATCH) assert.ok(!can(channel, ['Verified Member', 'Civilian']) && can(channel, ['EMS', 'EMS Cadet']) && can(channel, ['Police', 'BCSO']), channel);
  assert.ok([...guild.roles.values()].every((r) => r.id === guild.id || r.managed || r.permissions === '0'), 'no role of the bot has a permission of its own, least of all Administrator');
  await finish(w);
});

function plan() {
  const out = buildSync({ stdin: { contents: "export { CATEGORY_PLAN } from './src/setup/plan'; export { buildConfig } from './src/config/config';", resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent' }).outputFiles[0].text;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out)(module, module.exports, createRequire(import.meta.url));
  return { layout: module.exports.CATEGORY_PLAN, roles: module.exports.buildConfig({}, {}).config.roles };
}

const WRITERS = [
  ['city-news', ['Event Team', 'Verified Member']],
  ['events', ['Event Team', 'Verified Member']],
  ['businesses', ['Business Owner', 'Verified Member']],
  ['jobs', ['Business Owner', 'Verified Member']],
  ['court-records', ['Police Command', 'Verified Member']],
  ['polls', ['Moderator', 'Verified Member']],
  ...['LSPD', 'BCSO', 'SAHP', 'EMS', 'Fire'].map((d) => [`${d.toLowerCase()}-training`, [`${d} Training`, d, 'Verified Member']]),
];

function checkWriters({ discord, guild }) {
  const can = (channel, roles, bit) => discord.canIn(guild, discord.channel(guild, channel), roles.map((n) => discord.role(guild, n).id), bit);
  for (const [channel, roles] of WRITERS) {
    assert.ok(can(channel, roles, PERMS.send), `${roles[0]} can write in ${channel}`);
    assert.ok(can(channel, roles.slice(1), PERMS.view) && !can(channel, roles.slice(1), PERMS.send), `others can only read ${channel}`);
    if (channel !== 'events' && channel !== 'polls') assert.ok(!can(channel, roles.slice(0, 1), PERMS.view), `${roles[0]} alone does not open ${channel}`);
  }
}

test('people who may write in a channel can really write there, and nobody else', async () => {
  const w = await ready();
  checkWriters(w);
  const { discord, guild } = w;
  const { layout, roles } = plan();
  assert.equal(Object.keys(roles).length, 96);
  for (const c of layout) for (const x of c.channels) {
    const channel = guild.channels.get(String(w.database.all('SELECT discord_id FROM dev_discord_objects WHERE object_key = ?', `channel.${x.key}`)[0]?.discord_id));
    if (!channel || x.voice) continue;
    const readers = x.access.view === 'everyone' ? [] : x.access.view;
    for (const key of Object.keys(roles)) {
      const id = (k) => discord.role(guild, roles[k].name).id;
      const alone = discord.canIn(guild, channel, [id(key)], PERMS.view);
      assert.equal(alone, x.access.view === 'everyone' || readers.includes(key), `${key} sees ${x.key}`);
      for (const other of readers.filter((r) => !x.access.write.includes(r)).slice(0, 1)) assert.equal(discord.canIn(guild, channel, [id(key), id(other)], PERMS.send), x.access.write.includes(key), `${key} writes in ${x.key}`);
      if (alone) assert.equal(discord.canIn(guild, channel, [id(key)], PERMS.send), x.access.write.includes(key), `${key} alone writes in ${x.key}`);
    }
  }
  await finish(w);
});

test('a server that runs version 1.2 is upgraded without a duplicate or a lost ticket', async () => {
  let before;
  const w = await upgraded(({ guild, database }) => {
    before = { channels: new Map([...guild.channels.values()].map((c) => [c.id, { name: c.name, parent: c.parent_id, topic: c.topic }])), roles: new Map([...guild.roles.values()].map((r) => [r.id, r.name])), objects: database.all('SELECT * FROM dev_discord_objects') };
  }, '1.2');
  const { discord, guild, database, server } = w;
  assert.match(server.text(), /0 failed/);
  for (const [id, c] of before.channels) assert.deepEqual({ name: guild.channels.get(id)?.name, parent: guild.channels.get(id)?.parent_id, topic: guild.channels.get(id)?.topic }, c, `${c.name} was changed`);
  for (const [id, name] of before.roles) assert.equal(guild.roles.get(id)?.name, name);
  for (const o of before.objects) assert.equal(database.all('SELECT discord_id FROM dev_discord_objects WHERE object_key = ? OR rowid = ?', o.object_key ?? '', o.rowid ?? -1)[0]?.discord_id, o.discord_id, `${o.object_key} points to something else`);
  const roles = [...guild.roles.values()].map((r) => r.name);
  for (const r of ROLES) assert.equal(roles.filter((n) => n === r).length, 1, r);
  const plain = [...guild.channels.values()].map((c) => discord.constructor.plain(c.name));
  assert.deepEqual(plain.filter((n, i) => plain.indexOf(n) !== i), [], 'no channel twice');
  const size = guild.channels.size;
  assert.ok(size > TOTAL, `${size}`);
  checkWriters(w);

  assert.match((await discord.button(guild, ID.helper, 'dd:ticket:claim:1', 'ticket-0001')).text, /This ticket is yours/);
  assert.match((await discord.button(guild, ID.senior, 'dd:app:approve:1')).text, /^Accepted/);
  assert.ok(row(w, ID.member, 'lspd'), 'an application from version 1.2 leads to the roster');

  const r = await cmd(w, ID.owner, 'setup', {}, 'restyle');
  await until(() => r.history.some((h) => h.embeds[0].title === 'Restyle finished'), 'restyle', 30_000);
  assert.equal(guild.channels.size, size);
  assert.ok(discord.channel(guild, 'WELCOME') && discord.channel(guild, 'LAW ENFORCEMENT') && discord.channel(guild, 'open-ticket') && discord.channel(guild, 'reviews'));
  const twice = Object.entries(panels(discord, guild)).filter(([name, n]) => n !== PANELS[name] && name !== 'start-here' && name !== 'reviews');
  assert.deepEqual(twice, []);
  server.output.length = 0;
  await server.restart();
  await finished(server);
  assert.match(server.text(), /PASS {2}Setup: 0 created/);
  assert.equal(guild.channels.size, size);
  await finish(w);
});

test('setup says so when Discord has no room for the roles, and creates nothing', async () => {
  const { world } = await import('./fake/world.mjs');
  const w = await world();
  for (let i = 0; i < 200; i++) w.discord.insertRole(w.guild, { id: String(600000000000000000n + BigInt(i)), name: `Old ${i}`, permissions: '0', color: 0, colors: { primary_color: 0 }, hoist: false, managed: false, mentionable: false, flags: 0 });
  const size = w.guild.roles.size;
  w.server.start();
  await finished(w.server);
  assert.match(w.server.text(), /FAIL {2}Setup: This Discord has \d+ roles and setup needs 96 more, but Discord allows 250/);
  assert.equal(w.guild.roles.size, size);
  assert.equal(w.guild.channels.size, 0);
  await finish(w);
});
