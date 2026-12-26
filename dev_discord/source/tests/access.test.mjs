import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERMS } from './fake/discord.mjs';
import { TOTAL } from './fake/expected.mjs';
import { delay, until } from './fake/server.mjs';
import { finish, finished, ID, ready, world } from './fake/world.mjs';

const kick = 'vMenu.Enhanced.Menus.OnlinePlayers.Kick';

test('Discord roles become in-game access, and only for staff', async () => {
  const w = await ready();
  const { discord, guild, server, give } = w;
  server.join(1, 'Adam', ID.admin);
  server.join(2, 'Cop', ID.cop);
  server.join(3, 'Nobody', null);
  server.join(4, 'Member', ID.member);
  await until(() => server.groupsOf(1).length && server.groupsOf(2).length, 'access');
  assert.deepEqual(server.groupsOf(1), ['group.dd_admin']);
  assert.ok(server.can(1, kick) && server.can(1, 'vMenu.Enhanced.NoClip') && !server.can(1, 'command'));
  assert.deepEqual(server.groupsOf(2).sort(), ['group.dd_developer', 'group.dd_ems', 'group.dd_police']);
  for (const ace of [kick, 'dev_admin', 'dev_discord.rank.helper', 'dev_discord.reports.handle', 'vMenu.Enhanced.NoClip', 'vMenu.Enhanced.Staff', 'command']) assert.ok(!server.can(2, ace), `Developer, Police and EMS must not get ${ace}`);
  assert.ok(!server.can(3, kick) && !server.can(4, kick));

  server.fire('dev_discord:ready', [], 3);
  server.fire('dev_discord:ready', [], 3);
  await until(() => server.sent(3, 'dev_discord:notify').length, 'linking steps');
  await delay(50);
  assert.equal(server.sent(3, 'dev_discord:notify').length, 1);
  assert.match(server.sent(3, 'dev_discord:notify')[0].args[0].message, /linked Discord/);

  let started = performance.now();
  give(ID.member, 'Verified Member', 'Moderator');
  await until(() => server.can(4, 'dev_discord.rank.moderator'), 'the new rank');
  assert.ok(performance.now() - started < 10_000);
  const event = server.localEvents.filter((e) => e.name === 'dev_discord:permissionsChanged').at(-1);
  assert.deepEqual(event.args, [4, { previousRank: null, rank: 'moderator', roles: ['moderator', 'verified'] }]);
  assert.ok(server.vmenuRefreshes.some((ids) => ids.includes(4)));

  give(ID.member, 'Verified Member');
  await until(() => !server.can(4, 'dev_discord.rank.helper'), 'the removal');
  await until(() => server.sent(4, 'dev_discord:notify').some((e) => /removed/.test(e.args[0].message)), 'the message');

  discord.removeMember(guild, ID.admin);
  await until(() => !server.can(1, kick), 'removal after leaving');
  assert.deepEqual(server.groupsOf(1), []);

  const call = (name, ...args) => server.onMain(() => server.exported.get(name)(...args));
  server.join(5, 'Helper', ID.helper);
  await until(() => call('getStaffRole', 5) === 'helper', 'the export');
  assert.equal(call('hasPermission', 5, 'dev_discord.reports.handle'), true);
  assert.equal(call('hasPermission', 5, kick), false);
  assert.deepEqual(call('getMemberRoles', 5), ['helper']);
  assert.equal(call('isOnDuty', 5), false);
  assert.equal(call('refreshPlayer', 5), true);
  for (const bad of [0, -1, 999, '5; quit', null, undefined, {}, [5], 1.5, NaN]) {
    assert.equal(call('hasPermission', bad, kick), false);
    assert.equal(call('getStaffRole', bad), null);
    assert.deepEqual(call('getMemberRoles', bad), []);
    assert.equal(call('refreshPlayer', bad), false);
  }
  assert.equal(call('hasPermission', 5, 'x allow; add_principal'), false);
  await finish(w);
});

test('groups are cleaned on disconnect and stop, and rebuilt on restart', async () => {
  const w = await ready();
  const { server } = w;
  server.join(1, 'Adam', ID.admin);
  server.join(2, 'Mo', ID.mod);
  await until(() => server.can(1, kick) && server.can(2, 'dev_discord.rank.moderator'), 'access');
  server.leave(1);
  assert.deepEqual(server.groupsOf(1), []);
  server.join(1, 'Stranger', ID.other);
  await delay(100);
  assert.ok(!server.can(1, kick));
  server.exec('add_principal player.1 group.dd_owner');
  await server.exported.get('refreshPlayer') && server.onMain(() => server.exported.get('refreshPlayer')(1));
  await delay(100);
  assert.ok(server.can(1, 'dev_admin.anything'), 'a refresh keeps emergency access');
  server.leave(1);
  assert.deepEqual(server.groupsOf(1), []);

  await server.stopResource();
  assert.deepEqual(server.groupsOf(2), [], 'removed inside onResourceStop');
  server.output.length = 0;
  server.start();
  await until(() => server.can(2, 'dev_discord.rank.moderator'), 'access after a restart');
  await finished(server);

  w.discord.goDown();
  await server.crash();
  w.give(ID.mod);
  w.discord.comeBack();
  server.output.length = 0;
  server.start();
  await finished(server);
  assert.deepEqual(server.groupsOf(2), []);
  await finish(w);
});

test('outage: staff keep access at most 10 minutes, everyone can still join, access returns by itself', async () => {
  const w = await ready();
  const { discord, guild, server } = w;
  server.join(1, 'Adam', ID.admin);
  await until(() => server.can(1, kick), 'access');
  await delay(100);
  discord.goDown();
  await until(() => server.text().includes('connection to Discord dropped') || server.text().includes('could not be reached'), 'the outage');
  server.join(2, 'Player', ID.member);
  server.join(3, 'Mo', ID.mod);
  await delay(150);
  assert.ok(server.players.has('2'));
  server.advance(8 * 60_000);
  await delay(150);
  assert.ok(server.can(1, kick), 'still allowed after 8 minutes');
  server.advance(2.2 * 60_000);
  await until(() => !server.can(1, kick), 'the limit');
  assert.deepEqual(server.groupsOf(1), []);

  await server.restart();
  await delay(300);
  assert.ok(!server.can(1, kick));
  guild.members.delete(ID.mod);
  discord.comeBack();
  server.advance(400_000);
  await until(() => server.can(1, kick), 'access after the outage');
  await delay(200);
  assert.deepEqual(server.groupsOf(3), []);
  await finish(w);
});

test('leaving the Discord during a short connection loss is noticed', async () => {
  const w = await ready();
  const { discord, guild, server } = w;
  server.join(1, 'Adam', ID.admin);
  server.join(3, 'Mo', ID.mod);
  await until(() => server.can(1, kick) && server.groupsOf(3).length, 'access');
  const before = discord.identifies;
  guild.members.delete(ID.mod);
  for (const ws of discord.wss.clients) ws.terminate();
  await until(() => discord.identifies > before, 'a new session', 25_000);
  await until(() => !server.groupsOf(3).length, 'the removal');
  assert.ok(server.can(1, kick), 'others keep access');
  await finish(w);
});

test('setup problems are explained: token, intent, server ID, role position and permissions', async () => {
  let w = await world({ server: { convars: { dev_discord_token: 'MTAwMDAwMDAwMDAwMDAwMDAwMA.GfakeX.wrongwrongwrongwrongwrongwrong' } } });
  w.server.start();
  await until(() => /FAIL {2}Bot token/.test(w.server.text()), 'the token message');
  const tries = w.discord.requests.length;
  w.server.advance(3_600_000);
  await delay(300);
  assert.equal(tries, 1);
  assert.equal(w.discord.requests.length, 1, 'no retry');
  assert.equal(w.discord.identifies, 0);
  assert.ok(!w.server.text().includes('wrongwrong'));
  await finish(w);

  for (const [token, says] of [['PASTE_TOKEN_HERE', /No bot token is set/], ['', /No bot token is set/], ['abcdef', /is not a bot token/]]) {
    w = await world({ server: { convars: { dev_discord_token: token, dev_discord_guild: 'DISCORD_SERVER_ID' } } });
    w.server.start();
    await until(() => w.server.text().includes('failed\n===='), 'the report');
    assert.match(w.server.text(), says);
    assert.match(w.server.text(), /FAIL {2}Discord server: No Discord server ID/);
    assert.equal(w.discord.requests.length, 0);
    await finish(w);
  }

  w = await world({ discord: { membersIntent: false } });
  w.server.start();
  await until(() => /FAIL {2}Server Members intent/.test(w.server.text()), 'the intent message');
  assert.equal(w.discord.identifies, 0);
  await finish(w);

  w = await world({ server: { convars: { dev_discord_guild: '700000000000000099' } } });
  w.server.start();
  await until(() => /FAIL {2}Discord server: The bot is in "Test Discord"/.test(w.server.text()), 'the wrong ID message');
  assert.equal(w.guild.channels.size, 0);
  assert.deepEqual(w.discord.left, [], 'does not leave when the ID may be a typing mistake');
  await finish(w);

  w = await world({ guild: { botPermissions: PERMS.view | PERMS.send | PERMS.manageRoles } });
  w.server.start();
  await until(() => /FAIL {2}Setup: The bot is missing these permissions: .*Manage Channels/.test(w.server.text()), 'the permission message');
  assert.equal(w.guild.channels.size, 0);
  await finish(w);
});

test('a bot role that is too low is explained and nothing breaks', async () => {
  const w = await ready();
  const { discord, guild, server } = w;
  guild.roles.get(guild.botRole).position = 0.5;
  server.output.length = 0;
  await server.restart();
  await finished(server);
  assert.match(server.text(), /FAIL {2}Setup: The bot's role is too low\. In Discord open Server Settings > Roles, then drag "Dev Control" above "Staff On Duty"/);
  server.join(1, 'Adam', ID.admin);
  await until(() => server.can(1, kick), 'reading roles still works');
  const r = await discord.command(guild, ID.owner, 'staff', 'add', { user: ID.other, rank: 'helper', reason: 'testing' });
  assert.match(r.text, /drag the bot's role above/);
  await finish(w);
});

test('missing lines in server.cfg are named exactly', async () => {
  const w = await world({ server: { cfg: false, resources: { ox_lib: 'missing', ox_core: 'stopped', 'vMenu.Enhanced': 'missing' } } });
  w.server.start();
  await finished(w.server);
  const text = w.server.text();
  assert.match(text, /FAIL {2}ACE permissions[\s\S]*add_ace resource\.dev_discord command\.add_principal allow and add_ace resource\.dev_discord command\.remove_principal allow/);
  assert.match(text, /FAIL {2}Permission file[\s\S]*exec @dev_discord\/config\/permissions\.cfg/);
  assert.match(text, /WARN {2}ox_lib/);
  assert.match(text, /WARN {2}ox_core: ox_core is stopped/);
  assert.match(text, /WARN {2}vMenu/);
  await finish(w);
});

test('database down: the game server is unaffected and the bot creates nothing', async () => {
  const w = await world();
  w.database.down = true;
  w.server.start();
  w.server.join(1, 'Player', ID.member);
  for (let i = 0; i < 8; i++) { await delay(60); w.server.advance(3000); }
  await until(() => /FAIL {2}Database/.test(w.server.text()), 'the database message');
  assert.equal(w.discord.requests.length, 0);
  w.database.down = false;
  await delay(50);
  w.server.output.length = 0;
  w.server.advance(61_000);
  await finished(w.server);
  assert.match(w.server.text(), /PASS {2}Database/);
  assert.equal(w.guild.channels.size, TOTAL);
  await finish(w);
});

test('hardcoded admins are counted, not named, and the console report is private', async () => {
  const w = await ready();
  const { server } = w;
  server.exec('add_ace group.admin command allow');
  server.exec(`add_principal identifier.discord:${ID.other} group.admin`);
  server.join(1, 'Hardcoded', ID.other);
  await delay(80);
  server.output.length = 0;
  const report = server.commands.get('dev_discord_report');
  assert.equal(report.restricted, true);
  server.onMain(() => report.fn(1));
  await delay(100);
  assert.equal(server.text(), '', 'players cannot run it');
  server.onMain(() => report.fn(0));
  await until(() => server.text().includes('failed\n===='), 'the report');
  assert.match(server.text(), /WARN {2}Access outside Discord: 1 connected player has full command access/);
  assert.ok(!server.text().includes(ID.other) && !server.text().includes('license:'));
  await finish(w);
});
