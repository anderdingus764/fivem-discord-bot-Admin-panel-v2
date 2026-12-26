import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PERMS } from './fake/discord.mjs';
import { CATEGORIES, LADDERS, LAYOUT, PANEL_COUNT, PANELS, panels, ROLES, TOTAL } from './fake/expected.mjs';
import { delay, until } from './fake/server.mjs';
import { finish, finished, ID, ready, upgraded, world } from './fake/world.mjs';

const count = (g) => ({ roles: g.roles.size, channels: g.channels.size });
const sidebar = (d, g) => {
  const by = (list) => list.sort((a, b) => a.position - b.position || (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  const all = [...g.channels.values()];
  const children = (id) => [...by(all.filter((c) => c.parent_id === id && c.type !== 2 && c.type !== 4)), ...by(all.filter((c) => c.parent_id === id && c.type === 2))];
  return Object.fromEntries(by(all.filter((c) => c.type === 4)).map((c) => [c.name, children(c.id).map((x) => d.constructor.plain(x.name))]));
};

const OLD_NAMES = { WELCOME: 'START HERE', 'LAW ENFORCEMENT': 'POLICE' };
const OLD_CHANNELS = { 'open-ticket': 'create-ticket', 'staff-applications': 'applications', reviews: 'application-review', 'start-here': 'server-guide', 'social-feed': 'city-chat' };
const renamed = (list, names = ['open-ticket', 'staff-applications']) => Object.fromEntries(Object.entries(list).map(([k, v]) => [names.includes(k) ? OLD_CHANNELS[k] : k, v]));

async function upgradedStopped(at, stopped) {
  const w = await upgraded(({ discord, server }) => {
    discord.loseAnswerAt = at;
    const start = server.start.bind(server);
    server.start = () => {
      server.start = start;
      start();
      void (async () => {
        await until(() => discord.down, 'the interruption');
        await delay(100);
        await server.crash();
        stopped();
        discord.loseAnswerAt = null;
        discord.comeBack();
        server.output.length = 0;
        start();
      })();
    };
  });
  return w;
}

test('roles that all share one position do not stop setup or repair', async () => {
  const w = await world({ guild: { botPosition: 2, sharedPositions: true } });
  const { discord, guild, server } = w;
  server.start();
  await finished(server);
  assert.match(server.text(), /, 0 failed/);
  assert.ok(ROLES.every((n) => discord.role(guild, n).position === 1) && guild.roles.get(guild.botRole).position === 2);
  discord.deleteRole(guild, discord.role(guild, 'Moderator').id);
  await delay(50);
  const r = await discord.command(guild, ID.owner, 'setup', 'repair');
  await until(() => r.history.some((h) => /^Setup (finished|failed|stopped)/.test(h.embeds[0].title)), 'repair');
  assert.equal(r.last.embeds[0].title, 'Setup finished', r.last.embeds[0].description);
  assert.match(server.text(), /Keeping their existing order/);
  assert.equal([...guild.roles.values()].filter((x) => x.name === 'Moderator').length, 1);
  assert.equal(guild.roles.size, 2 + ROLES.length);
  assert.ok(discord.canIn(guild, discord.channel(guild, 'staff-chat'), [discord.role(guild, 'Moderator').id], PERMS.send), 'the new role has its channels back');
  await finish(w);
});

test('fresh start creates everything, in order and private from birth', async () => {
  const w = await world();
  const { discord, guild, server } = w;
  server.start();
  await finished(server);
  for (const name of ROLES) assert.equal([...guild.roles.values()].filter((r) => r.name === name).length, 1, name);
  const position = (n) => discord.role(guild, n).position;
  for (let i = 1; i < ROLES.length; i++) assert.ok(position(ROLES[i - 1]) > position(ROLES[i]), `${ROLES[i - 1]} above ${ROLES[i]}`);
  assert.ok(guild.roles.get(guild.botRole).position > position('Owner'));
  assert.equal(guild.channels.size, TOTAL);
  assert.deepEqual(sidebar(discord, guild), LAYOUT);
  assert.deepEqual(Object.keys(sidebar(discord, guild)), Object.keys(LAYOUT), 'categories from top to bottom');
  assert.deepEqual(panels(discord, guild), PANELS);
  assert.equal(discord.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/roles')).length, ROLES.length, 'one request per role, so nothing was refused first');
  assert.ok(ROLES.every((n) => discord.role(guild, n).permissions === '0'), 'created roles have no Discord permissions');
  assert.ok(guild.members.get(ID.owner).roles.includes(discord.role(guild, 'Owner').id), 'the server owner has Owner');

  for (const c of guild.channels.values()) {
    const isPublic = ['WELCOME', ...LAYOUT.WELCOME.filter((n) => n !== 'choose-roles'), 'INFORMATION', ...LAYOUT.INFORMATION, 'events', 'ban-appeals'].includes(discord.constructor.plain(c.name));
    assert.equal(discord.canIn(guild, { permission_overwrites: c.born }, [], PERMS.view), isPublic, `${c.name} at creation`);
  }
  const can = (channel, role, bit = PERMS.view) => discord.canIn(guild, discord.channel(guild, channel), role ? [discord.role(guild, role).id] : [], bit);
  assert.ok(!can('welcome', null, PERMS.send));
  assert.ok(can('general', 'Verified Member', PERMS.send) && !can('general', 'Unverified'));
  assert.ok(can('open-ticket', 'Verified Member') && !can('open-ticket', 'Verified Member', PERMS.send));
  assert.ok(can('police-chat', 'Police', PERMS.send) && !can('police-chat', 'EMS') && !can('police-chat', 'Helper'));
  assert.ok(can('police-announcements', 'Police') && !can('police-announcements', 'Police', PERMS.send) && can('police-announcements', 'Admin', PERMS.send));
  assert.ok(can('staff-chat', 'Helper', PERMS.send) && !can('staff-chat', 'Developer') && !can('staff-chat', 'Verified Member'));
  assert.ok(can('admin-log', 'Admin') && !can('admin-log', 'Moderator') && !can('admin-log', 'Owner', PERMS.send));
  assert.ok(!can('reviews', 'Moderator') && !can('Staff Voice', 'Verified Member', PERMS.connect));
  assert.ok(can('police-announcements', 'Police Command', PERMS.send) && !can('ems-chat', 'Police Command') && !can('staff-chat', 'Police Command') && !can('staff-chat', 'EMS Command'));
  assert.ok(can('events', 'Event Team', PERMS.send) && !can('announcements', 'Event Team', PERMS.send) && !can('events', 'Verified Member', PERMS.send));
  assert.ok(can('server-updates', 'Developer', PERMS.send) && can('dev-chat', 'Developer', PERMS.send) && !can('dev-chat', 'Verified Member') && !can('dev-chat', 'Helper'));
  assert.ok(!can('admin-chat', 'Moderator') && can('admin-chat', 'Admin', PERMS.send) && !can('staff-announcements', 'Helper', PERMS.send));
  assert.ok(!can('TICKETS', 'Verified Member') && !can('staff-chat', 'Staff On Duty') && !can('staff-chat', 'Content Creator'));
  for (const [channel, role] of [['welcome', null], ['announcements', 'Verified Member'], ['open-ticket', 'Verified Member'], ['police-announcements', 'Police'], ['reports', 'Helper']]) {
    for (const bit of [PERMS.publicThreads, PERMS.privateThreads, PERMS.threadSend]) assert.ok(!can(channel, role, bit), `threads in ${channel}`);
  }
  assert.ok(can('general', 'Verified Member', PERMS.publicThreads));
  for (const c of guild.channels.values()) {
    if (c.type === 4) continue;
    assert.match(c.name, /^\p{Extended_Pictographic}┃\S/u, c.name);
    if (c.type === 0) assert.ok(c.topic?.length > 10, `${c.name} has a topic`);
  }
  assert.equal(discord.channel(guild, 'suggestions').rate_limit_per_user, 300);
  assert.equal(discord.channel(guild, 'LSPD Patrol').user_limit, 6);
  assert.ok(ROLES.every((n) => discord.role(guild, n).colors.secondary_color == null && !discord.role(guild, n).unicode_emoji && !discord.role(guild, n).mentionable));
  assert.equal(discord.role(guild, 'Staff On Duty').color, 0, 'people on duty keep the color of their rank');
  assert.ok(server.text().includes('0 failed'), server.text());
  await finish(w);
});

test('panels link real channels and roles, and the team list follows reality', async () => {
  const w = await ready();
  const { discord, guild, server } = w;
  const ids = new Set([...guild.channels.keys(), ...guild.roles.keys(), ...guild.members.keys()]);
  const all = Object.keys(PANELS).flatMap((c) => discord.messagesIn(guild, c));
  assert.equal(all.length, PANEL_COUNT);
  for (const m of all) {
    const text = JSON.stringify([m.embeds, m.components]);
    for (const [, id] of text.matchAll(/<(?:#|@&|@)(\d+)>/g)) assert.ok(ids.has(id), `a dead link in ${m.embeds[0].title}`);
    for (const [, id] of text.matchAll(/discord\.com\/channels\/\d+\/(\d+)/g)) assert.ok(guild.channels.has(id), `a dead button in ${m.embeds[0].title}`);
    assert.ok(!/undefined|null\b(?!,|\]|\})|\{[a-z_]+\}|\[object/.test(text.replace(/"[a-z_]+":null/g, '')), `broken text in ${m.embeds[0].title}: ${text}`);
    assert.equal(new Set(m.embeds.map((e) => e.color)).size, 1, 'one color per message');
  }
  const team = () => JSON.stringify(discord.messagesIn(guild, 'staff-team')[0].embeds);
  const status = discord.messagesIn(guild, 'server-status')[0];
  const nextUpdate = async () => {
    await delay(400);
    const before = status.edits;
    server.advance(61_000);
    await until(() => status.edits > before, 'the next update');
  };
  await nextUpdate();
  await until(() => team().includes(ID.helper) && team().includes(ID.owner), 'the team list');
  assert.ok(!team().includes(ID.member) && !team().includes(ID.cop) && !team().includes(discord.appId), 'only staff');
  assert.equal(team().split(ID.owner).length, 2, 'everyone once');
  const message = discord.messagesIn(guild, 'staff-team')[0];
  const edits = message.edits;
  await nextUpdate();
  await delay(200);
  assert.equal(message.edits, edits, 'not sent again when nothing changed');
  server.join(8, 'Hel', ID.helper);
  await until(() => server.groupsOf(8).length, 'access');
  await discord.command(guild, ID.helper, 'duty', 'on');
  await nextUpdate();
  await until(() => team().includes(`<@${ID.helper}> on duty`) && /1 person is on duty/.test(team()), 'duty in the team list');
  w.give(ID.helper);
  await nextUpdate();
  await until(() => !team().includes(ID.helper), 'someone who left the team disappears');
  await finish(w);
});

test('boosted servers get gradients and icons, and a refused icon does not stop setup', async () => {
  let w = await world({ guild: { features: ['ENHANCED_ROLE_COLORS', 'ROLE_ICONS'] } });
  w.server.start();
  await finished(w.server);
  let owner = w.discord.role(w.guild, 'Owner');
  assert.ok(owner.colors.secondary_color > 0 && owner.unicode_emoji === '👑');
  await finish(w);

  w = await world({ guild: { features: ['ROLE_ICONS'] } });
  w.discord.refuseIcons = true;
  w.server.start();
  await finished(w.server);
  owner = w.discord.role(w.guild, 'Owner');
  assert.ok(owner.color > 0 && !owner.unicode_emoji);
  assert.equal(w.guild.roles.size, 2 + ROLES.length);
  await finish(w);
});

test('layout settings: plain names, skipped categories, own texts and links', async () => {
  const w = await world();
  const { discord, guild, server } = w;
  const config = readFileSync(new URL('../../config/config.js', import.meta.url), 'utf8')
    .replace('icons: true', 'icons: false')
    .replace('skip: []', "skip: ['roleplay', 'ems', 'bcso', 'logs']")
    .replace("connectUrl: ''", "connectUrl: 'https://cfx.re/join/abc123'")
    .replace("welcome: 'Good to have you here.", "welcome: 'Hi! Go to {rules} or {nowhere}. Good to have you here.");
  server.start(config);
  await finished(server);
  const names = [...guild.channels.values()].map((c) => c.name);
  assert.ok(names.includes('general') && !names.some((n) => n.includes('┃')));
  assert.ok(!names.includes('IN CITY') && !names.includes('ems-chat') && !names.includes('ems-applications') && !names.includes('sheriff-applications') && names.includes('LOGS'), 'needed categories cannot be skipped');
  const roles = [...guild.roles.values()].map((r) => r.name);
  assert.ok(!roles.includes('Sheriff') && !roles.includes('BCSO') && roles.includes('Chief of Police') && roles.includes('EMS') && !roles.includes('EMS Chief'), 'a skipped department has no ranks');
  const departments = discord.commands.find((c) => c.name === 'hire').options.find((o) => o.name === 'department').choices.map((c) => c.name);
  assert.deepEqual(departments, ['LSPD', 'SAHP', 'Fire']);
  assert.match(server.text(), /WARN {2}Configuration: layout\.skip can only contain/);
  const welcome = JSON.stringify(discord.messagesIn(guild, 'welcome')[0]);
  assert.ok(welcome.includes(`Go to <#${discord.channel(guild, 'rules').id}> or {nowhere}`) && welcome.includes('https://cfx.re/join/abc123'));
  assert.ok(!/In city|In-city|IN CITY/.test(JSON.stringify(discord.messagesIn(guild, 'start-here'))));
  await finish(w);
});

test('coming from version 1.0: new items land in place, nothing old changes, and restyle respects people', async () => {
  let mine;
  const w = await upgraded(({ channel, role }) => {
    mine = { general: channel('general'), chat: channel('police-chat'), staff: channel('staff-chat'), admin: role('Admin') };
    mine.general.name = 'lounge';
    mine.chat.topic = 'Our own topic';
    mine.staff.rate_limit_per_user = 7;
    mine.admin.name = 'Boss';
    mine.admin.color = mine.admin.colors.primary_color = 0x123456;
  });
  const { discord, guild, server } = w;
  const run = (sub) => discord.command(guild, ID.owner, 'setup', sub);
  assert.equal(guild.channels.size, TOTAL);
  assert.equal(guild.roles.size, 2 + ROLES.length);
  assert.deepEqual(panels(discord, guild, renamed(PANELS)), renamed(PANELS));
  assert.deepEqual(Object.keys(sidebar(discord, guild)), Object.keys(LAYOUT).map((n) => OLD_NAMES[n] ?? n), 'new categories are in place, not at the bottom');
  assert.ok(discord.channel(guild, 'media').name === 'media' && discord.channel(guild, 'events').name === '📅┃events');
  assert.ok(sidebar(discord, guild)['START HERE'].includes('announcements'), 'not moved without asking');
  const place = (n) => discord.role(guild, n).position;
  assert.ok(place('Developer') > place('Police Command') && place('Police Command') > place('Police') && place('Police') > place('EMS Command') && place('Event Team') > place('Verified Member'));
  assert.ok(place('Developer') > place('LSPD Command') && place('LSPD Cadet') > place('BCSO Command') && place('SAHP') > place('Police Command') && place('EMS Chief') > place('EMS') && place('EMS') > place('Fire Command'));
  const lead = [discord.role(guild, 'Police Command').id];
  assert.ok(discord.canIn(guild, discord.channel(guild, 'police-announcements'), lead, PERMS.send), 'the new role can use old channels');
  assert.match(server.text(), /PASS {2}Setup: .*\/setup restyle/);
  assert.match((await run('status')).text, /channels still have the look of an older version/);
  assert.match((await discord.command(guild, ID.other, 'setup', 'restyle')).text, /Only Owners/);

  const r = await run('restyle');
  await until(() => r.history.some((h) => h.embeds[0].title === 'Restyle finished'), 'restyle');
  assert.match(r.last.embeds[0].description, /Kept, because someone changed it:\*\*[\s\S]*Color of Boss[\s\S]*Name of lounge[\s\S]*Topic of /);
  assert.equal(discord.channel(guild, 'media').name, '📸┃media');
  assert.equal(discord.channel(guild, 'media').rate_limit_per_user, 10);
  assert.deepEqual([mine.general.name, mine.chat.topic, mine.staff.rate_limit_per_user, mine.admin.name, mine.admin.colors.primary_color], ['lounge', 'Our own topic', 7, 'Boss', 0x123456]);
  assert.equal(discord.role(guild, 'Owner').colors.primary_color, 0xf2b33d);
  assert.ok(place('Staff On Duty') > place('Owner') && place('Owner') > place('Senior Admin') && place('Senior Admin') > place('Boss'));
  const after = sidebar(discord, guild);
  assert.deepEqual(after, { ...LAYOUT, COMMUNITY: ['lounge', ...LAYOUT.COMMUNITY.slice(1)] });
  assert.ok(!discord.canIn(guild, discord.channel(guild, 'rules'), [], PERMS.publicThreads), 'old read-only channels lose threads too');
  assert.ok(discord.canIn(guild, discord.channel(guild, 'announcements'), [mine.admin.id], PERMS.send));

  const before = discord.requests.length;
  const again = await run('restyle');
  await until(() => again.history.some((h) => h.embeds[0].title === 'Restyle finished'), 'the second restyle');
  assert.match(again.last.embeds[0].description, /Updated:\*\* 0/);
  assert.ok(!discord.requests.slice(before).some((x) => x.method === 'PATCH' && /^\/(channels\/\d+$|guilds\/\d+\/(roles|channels))/.test(x.path)), 'nothing is sent twice');
  await finish(w);
});

test('coming from version 1.0 with an own order: that order is kept, also when Discord refuses a move', async () => {
  let w = await upgraded(({ channel, role }) => {
    [channel('STAFF').position, channel('COMMUNITY').position] = [channel('COMMUNITY').position, channel('STAFF').position];
    [role('Helper').position, role('Moderator').position] = [role('Moderator').position, role('Helper').position];
  });
  let order = Object.keys(sidebar(w.discord, w.guild));
  assert.ok(order.indexOf('STAFF') < order.indexOf('COMMUNITY'), 'categories stay where the person put them');
  w.discord.refuseEdit = w.discord.channel(w.guild, 'media').id;
  const r = await w.discord.command(w.guild, ID.owner, 'setup', 'restyle');
  await until(() => r.history.some((h) => h.embeds[0].title === 'Restyle finished'), 'restyle');
  assert.match(r.last.embeds[0].description, /Role order[\s\S]*Discord refused these[\s\S]*Channel: media/);
  assert.equal(w.discord.channel(w.guild, 'suggestions').name, '💡┃suggestions', 'the others are still updated');
  assert.ok(w.discord.role(w.guild, 'Helper').position > w.discord.role(w.guild, 'Moderator').position);
  await finish(w);

  w = await upgraded(({ discord }) => { discord.refuseOrder = true; });
  assert.equal(w.guild.channels.size, TOTAL);
  assert.match(w.server.text(), /refused the new channel order/);
  assert.match(w.server.text(), /0 failed/);
  await finish(w);
});

for (const at of [3, 12, 38]) {
  test(`stopped at step ${at}, while updating from version 1.0: continues without a duplicate and in order`, async () => {
    let interrupted = false;
    const w = await upgradedStopped(at, () => { interrupted = true; });
    assert.ok(interrupted);
    assert.equal(w.guild.channels.size, TOTAL);
    assert.equal(w.guild.roles.size, 2 + ROLES.length);
    assert.deepEqual(panels(w.discord, w.guild, renamed(PANELS)), renamed(PANELS));
    assert.deepEqual(Object.keys(sidebar(w.discord, w.guild)), Object.keys(LAYOUT).map((n) => OLD_NAMES[n] ?? n));
    const place = (n) => w.discord.role(w.guild, n).position;
    assert.ok(place('Developer') > place('Police Command') && place('Police Command') > place('Police'));
    assert.ok(w.discord.canIn(w.guild, w.discord.channel(w.guild, 'police-announcements'), [w.discord.role(w.guild, 'Police Command').id], PERMS.send));
    await finish(w);
  });
}

test('invited after the server started: same result', async () => {
  const w = await world({ guild: { invited: false } });
  w.server.start();
  await until(() => w.server.text().includes('has not been invited yet'), 'the invite link');
  assert.match(w.server.text(), /discord\.com\/oauth2\/authorize\?client_id=\d+&permissions=\d+/);
  assert.ok(!/permissions=8\b/.test(w.server.text()));
  w.discord.invite(w.guild);
  await until(() => w.server.text().includes('Commands: 16 commands registered'), 'setup');
  assert.deepEqual(count(w.guild), { roles: 2 + ROLES.length, channels: TOTAL });
  assert.deepEqual(panels(w.discord, w.guild), PANELS);
  await finish(w);
});

test('running again and five restarts: zero duplicates, one session, no leftover timers', async () => {
  const w = await ready();
  const { discord, guild, server } = w;
  const before = { roles: guild.roles.size, channels: guild.channels.size };
  const r = await discord.command(guild, ID.owner, 'setup', 'run');
  await until(() => r.history.some((h) => h.embeds[0].title === 'Setup finished'), 'setup run');
  assert.match(r.last.embeds[0].description, /Created:\*\* 0/);
  const timers = server.timers.size;
  for (let i = 0; i < 5; i++) {
    server.output.length = 0;
    await server.restart();
    await finished(server);
  }
  await delay(200);
  assert.deepEqual({ roles: guild.roles.size, channels: guild.channels.size }, before);
  assert.deepEqual(panels(discord, guild), PANELS);
  assert.equal(discord.sessions.size, 1);
  assert.equal(discord.maxSessions, 1);
  assert.ok(server.timers.size <= timers + 3, `timers grew from ${timers} to ${server.timers.size}`);
  assert.equal(discord.commands.length, 16);
  await finish(w);
});

for (const at of [4, 60, 96, 97, 170, 240, 247, 260]) {
  test(`stopped at step ${at}, right after Discord created something: resumes without a duplicate`, async () => {
    const w = await world();
    const { discord, guild, server } = w;
    discord.loseAnswerAt = at;
    server.start();
    await until(() => discord.down, 'the interruption');
    await delay(100);
    await server.crash();
    discord.loseAnswerAt = null;
    discord.comeBack();
    server.output.length = 0;
    server.start();
    await finished(server);
    for (const name of ROLES) assert.equal([...guild.roles.values()].filter((r) => r.name === name).length, 1, name);
    assert.equal(guild.channels.size, TOTAL);
    assert.deepEqual(panels(discord, guild), PANELS);
    assert.deepEqual(sidebar(discord, guild), LAYOUT);
    assert.equal(new Set(discord.messagesIn(guild, 'start-here').map((m) => m.embeds[0].title)).size, 2);
    const position = (n) => discord.role(guild, n).position;
    for (let i = 1; i < ROLES.length; i++) assert.ok(position(ROLES[i - 1]) > position(ROLES[i]), `${ROLES[i - 1]} above ${ROLES[i]}`);
    await finish(w);
  });
}

test('Discord creates something but the answer is lost: no duplicate and no restart needed', async () => {
  const w = await world();
  const { discord, guild, server } = w;
  discord.loseAnswerOnly = true;
  discord.loseAnswerAt = 3;
  server.start();
  await until(() => guild.channels.size > 2, 'the channels');
  discord.loseAnswerAt = discord.creations + 2;
  await finished(server);
  for (const name of ROLES) assert.equal([...guild.roles.values()].filter((r) => r.name === name).length, 1, name);
  assert.equal(guild.channels.size, TOTAL);
  assert.deepEqual(panels(discord, guild), PANELS);
  assert.match(server.text(), /PASS {2}Setup: \d+ created, 2 recovered/);
  await finish(w);
});

test('a panel that never reached Discord is not mistaken for its neighbor in the same channel', async () => {
  const w = await world();
  const { discord, guild, server } = w;
  discord.failAfter = ROLES.length + TOTAL + 4;
  server.start();
  await until(() => discord.failed, 'the lost request');
  discord.failAfter = null;
  await finished(server);
  assert.deepEqual(panels(discord, guild), PANELS);
  assert.equal(new Set(discord.messagesIn(guild, 'start-here').map((m) => m.embeds[0].title)).size, 2);
  assert.match(server.text(), /PASS {2}Setup: \d+ created, 0 recovered/);
  await finish(w);
});

test('renames and moves are kept, deleted items come back only through repair', async () => {
  const w = await ready();
  const { discord, guild, server } = w;
  const general = discord.channel(guild, 'general');
  general.name = 'lounge';
  general.parent_id = null;
  const admin = discord.role(guild, 'Admin');
  admin.name = 'Boss';
  const police = discord.role(guild, 'Police');
  discord.deleteRole(guild, police.id);
  discord.deleteChannel(guild, discord.channel(guild, 'media').id);
  discord.deleteChannel(guild, discord.channel(guild, 'verify').id);
  await delay(50);
  server.output.length = 0;
  await server.restart();
  await finished(server);
  assert.match(server.text(), /WARN {2}Setup: Deleted in Discord: Role: Police, Channel: verify, Channel: media, Panel: verify/);
  assert.ok(!discord.channel(guild, 'media') && !discord.role(guild, 'Police'), 'a restart does not recreate');

  const denied = await discord.command(guild, ID.admin, 'setup', 'repair');
  assert.match(denied.text, /Only Owners/);
  const r = await discord.command(guild, ID.owner, 'setup', 'repair');
  await until(() => r.history.some((h) => h.embeds[0].title === 'Setup finished'), 'repair');
  assert.match(r.last.embeds[0].description, /Created:\*\* 4/);
  assert.equal(general.name, 'lounge');
  assert.equal(general.parent_id, null);
  assert.equal(admin.name, 'Boss');
  const back = discord.role(guild, 'Police');
  assert.ok(back.position < discord.role(guild, 'Police Command').position && back.position > discord.role(guild, 'EMS Command').position, 'recreated in its place');
  assert.ok(discord.canIn(guild, discord.channel(guild, 'police-chat'), [back.id], PERMS.send), 'the new role has its channels back');
  assert.ok(!discord.canIn(guild, discord.channel(guild, 'police-announcements'), [back.id], PERMS.send));
  assert.equal(discord.messagesIn(guild, 'verify').length, 1);
  assert.ok(JSON.stringify(discord.messagesIn(guild, 'welcome')).includes(discord.channel(guild, 'verify').id), 'panels link to the new channel');
  assert.equal(discord.messagesIn(guild, 'welcome').length, 1);
  assert.deepEqual(sidebar(discord, guild).WELCOME, LAYOUT.WELCOME, 'the recreated channel is back in its place');
  await finish(w);
});

test('existing roles and channels are left alone, and only the configured Discord is used', async () => {
  const w = await world({ guild: { invited: false } });
  const { discord, guild, server } = w;
  const mine = ['VIP', 'Booster'].map((name, i) => { const r = { id: `60000000000000001${i}`, name, permissions: '0', color: 0, hoist: false, managed: false, mentionable: false, flags: 0 }; discord.insertRole(guild, r, 1); return r; });
  guild.channels.set('610000000000000001', { id: '610000000000000001', guild_id: guild.id, name: 'general', type: 0, parent_id: null, position: 0, permission_overwrites: [] });
  const other = discord.addGuild({ id: '700000000000000002', name: 'Wrong Discord' });
  discord.invite(guild);
  server.start();
  await finished(server);
  await until(() => discord.left.includes(other.id), 'leaving the other Discord');
  assert.equal(other.channels.size, 0);
  assert.equal([...guild.channels.values()].filter((c) => discord.constructor.plain(c.name) === 'general').length, 2, 'the old general channel is not reused or removed');
  assert.ok(mine[0].position > mine[1].position, 'their order is unchanged');
  await finish(w);
});
