import assert from 'node:assert/strict';
import { test } from 'node:test';
import { delay, until } from './fake/server.mjs';
import { finish, finished, ID, online, ready, restartDuringSave } from './fake/world.mjs';

const MIN = 60_000;
const shifts = (w) => w.database.all('SELECT * FROM dev_discord_duty_sessions ORDER BY id');
const open = (w) => shifts(w).filter((s) => s.ended_at === null);
const hasRole = (w, id) => w.guild.members.get(id).roles.includes(w.discord.role(w.guild, 'Staff On Duty').id);
const changes = (w, src) => w.server.localEvents.filter((e) => e.name === 'dev_discord:dutyChanged' && e.args[0] === src).map((e) => e.args[1]);
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 5000, `${what}: ${actual} instead of ${expected}`);

async function pass(w, minutes) {
  for (let left = minutes; left > 0; left -= 5) {
    w.server.advance(Math.min(5, left) * MIN - 6000);
    await delay(400);
    w.server.advance(6000);
    await delay(60);
  }
}

async function saved(w) {
  const before = open(w)[0].last_seen_at;
  w.server.advance(61_000);
  await until(() => open(w)[0].last_seen_at > before, 'the save of every minute');
  return open(w)[0].last_seen_at;
}

async function working(w, src = 1, id = ID.helper) {
  w.server.join(src, 'Hel', id);
  w.server.load(src);
  await until(() => w.server.call('getAccess', src)?.duty.on, 'the automatic start');
}

test('staff are clocked on once, when the character is loaded and Discord confirmed the role', async () => {
  const w = await ready();
  const { discord, guild, server, give } = w;
  server.join(1, 'Hel', ID.helper);
  server.join(2, 'Member', ID.member);
  server.join(3, 'Cop', ID.cop);
  server.join(4, 'Unlinked', null);
  await until(() => server.groupsOf(1).length, 'access');
  server.advance(6000);
  await delay(100);
  assert.equal(shifts(w).length, 0, 'not while the character is still being chosen');

  server.fire('ox:playerLoaded', [1, 1, 7], 1);
  await delay(50);
  assert.equal(shifts(w).length, 0);
  assert.match(server.text(), /ox:playerLoaded was not safe for net/);

  for (const id of [1, 2, 3, 4]) server.load(id);
  server.load(1);
  await until(() => open(w).length, 'the shift');
  for (let i = 0; i < 3; i++) { server.advance(6000); await delay(40); }
  assert.deepEqual(shifts(w).map((s) => [s.discord_id, s.started_by]), [[ID.helper, 'automatic']], 'one shift, and nobody else');
  await until(() => hasRole(w, ID.helper), 'the Staff On Duty role');
  assert.equal(changes(w, 1).length, 1);
  assert.equal(changes(w, 1)[0].reason, 'Automatic');
  assert.match(server.sent(1, 'dev_discord:notify').at(-1).args[0].title, /on duty/, 'told by the bot while dev_admin is not there');
  assert.match((await discord.command(guild, ID.helper, 'duty', 'on')).text, /already on duty/);

  give(ID.member, 'Verified Member', 'Moderator');
  await until(() => open(w).length === 2, 'the promotion');
  give(ID.member, 'Verified Member');
  await until(() => open(w).length === 1, 'the demotion');
  assert.equal(shifts(w)[1].end_reason, 'Staff access ended');
  await until(() => !hasRole(w, ID.member), 'the role removal');

  server.leave(1);
  await until(() => open(w).length === 0, 'the end');
  assert.equal(shifts(w)[0].end_reason, 'Left the game server');
  await working(w, 5);
  assert.equal(shifts(w).length, 3);

  server.fire('txAdmin:events:serverShuttingDown', [{ delay: 5000, author: 'txAdmin', message: 'bye' }]);
  await until(() => open(w).length === 0, 'the closing');
  server.advance(6000);
  await delay(80);
  assert.equal(shifts(w).length, 3);
  assert.equal(shifts(w)[2].end_reason, 'Server stopped');
  await finish(w);
});

test('a slow Discord only delays the clock-on', async () => {
  const w = await ready();
  const { discord, server } = w;
  discord.goDown();
  await until(() => /connection to Discord dropped|could not be reached/.test(server.text()), 'the outage');
  server.advance(11 * MIN);
  server.join(1, 'Hel', ID.helper);
  server.load(1);
  for (let i = 0; i < 4; i++) { server.advance(6000); await delay(40); }
  assert.equal(shifts(w).length, 0);
  const access = server.call('getAccess', 1);
  assert.equal(access.rank, null);
  assert.equal(access.certainty, 'unsure');
  discord.comeBack();
  server.advance(400_000);
  await until(() => open(w).length === 1, 'the shift after the outage');
  await finish(w);
});

test('a manual clock-off stays off until they clock on again or rejoin', async () => {
  const w = await ready();
  const { discord, guild, server, database } = w;
  await working(w);
  assert.match((await discord.command(guild, ID.helper, 'duty', 'off')).text, /You stay off duty until you use \/duty on or rejoin/);
  const stillOff = async (what) => {
    for (let i = 0; i < 3; i++) { server.advance(6000); server.load(1); await delay(40); }
    assert.equal(open(w).length, 0, what);
    assert.deepEqual([server.call('getAccess', 1).duty.on, server.call('getAccess', 1).duty.paused], [false, true], what);
  };
  await stillOff('after a while');
  assert.match((await discord.command(guild, ID.helper, 'duty', 'off')).text, /not on duty/);
  await server.restart();
  await until(() => server.call('getAccess', 1)?.ready && server.groupsOf(1).length, 'the restart');
  await stillOff('after restarting the bot');

  assert.deepEqual(await server.ask('clockOn', 1), { ok: true, data: null });
  assert.equal(open(w)[0].started_by, 'manual');
  assert.equal((await server.ask('clockOn', 1)).message, 'You are already on duty.');
  assert.equal((await server.ask('clockOff', 1)).ok, true);
  await stillOff('after clocking off in the game');
  server.leave(1);
  await until(() => database.all('SELECT * FROM dev_discord_duty_pauses').length === 0, 'the forgotten clock-off');
  await working(w, 1);
  assert.equal(open(w).length, 1);
  await finish(w);
});

test('restarts and crashes leave no double or endless shift', async () => {
  const w = await ready();
  const { server } = w;
  await working(w);
  const first = open(w)[0];
  for (let i = 0; i < 2; i++) {
    server.advance(61_000);
    await delay(60);
    await server.restart();
    await until(() => server.call('getAccess', 1)?.duty.on, 'duty after the restart');
    server.load(1);
    server.advance(6000);
    await delay(60);
  }
  assert.deepEqual(shifts(w).map((s) => [s.id, s.ended_at, s.started_at]), [[first.id, null, first.started_at]], 'the same shift goes on');

  const seen = await saved(w);
  await server.stopResource();
  server.advance(20 * MIN);
  server.start();
  await until(() => shifts(w).length === 2 && open(w).length === 1, 'a new shift');
  assert.deepEqual([shifts(w)[0].ended_at - seen, shifts(w)[0].end_reason], [0, 'Server restarted'], 'closed at the last minute that was saved');

  const last = await saved(w);
  server.advance(20_000);
  await server.crash({ whole: true });
  server.advance(10_000);
  server.output.length = 0;
  server.start();
  await working(w, 1);
  assert.equal(shifts(w).length, 3);
  assert.deepEqual([shifts(w)[1].ended_at, shifts(w)[1].end_reason], [last, 'Server restarted'], 'closed at the last confirmed time');
  assert.ok(shifts(w)[2].started_at > last);
  await finished(server);
  await finish(w);
});

test('a restart in the middle of the save of every minute ends no shift', async () => {
  const w = await ready();
  await working(w, 1, ID.helper);
  await working(w, 2, ID.mod);
  const before = open(w).map((s) => s.id);
  await restartDuringSave(w, 'dev_discord_duty_sessions');
  assert.deepEqual(shifts(w).map((s) => [s.id, s.end_reason]), before.map((id) => [id, null]));
  assert.equal(before.length, 2);
  await finish(w);
});

test('idle time is counted apart from active time', async () => {
  const w = await ready();
  const { discord, guild, server } = w;
  await working(w);
  const duty = () => server.call('getAccess', 1).duty;
  await pass(w, 20);
  assert.equal(server.call('setIdle', 1, true, 15 * MIN), true);
  assert.equal(server.call('setIdle', 1, true, 15 * MIN), false, 'reported twice, counted once');
  near(duty().idleMs, 15 * MIN, 'the minutes before the report count too');
  await pass(w, 10);
  assert.equal(server.call('setIdle', 1, false, 0), true);
  assert.equal(server.call('setIdle', 1, true, 60 * MIN), true);
  near(duty().idleMs, 25 * MIN, 'time that was already counted is not counted again');
  await pass(w, 5);
  await server.restart();
  await until(() => server.call('getAccess', 1)?.duty.on, 'duty after the restart');
  assert.ok(duty().idleMs <= 31 * MIN && !duty().idle);

  server.call('setIdle', 1, true, 0);
  server.fire('onResourceStop', ['dev_admin']);
  assert.equal(duty().idle, false);

  const idle = duty().idleMs;
  const off = await server.ask('clockOff', 1);
  near(off.data, 35 * MIN, 'the length of the shift');
  const row = shifts(w)[0];
  near(row.idle_ms, idle, 'the saved idle time');
  const hours = (await server.ask('getDutyHours', 1)).data;
  assert.deepEqual([hours.week.total, hours.week.idle], [row.ended_at - row.started_at, row.idle_ms]);
  await online(w);
  assert.match((await discord.command(guild, ID.helper, 'duty', 'hours')).text, /7 days:\*\* 35m \(\d+m idle\)/);
  for (const bad of [0, 99, null, '1; x', {}]) assert.equal(server.call('setIdle', bad, true, 5), false);
  await finish(w);
});

test('a database that fails for a moment loses no shift', async () => {
  const w = await ready();
  const { server, database } = w;
  database.failOn = /INSERT INTO dev_discord_duty_sessions/;
  server.join(1, 'Hel', ID.helper);
  server.load(1);
  await until(() => /could not be clocked on yet/.test(server.text()), 'the warning');
  assert.equal(server.call('getAccess', 1).duty.on, false, 'nobody is shown on duty without a saved shift');
  database.failOn = null;
  server.advance(6000);
  await until(() => open(w).length === 1, 'the second try');

  database.failOn = /UPDATE dev_discord_duty_sessions SET ended_at/;
  const left = Date.now();
  server.leave(1);
  await until(() => /end of a shift could not be saved/.test(server.text()), 'the warning');
  assert.equal(open(w).length, 1);
  database.failOn = null;
  server.advance(5 * MIN);
  await until(() => open(w).length === 0, 'the saved end');
  near(shifts(w)[0].ended_at, left, 'the real end, not the time it was saved');
  await finish(w);
});

test('other resources get correct answers, and only for people who may ask', async () => {
  const w = await ready();
  const { discord, guild, server } = w;
  await working(w);
  server.join(2, 'Member', ID.member);
  server.join(3, 'Emergency', null);
  await until(() => server.call('getAccess', 2)?.certainty === 'confirmed' && server.call('getAccess', 3)?.certainty === 'unlinked', 'both checks');
  await until(() => server.call('getStatus').discord === 'online', 'the connection');
  assert.deepEqual(server.call('getStatus'), { version: '1.0.0', ready: true, discord: 'online', automaticDuty: true });
  const a = server.call('getAccess', 1);
  assert.deepEqual([a.ready, a.certainty, a.rank, a.rankName, a.level, a.emergency, a.linked, a.duty.on, a.duty.automatic], [true, 'confirmed', 'helper', 'Helper', 1, false, true, true, true]);
  assert.ok(!JSON.stringify(a).includes(ID.helper), 'no identifier inside');
  assert.deepEqual([server.call('getAccess', 2).rank, server.call('getAccess', 2).level], [null, 0]);
  for (const bad of [0, 99, -1, null, undefined, '1; x', {}, 1.5]) assert.equal(server.call('getAccess', bad), null);
  server.exec('add_principal player.3 group.dd_owner');
  const e = server.call('getAccess', 3);
  assert.deepEqual([e.rank, e.level, e.emergency, e.duty.on], ['owner', 5, true, false]);

  for (const name of ['clockOn', 'clockOff', 'getDutyHours']) for (const who of [2, 3, 99, null]) assert.match((await server.ask(name, who)).message, /Only staff with a linked Discord/, name);
  assert.throws(() => server.call('clockOn', 1), /needs a function/);
  const activity = (await server.ask('getStaffActivity', 7)).data;
  assert.deepEqual(activity.map((x) => [x.rank, x.shifts, x.onDuty]), [['helper', 1, true]]);
  assert.ok(!JSON.stringify(activity).includes(ID.helper));

  server.fire('dev_discord:report:create', [{ category: 'Bug', description: 'The door is stuck again' }], 2);
  await until(() => discord.messagesIn(guild, 'reports').length, 'the report');
  await until(() => server.localEvents.some((x) => x.name === 'dev_discord:reportsChanged'), 'the event');
  const list = (await server.ask('getReports', 1, { status: 'open' })).data;
  assert.deepEqual([list.length, list[0].player, list[0].status], [1, 2, 'open']);
  assert.ok(!/license:|discord:/.test(JSON.stringify(list)));
  assert.match((await server.ask('getReports', 2, {})).message, /do not have permission/);
  assert.match((await server.ask('handleReport', 2, 1, 'resolve', 'hacked it')).message, /do not have permission/);
  assert.match((await server.ask('handleReport', 1, 1, 'explode')).message, /does not exist/);
  assert.equal((await server.ask('handleReport', 1, '1 OR 1=1', 'claim')).ok, false);
  assert.equal((await server.ask('handleReport', 1, 1, 'claim')).ok, true);
  assert.equal((await server.ask('handleReport', 1, 1, 'resolve', 'Fixed the door')).ok, true);
  assert.equal((await server.ask('getReports', 1, { status: 'open' })).data.length, 0);
  const [closed, ...others] = (await server.ask('getReports', 1, { status: 'resolved' })).data;
  assert.equal(others.length, 0);
  assert.ok(list[0].closedAt === null && closed.closedAt >= closed.createdAt && closed.closedAt <= Date.now());

  const entry = { channel: 'punishment_log', action: 'Player kicked', actor: 1, target: 2, reason: 'ping @everyone [x](http://evil)', alertOwners: true };
  assert.equal(server.call('log', entry), true);
  assert.equal(server.call('log', entry), true);
  for (const bad of [null, 'text', {}, { action: 'x', channel: 'join_log' }, { action: { toString: 1 } }]) assert.equal(server.call('log', bad), false);
  await until(() => discord.messagesIn(guild, 'punishment-log').length, 'the log entry');
  const text = JSON.stringify(discord.messagesIn(guild, 'punishment-log').map((m) => m.embeds));
  assert.ok(/Player kicked/.test(text) && /Hel \(ID 1/.test(text) && /dev_admin|dev\\\\_admin/.test(text), text);
  await until(() => discord.dms.some((d) => d.to === ID.owner && /Player kicked/.test(d.content)), 'the owner alert');
  await delay(60);
  assert.equal(discord.dms.filter((d) => /Player kicked/.test(d.content)).length, 1, 'not one message per event');
  await finish(w);
});

test('registered permissions fill gaps and never beat the permission file', async () => {
  const w = await ready();
  const { server, give } = w;
  const list = [['dev_admin.players.bring', 'helper'], ['dev_admin.players.kick', 'moderator'], ['dev_admin.world.time', 'admin']].map(([name, rank]) => ({ name, rank }));
  server.join(1, 'Hel', ID.helper);
  server.join(2, 'Mo', ID.mod);
  server.join(3, 'Adam', ID.admin);
  server.join(4, 'Cop', ID.cop);
  await until(() => [1, 2, 3, 4].every((id) => server.groupsOf(id).length), 'access');
  const can = (id, name) => server.call('hasPermission', id, `dev_admin.${name}`);
  assert.equal(can(3, 'players.bring'), false, 'nothing before it is registered');

  const r = server.call('registerPermissions', list);
  assert.deepEqual(r, { accepted: 3, refused: [], yours: [], ranks: { 'dev_admin.players.bring': 'helper', 'dev_admin.players.kick': 'moderator', 'dev_admin.world.time': 'admin' } });
  assert.deepEqual([1, 2, 3, 4].map((id) => ['players.bring', 'players.kick', 'world.time'].map((n) => can(id, n))), [[true, false, false], [true, true, false], [true, true, true], [false, false, false]]);
  assert.equal(can(3, 'world.unknown'), false);

  const refused = server.callAs('evil', 'registerPermissions', [{ name: 'dev_admin.players.bring', rank: 'helper' }, { name: 'vMenu.Enhanced.Everything', rank: 'helper' }, { name: 'evil.x', rank: 'police' }, { name: 'evil.x; quit', rank: 'helper' }, null, 5]);
  assert.deepEqual([refused.accepted, refused.refused.length], [0, 6]);
  for (const bad of [null, 'x', 5, {}]) assert.equal(server.callAs(null, 'registerPermissions', bad).accepted, 0);

  give(ID.mod);
  await until(() => !can(2, 'players.kick'), 'the removal');
  server.fire('onResourceStop', ['dev_admin']);
  assert.equal(can(3, 'world.time'), false, 'forgotten when the resource stops');

  const { readFileSync } = await import('node:fs');
  const mine = ['add_ace group.dd_admin dev_admin.players.kick allow', '# add_ace group.dd_helper dev_admin.players.bring allow', 'add_ace group.dd_admin dev_admin.world deny'];
  server.files['config/permissions.cfg'] = `${readFileSync(new URL('../../config/permissions.cfg', import.meta.url), 'utf8')}\n${mine.join('\n')}`;
  server.exec(mine[0]);
  server.exec(mine[2]);
  give(ID.mod, 'Moderator');
  server.output.length = 0;
  await server.restart();
  await finished(server);
  const again = server.call('registerPermissions', list);
  assert.deepEqual(again.yours.sort(), ['dev_admin.players.bring', 'dev_admin.players.kick', 'dev_admin.world.time']);
  assert.deepEqual([again.ranks['dev_admin.players.kick'], again.ranks['dev_admin.players.bring']], ['admin', 'owner']);
  assert.deepEqual([can(2, 'players.kick'), can(3, 'players.kick'), can(1, 'players.bring'), can(3, 'world.time')], [false, true, false, false]);
  await finish(w);
});
