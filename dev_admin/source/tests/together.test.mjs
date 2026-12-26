import assert from 'node:assert/strict';
import { test } from 'node:test';
import { delay, ID, read, start, until } from './fake/world.mjs';

const MIN = 60_000;
const on = (w, src) => w.server.call('getAccess', src)?.duty.on === true;
const openPanel = async (c, how = 'type') => {
  c.page.move('closed', false);
  c.world.server.advance(16_000);
  if (how === 'key') c.pressKey(); else c.type('admin');
  await until(() => c.open && c.focused, 'the panel');
};
const access = async (c) => (await c.read('me')).access.flatMap((g) => g.labels);
const clock = async (c, on) => assert.equal((await c.do('duty.set', { on })).ok, true);

test('staff load in: on duty once, told their role and key. Everyone else notices nothing', async () => {
  const w = await start();
  const hel = await w.join(1, 'Hel', ID.helper, { character: false });
  const player = await w.join(2, 'Player', ID.member);
  const cop = await w.join(3, 'Cop', ID.cop);
  await until(() => w.server.call('getAccess', 1)?.rank === 'helper', 'the role');
  w.server.advance(6000);
  await delay(80);
  assert.equal(w.shifts().length, 0, 'not before the character is loaded');
  w.server.load(1);
  await until(() => /on duty/.test(hel.said()), 'the notice');
  assert.equal(hel.said(), "You're on duty: Helper. Press F6 or type /admin to open the panel. All tools start switched off.");
  w.server.advance(6000);
  await delay(80);
  assert.equal(w.shifts().length, 1);
  assert.equal(hel.page.seen.filter((m) => m.type === 'alert').length + hel.notices.length, 1, 'told once, and not a second time by the bot');
  assert.ok(!w.server.sent(1, 'dev_discord:notify').some((e) => /on duty/.test(e.args[0].title)));

  assert.deepEqual([...hel.keys].map(([key, k]) => [key, k.mapper]), [['F6', 'keyboard'], ['F7', 'keyboard'], ['F9', 'keyboard']]);
  assert.equal(hel.focused, false, 'nothing opens by itself');
  await openPanel(hel, 'key');
  const session = await hel.read('session');
  assert.deepEqual([session.connected, session.rank, session.duty.on, session.tools.on], [true, 'helper', true, []]);
  assert.ok(Date.now() - session.duty.startedAt < 60_000);
  const { hours } = await hel.read('me');
  assert.ok(hours.week.total < MIN && hours.total.total < MIN && hours.week.idle === 0, JSON.stringify(hours));

  for (const c of [player, cop]) {
    const sent = c.sent.length;
    c.pressKey();
    await delay(40);
    c.pressKey('F7');
    c.pressKey('F9');
    await delay(40);
    assert.equal(c.sent.length, sent, 'the keys do nothing for them');
    c.type('admin');
    await until(() => /This is for staff only/.test(c.said()), 'the refusal');
    assert.equal(c.open || c.focused, false);
    assert.equal(c.calls, 0, 'nothing runs in their game');
  }
  assert.equal(w.history().length, 0, 'typing /admin is not an attack');

  hel.keyLabel = 'b_170';
  await clock(hel, false);
  await until(() => !on(w, 1), 'off');
  await openPanel(hel);
  await clock(hel, true);
  await until(() => on(w, 1), 'on');
  await until(() => /Type \/admin to open the panel\. The key is F6 if you never changed it/.test(hel.said()), 'the other text');
  await w.finish();
});

test('a role that is added, changed or removed in the game counts at once', async () => {
  const w = await start();
  const c = await w.join(1, 'Mia', ID.member);
  await delay(60);
  w.give(ID.member, 'Verified Member', 'Helper');
  await until(() => /You're on duty: Helper/.test(c.said()), 'the promotion');
  await openPanel(c);
  assert.ok(!(await access(c)).includes('Kick') && (await access(c)).includes('Bring a player'));
  const live = c.page.watch('session');
  await until(() => live.value, 'the session');

  w.give(ID.member, 'Verified Member', 'Moderator');
  await until(() => live.value.rank === 'moderator' && live.value.permissions.includes('players.kick'), 'the new rank, without opening anything again');
  assert.ok((await access(c)).includes('Kick') && c.open);
  assert.equal(w.shifts().length, 1, 'the same shift goes on');

  w.give(ID.member, 'Verified Member');
  await until(() => !c.open && !c.focused, 'the panel closes by itself and frees the mouse');
  await until(() => w.shifts()[0].ended_at !== null, 'the end of the shift');
  assert.equal(w.shifts()[0].end_reason, 'Staff access ended');
  const calls = c.calls;
  await delay(700);
  assert.ok(c.calls - calls < 40, 'activity is no longer watched');
  w.server.advance(16_000);
  c.type('admin');
  await until(() => /This is for staff only/.test(c.said()), 'the refusal');
  assert.equal(w.history().length, 0, 'someone who just lost their role is not reported');
  await w.finish();
});

test('a slow or missing Discord delays duty and ends in a clear message, never in open access', async () => {
  const w = await start();
  w.discord.goDown();
  await until(() => /connection to Discord dropped|could not be reached/.test(w.server.text()), 'the outage');
  w.server.advance(11 * MIN);
  const c = await w.join(1, 'Hel', ID.helper);
  for (let i = 0; i < 3; i++) { w.server.advance(6000); await delay(40); }
  assert.equal(w.shifts().length, 0);
  c.type('admin');
  await until(() => /Discord has not confirmed your role recently/.test(c.said()), 'the message');
  assert.match(await w.report(), /WARN {2}Discord: Not connected right now/);
  w.discord.comeBack();
  w.server.advance(400_000);
  await until(() => /You're on duty: Helper/.test(c.said()), 'duty after the outage');
  await w.finish();
});

test('clocking off by hand stays off until they clock on or rejoin', async () => {
  const w = await start();
  let c = await w.join(1, 'Hel', ID.helper);
  await until(() => on(w, 1), 'duty');
  await openPanel(c);
  await clock(c, false);
  await until(() => /You're off duty: You stay off until you clock on again or rejoin/.test(c.said()), 'the notice');
  const stillOff = async (what) => {
    for (let i = 0; i < 3; i++) { w.server.advance(6000); w.server.load(1); await delay(40); }
    assert.equal(on(w, 1), false, what);
  };
  await stillOff('later');
  await w.restartAdmin();
  await stillOff('after restarting dev_admin');
  await w.restartBot();
  await stillOff('after restarting dev_discord');
  await openPanel(c);
  const { duty } = await c.read('session');
  assert.deepEqual([duty.on, duty.paused], [false, true]);
  await clock(c, true);
  await until(() => on(w, 1), 'the manual start');
  await until(() => /You're on duty/.test(c.said()), 'the notice');
  await openPanel(c);
  await clock(c, false);
  await until(() => !on(w, 1), 'off again');
  w.leave(1);
  await delay(60);
  c = await w.join(1, 'Hel', ID.helper);
  await until(() => /You're on duty/.test(c.said()), 'duty after rejoining');
  assert.equal(w.shifts().filter((s) => s.ended_at === null).length, 1);
  await w.finish();
});

test('disconnects, crashes and restarts of each resource leave no double or endless shift', async () => {
  const w = await start();
  const c = await w.join(1, 'Hel', ID.helper);
  await until(() => on(w, 1), 'duty');
  await delay(60);
  const told = (c.said().match(/You're on duty/g) ?? []).length;
  assert.equal(told, 1);
  for (const restart of ['restartAdmin', 'restartBot', 'restartAdmin', 'restartBot']) {
    await w[restart]();
    w.server.load(1);
    w.server.advance(6000);
    await until(() => on(w, 1), 'duty goes on');
    await delay(80);
    assert.equal(w.shifts().length, 1, restart);
  }
  assert.equal(c.said().match(/You're on duty/g), null, 'no second notice');
  await openPanel(c);

  await w.stopBot();
  await until(() => !c.open && !c.focused && /Staff tools are off: The staff system is not running/.test(c.said()), 'the message');
  c.notices.length = 0;
  assert.equal((await c.page.call('duty.set', { on: false })).text, 'Staff tools are off right now.');
  w.server.fire('dev_admin:call', [5000, 'duty.set', { on: false }], 1);
  await until(() => w.toClients.some((e) => e.name === 'dev_admin:answer' && e.args[0] === 5000 && e.args[1] === false && /The staff system is not running/.test(e.args[2])), 'the refusal');
  w.server.advance(600);
  c.pressKey();
  await until(() => /Staff panel: The staff system is not running/.test(c.said()), 'the answer to the key');
  assert.match(await w.report(), /FAIL {2}dev_discord: dev_discord is stopped, so nobody has staff access/);
  w.startBot();
  await until(() => w.server.exported.get('getAccess') && on(w, 1), 'duty after the return');
  await until(() => w.toClients.filter((e) => e.name === 'dev_admin:state').at(-1).args[0], 'the news in the game');
  await openPanel(c, 'key');
  assert.equal(w.shifts().length, 1);

  w.server.advance(61_000);
  await delay(80);
  const seen = w.shifts()[0].last_seen_at;
  w.stopAdmin();
  for (const one of w.clients.values()) one.page.close();
  w.clients.clear();
  await w.server.crash({ whole: true });
  w.server.advance(30_000);
  w.startBot();
  await w.startAdmin();
  await w.join(1, 'Hel', ID.helper);
  await until(() => w.shifts().length === 2, 'the new shift');
  assert.deepEqual([w.shifts()[0].ended_at, w.shifts()[0].end_reason], [seen, 'Server restarted']);
  w.leave(1);
  await until(() => w.shifts().every((s) => s.ended_at !== null), 'the end');
  await until(() => w.server.call('getStatus').discord === 'online', 'Discord');
  await w.finish();
});

test('idle after 15 minutes without input, counted apart, and any input ends it', async () => {
  const w = await start();
  const c = await w.join(1, 'Hel', ID.helper);
  await until(() => on(w, 1), 'duty');
  const idle = () => w.server.call('getAccess', 1).duty.idle;
  const touch = async () => { c.axes.set(1, 0.3); w.server.advance(600); await delay(40); c.axes.clear(); w.server.advance(600); await delay(40); };
  await w.pass(10);
  await touch();
  await w.pass(10);
  assert.equal(idle(), false, 'the count starts again with every input');
  await w.pass(6);
  await until(idle, 'idle');
  const before = w.server.call('getAccess', 1).duty.idleMs;
  assert.ok(before >= 15 * MIN && before < 18 * MIN, `${before}`);

  await w.restartBot();
  await until(idle, 'still idle');
  await openPanel(c);
  assert.equal((await c.read('session')).duty.idle, true);
  c.page.move('closed', false);

  for (const wake of [() => c.held.add(22), () => { c.focused = true; c.cursor = [5, 9]; }, () => { c.talking = true; }]) {
    wake();
    w.server.advance(600);
    await until(() => !idle(), 'active again');
    c.held.clear();
    c.talking = false;
    await w.pass(16);
    await until(idle, 'idle again');
    c.focused = false;
  }
  await openPanel(c);
  await clock(c, false);
  await until(() => !on(w, 1) && w.shifts()[0].ended_at !== null, 'off, and the end is saved');
  const s = w.shifts()[0];
  const active = (s.ended_at - s.started_at - s.idle_ms) / MIN;
  assert.ok(active > 9.5 && active < 11 && s.idle_ms > 60 * MIN, `${active} minutes active, ${s.idle_ms / MIN} idle`);
  assert.equal(w.history().length, 0);
  await w.finish();
});

test('every role sees exactly its own tools, and your own lines win', async () => {
  const w = await start();
  const list = [...read('server/permissions.lua').matchAll(/name = '([\w.]+)', rank = '(\w+)', group = '[^']+', label = '([^']+)'/g)].map((m) => ({ name: m[1], rank: m[2], label: m[3] }));
  const ranks = ['helper', 'moderator', 'admin', 'senior_admin', 'owner'];
  const people = { helper: ID.helper, moderator: ID.mod, admin: ID.admin, senior_admin: ID.senior, owner: ID.owner };
  const clients = {};
  let src = 1;
  for (const rank of ranks) clients[rank] = await w.join(src++, rank, people[rank]);
  for (const rank of ranks) {
    const c = clients[rank];
    await until(() => /You're on duty/.test(c.said()), rank);
    await openPanel(c);
    const wanted = list.filter((p) => ranks.indexOf(p.rank) <= ranks.indexOf(rank));
    assert.deepEqual((await access(c)).sort(), wanted.map((p) => p.label).sort(), rank);
    assert.deepEqual((await c.read('session')).permissions.sort(), wanted.map((p) => p.name).sort(), rank);
    for (const p of list) assert.equal(w.server.call('hasPermission', c.src, `dev_admin.${p.name}`), ranks.indexOf(p.rank) <= ranks.indexOf(rank), `${rank} ${p.name}`);
  }
  const cop = await w.join(9, 'Cop', ID.cop);
  await delay(80);
  for (const p of list) assert.equal(w.server.call('hasPermission', cop.src, `dev_admin.${p.name}`), false, `Police, EMS and Developer must not get ${p.name}`);
  assert.match(await w.report(), /PASS {2}Your own permission lines: None/);

  const { readFileSync } = await import('node:fs');
  const line = 'add_ace group.dd_admin dev_admin.players.kick allow';
  w.server.files['config/permissions.cfg'] = `${readFileSync(new URL('../../../dev_discord/config/permissions.cfg', import.meta.url), 'utf8')}\n${line}\n`;
  w.server.exec(line);
  await w.restartBot();
  await until(() => on(w, 2) && on(w, 3), 'everyone back');
  assert.deepEqual([w.server.call('hasPermission', 2, 'dev_admin.players.kick'), w.server.call('hasPermission', 3, 'dev_admin.players.kick')], [false, true]);
  assert.match(await w.report(), /WARN {2}Your own permission lines: Your permissions\.cfg changes 1: dev_admin\.players\.kick from Admin, standard Moderator/);
  await until(() => w.server.call('getStatus').discord === 'online', 'Discord');
  await w.finish();
});

test('forged messages do nothing, are written down, and the Owner hears about them once', async () => {
  const w = await start();
  const hel = await w.join(1, 'Hel', ID.helper);
  const owner = await w.join(2, 'Boss', ID.owner);
  await w.join(3, 'Cheater', ID.other);
  await until(() => on(w, 1) && on(w, 2), 'duty');
  const send = (name, args, from = 3) => w.server.fire(name, args, from);

  send('dev_admin:call', [1, 'duty.set', { on: false }]);
  send('dev_admin:call', [2, 'player.kick', { id: 1, reason: 'because I can' }]);
  send('dev_admin:watch', [3, 'players', {}]);
  send('dev_admin:activity', [true, 900]);
  send('dev_discord:dutyChanged', [1, { on: false, reason: 'x' }]);
  send('dev_discord:permissionsChanged', [1, {}]);
  send('dev_discord:started', []);
  send('onResourceStop', ['dev_discord']);
  await until(() => w.history().length === 1, 'the entry');
  await delay(150);
  assert.equal(w.history().length, 1, 'one entry, not a flood');
  const h = w.history()[0];
  assert.deepEqual([h.action, h.result, h.actor_id, h.actor_name], ['Forged game event', 'refused', `discord:${ID.other}`, 'Cheater']);
  assert.ok(on(w, 1) && on(w, 2) && w.shifts().length === 2);
  await until(() => w.discord.dms.some((d) => d.to === ID.owner && /Forged game event/.test(d.content)), 'the message to the Owner');
  await until(() => w.server.sent(2, 'dev_discord:notify').some((e) => /Forged game event/.test(e.args[0].message)), 'the alert in the game');
  assert.ok(w.server.players.has('3'), 'nobody is punished automatically');
  assert.match(w.server.text(), /not safe for net/);
  assert.ok(hel.lua && owner.lua);

  const before = w.server.call('getAccess', 1).duty;
  for (const bad of [['yes', 5], [true], [], [true, '900'], [true, NaN], [true, -5], [true, 1e9], [{}, {}], [true, 5, 6]]) send('dev_admin:activity', bad, 1);
  send('dev_admin:call', ['1', 'duty.set', { on: false }], 1);
  send('dev_admin:call', [1, 'duty.set', { on: 'no' }], 1);
  send('dev_admin:call', [2, 'duty.set', { on: false, admin: true }], 1);
  send('dev_admin:menu', [1], 1);
  send('dev_admin:ready', ['x'], 1);
  await delay(120);
  assert.deepEqual([on(w, 1), w.server.call('getAccess', 1).duty.idle], [true, before.idle]);
  assert.ok(!w.toClients.some((e) => e.name === 'dev_admin:state' && e.args[1] === 'Idle'), 'nobody was idle, not even for a moment');
  assert.equal(w.history().filter((x) => x.actor_name === 'Hel').length, 1);

  const statements = w.toClients.length;
  for (let i = 0; i < 400; i++) send('dev_admin:menu', []);
  await delay(150);
  assert.ok(w.toClients.length - statements <= 12, `${w.toClients.length - statements} answers`);
  await w.finish();
});

test('the self-check names every problem with its fix and nothing private', async () => {
  const w = await start();
  await w.join(1, 'Hel^1', ID.helper);
  await until(() => on(w, 1), 'duty');
  await until(() => w.server.call('getStatus').discord === 'online', 'Discord');
  let text = await w.report();
  assert.match(text, /0 warnings, 0 failed/, text);
  assert.match(text, /PASS {2}Permissions: All 43 registered/);
  assert.match(text, /PASS {2}Staff: 1 connected, 1 on duty, 0 idle, 0 clocked off by hand/);
  assert.ok(!text.includes(ID.helper) && !/license:|Hel\b/.test(text.replace(/Helper/g, '')), text);
  assert.equal(w.restricted.dev_admin_report, true);
  w.server.output.length = 0;
  w.admin.command('dev_admin_report', 1);
  await delay(80);
  assert.equal(w.server.text(), '', 'players cannot run it');

  Object.assign(w.server.resources, { ox_lib: 'stopped', ox_core: 'missing', ox_inventory: 'stopped', 'esx_adminmenu': 'started' });
  w.database.down = true;
  text = await w.report();
  for (const wanted of [/FAIL {2}ox_lib: ox_lib is stopped/, /FAIL {2}ox_core: ox_core is missing/, /WARN {2}ox_inventory/, /FAIL {2}Database/, /WARN {2}Conflicts: Also running: esx_adminmenu/, /WARN {2}Automatic duty: Without ox_core/]) assert.match(text, wanted);
  for (const [, , fix] of text.matchAll(/(WARN|FAIL).*\n( +Fix: .+)?/g)) assert.ok(fix, text);
  w.database.down = false;
  Object.assign(w.server.resources, { ox_lib: 'started', ox_core: 'started', ox_inventory: 'started', 'esx_adminmenu': 'missing' });

  w.oldBot = true;
  await w.restartAdmin();
  await until(() => /failed\n=/.test(w.server.text().split('dev_admin report').at(-1)), 'the report');
  assert.match(await w.report(), /FAIL {2}dev_discord: Version 1\.2\.0 is too old[\s\S]*Upload dev_discord 1\.2\.0/);
  w.oldBot = false;
  await w.finish();
});

test('mistakes in config.lua and a database that is late do not stop the resource', async () => {
  const w = await start({ 'config/config.lua': "Config = { command = 'my admin', key = 7, idleMinutes = 'long' }" });
  assert.match(w.server.text(), /WARN {2}Configuration: Not usable, so the standard is used: command, key, idleMinutes/);
  w.stopAdmin();
  w.database.failOn = /dev_admin_migrations/;
  w.server.output.length = 0;
  await w.startAdmin();
  await until(() => /FAIL {2}Database: simulated database failure/.test(w.server.text()), 'the message');
  const c = await w.join(1, 'Hel', ID.helper);
  await until(() => /You're on duty/.test(c.said()), 'duty works without the database of dev_admin');
  w.database.failOn = null;
  await w.pass(2);
  await until(() => /The database is connected now/.test(w.server.text()), 'the recovery');
  assert.match(await w.report(), /PASS {2}Database/);
  await w.finish();
});

test('emergency access from the console works without Discord and without duty', async () => {
  const w = await start();
  const c = await w.join(1, 'Boss', null);
  await until(() => w.server.call('getAccess', 1)?.certainty === 'unlinked', 'the check');
  c.type('admin');
  await until(() => /Staff access needs a linked Discord account/.test(c.said()), 'the message');
  w.server.exec('add_principal player.1 group.dd_owner');
  await openPanel(c);
  const session = await c.read('session');
  assert.deepEqual([session.rank, session.duty.emergency, session.duty.on], ['owner', true, true]);
  assert.ok((await access(c)).includes('All settings'));
  assert.match((await c.do('duty.set', { on: true })).text, /Emergency access has no duty hours/);
  assert.equal((await c.read('me')).hours, undefined, 'and no hours either');
  assert.equal(w.shifts().length, 0);
  await w.finish();
});
