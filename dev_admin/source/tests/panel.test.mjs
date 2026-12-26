import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crew, done, quiet, RANKS, said } from './fake/crew.mjs';
import { delay, ID, read, until } from './fake/world.mjs';

const ranksOf = Object.fromEntries([...read('server/permissions.lua').matchAll(/name = '([\w.]+)', rank = '(\w+)'/g)].map((m) => [m[1], m[2]]));
const may = (rank, permissions) => [permissions].flat().some((p) => RANKS.indexOf(rank) >= RANKS.indexOf(ranksOf[p]));
const NOBODY = 999;

const CALLS = [
  ['duty.set', { on: true }, 'open'],
  ['player.live', { id: NOBODY, action: 'teleport' }, 'players.teleport'],
  ['player.live', { id: NOBODY, action: 'bring' }, 'players.bring'],
  ['player.live', { id: NOBODY, action: 'return' }, 'players.return'],
  ['player.live', { id: NOBODY, action: 'spectate' }, 'players.spectate'],
  ['player.live', { id: NOBODY, action: 'freeze', on: true }, 'players.freeze'],
  ['player.live', { id: NOBODY, action: 'heal' }, 'players.heal'],
  ['player.live', { id: NOBODY, action: 'revive' }, 'players.revive'],
  ['player.message', { id: NOBODY, text: 'Hello there' }, 'players.message'],
  ['player.note', { id: NOBODY, text: 'Hello there' }, 'players.notes'],
  ['player.warn', { id: NOBODY, reason: 'Because' }, 'players.warn'],
  ['player.kick', { id: NOBODY, reason: 'Because' }, 'players.kick'],
  ['player.ban', { id: 11, reason: 'x', seconds: 3600 }, ['players.ban.temporary', 'players.ban.permanent']],
  ['punishment.lift', { id: NOBODY, reason: 'Because' }, 'players.unban'],
  ['inventory.give', { id: NOBODY, item: 'water', count: 1, reason: 'Because' }, 'inventory.modify'],
  ['inventory.take', { id: NOBODY, slot: 1, item: 'water', count: 1, reason: 'Because' }, 'inventory.modify'],
  ['inventory.clear', { id: NOBODY, reason: 'Because' }, 'inventory.clear'],
  ['report.claim', { id: NOBODY }, 'reports.handle'],
  ['report.reply', { id: NOBODY, text: 'Hello there' }, 'reports.handle'],
  ['report.resolve', { id: NOBODY, text: 'Hello there' }, 'reports.handle'],
  ['report.reopen', { id: NOBODY }, 'reports.handle'],
  ['car.spawn', { model: 'nothing' }, 'vehicles.use'],
  ['car.do', { id: 4242, action: 'delete' }, 'vehicles.use'],
  ['world.time', { hour: 99, minute: 0, paused: false }, 'world.use'],
  ['world.weather', { weather: 'NOPE' }, 'world.use'],
  ['world.announce', { text: 'x' }, 'world.announce'],
  ['world.cleanup', { radius: 7, cars: true, peds: true, props: true }, 'world.cleanup'],
  ['resource.do', { name: 'nothing', action: 'stop' }, 'resources.control'],
  ['logs.export', { filter: '{}' }, 'logs.export'],
  ['tool.set', { tool: 'noclip', on: true }, 'staff.noclip'],
  ['tool.set', { tool: 'invisible', on: true }, 'staff.invisible'],
  ['tool.set', { tool: 'godmode', on: true }, 'staff.godmode'],
  ['tool.set', { tool: 'names', on: true }, 'staff.names'],
  ['tool.set', { tool: 'blips', on: true }, 'staff.blips'],
  ['tool.set', { tool: 'coords', on: true }, 'staff.coordinates'],
  ['tool.set', { tool: 'inspect', on: true }, 'staff.inspect'],
  ['tool.speed', { speed: 3 }, 'staff.noclip'],
  ['spectate.step', { step: 1 }, 'players.spectate'],
];

const ALL = JSON.stringify({ text: '', kind: 'all', by: '', days: 0, rows: 50 });
const TOPICS = [
  ['session', null, 'open'], ['me', null, 'open'], ['dashboard', null, 'dashboard.view'], ['players', null, 'players.view'], ['player', 11, 'players.view'], ['reports', null, 'reports.view'],
  ['report', NOBODY, 'reports.view'], ['items', null, ['inventory.view', 'inventory.modify']], ['punishments', '', ['players.warn', 'players.unban']], ['people', '', ['players.warn', 'players.unban']],
  ['cars', null, 'vehicles.use'], ['owner', 'dev', 'vehicles.use'], ['models', null, 'vehicles.use'], ['world', null, ['world.use', 'world.cleanup']], ['resources', null, 'resources.view'],
  ['staff', 7, 'staff.view'], ['logs', ALL, 'logs.view'],
];

const between = (text, from, to) => text.slice(text.indexOf(from), text.indexOf(to));
const list = (w, table) => w.lua(`(function() local t = {} for k in pairs(${table}) do t[#t + 1] = k end return table.concat(t, ',') end)()`).split(',').sort();

test('every action and page of the panel exists on the server, and nothing else does', async () => {
  const t = await crew(['helper']);
  const { w } = t;
  const page = read('source/ui/src/api.ts');
  const calls = [...between(page, 'interface Calls', 'interface Topics').matchAll(/^\s+'([\w.]+)':/gm)].map((m) => m[1]);
  const topics = [...between(page, 'interface Topics', 'interface LogFilter').matchAll(/^\s+(\w+): \{ args/gm)].map((m) => m[1]);
  assert.ok(calls.length >= 25 && topics.length >= 18);
  const server = list(w, 'Panel.calls');
  for (const name of calls) assert.ok(server.includes(name) || w.lua(`Staff.knows('${name}')`), `the page sends ${name}, the server does not know it`);
  assert.deepEqual(server.filter((name) => !calls.includes(name)), ['spectate.step'], 'only the keys of the spectate bar send this one');
  assert.deepEqual(list(w, 'Panel.topics'), topics.filter((name) => name !== 'spot').sort());
  assert.deepEqual([...new Set(CALLS.map((c) => c[0]))].sort(), [...new Set([...calls, 'spectate.step'])].sort(), 'every action is tested below');
  assert.deepEqual(TOPICS.map((c) => c[0]).sort(), topics.filter((name) => name !== 'spot').sort(), 'every page is tested below');
  await w.finish();
});

test('each action is checked against the rank on the server, for all five ranks', async () => {
  const t = await crew(RANKS);
  const { w } = t;
  let refused = 0;
  for (const [name, args, permission] of CALLS) {
    w.server.advance(3100);
    const answers = await Promise.all(RANKS.map((rank) => t[rank].do(name, args, false)));
    for (const [i, rank] of RANKS.entries()) {
      const { ok, text, reason } = answers[i];
      const what = `${rank}, ${name} ${JSON.stringify(args)}: ${text}`;
      if (may(rank, permission)) assert.ok(!/Your role/.test(text), what);
      else { assert.deepEqual([ok, reason], [false, 'denied'], what); assert.match(text, /^Your role (does not allow this\.|can't)/, what); refused++; }
    }
    if (name === 'tool.set') { w.server.advance(3100); await Promise.all(RANKS.filter((rank) => may(rank, permission)).map((rank) => t[rank].do(name, { ...args, on: false }, false))); }
  }
  assert.ok(refused >= 50, `${refused} refusals`);
  await quiet(w);
  const tried = w.history().filter((h) => h.result === 'refused');
  assert.ok(tried.length >= 25 && tried.every((h) => /^Tried: /.test(h.action)), JSON.stringify(tried.at(-1)));
  assert.ok(w.server.players.has('11'), 'the player is still there');
  await w.finish();
});

test('each page is checked against the rank on the server, and a profile holds only what the rank may see', async () => {
  const t = await crew(RANKS);
  const { w } = t;
  await t.moderator.do('player.warn', { id: 11, reason: 'Slow down please' });
  await t.moderator.do('player.note', { id: 11, text: 'Seems friendly' });
  for (const [topic, args, permission] of TOPICS) {
    const values = await Promise.all(RANKS.map((rank) => t[rank].read(topic, args)));
    for (const [i, rank] of RANKS.entries()) {
      const what = `${rank}, ${topic}: ${JSON.stringify(values[i]).slice(0, 200)}`;
      if (may(rank, permission)) assert.ok(!values[i].failed || values[i].reason === 'gone', what);
      else assert.deepEqual([values[i].failed, values[i].reason], ['Your role does not allow this.', 'denied'], what);
    }
  }
  const [helper, moderator, admin] = await Promise.all(['helper', 'moderator', 'admin'].map((rank) => t[rank].read('player', 11)));
  assert.equal(helper.name, 'Player');
  assert.deepEqual([helper.identifiers.length, helper.punishments.length, helper.activity.length, helper.vehicles.length, helper.inventory.items.length, helper.notes.length], [0, 0, 0, 0, 0, 1]);
  assert.deepEqual([moderator.punishments.length, moderator.inventory.items.length, moderator.notes[0].text], [1, 0, 'Seems friendly']);
  assert.ok(moderator.identifiers.length >= 1 && moderator.identifiers.every((x) => !/license:|[0-9a-f]{12}/.test(x.masked)), JSON.stringify(moderator.identifiers));
  assert.deepEqual(admin.inventory.items.map((i) => [i.item, i.count, i.slot, i.weight]), [['water', 3, 1, 500]]);
  assert.equal((await t.helper.read('dashboard')).actions, undefined);
  assert.equal((await t.helper.read('dashboard')).staff, undefined);
  assert.ok((await t.owner.read('dashboard')).staff.length === 5);
  await w.finish();
});

test('off duty nothing works, every tool goes off, and clocking on switches nothing on', async () => {
  const t = await crew(['moderator', 'owner']);
  const { w, moderator: mod } = t;
  for (const tool of ['noclip', 'invisible', 'names', 'blips']) assert.equal((await mod.do('tool.set', { tool, on: true })).ok, true, tool);
  await until(() => w.game.ped(2).flags.visible === false && w.game.ped(2).flags.safe, 'noclip');
  assert.equal((await mod.do('player.live', { id: 11, action: 'freeze', on: true })).ok, true);
  await until(() => w.game.ped(11).flags.frozen, 'the frozen player');
  assert.equal((await mod.do('duty.set', { on: false })).text, 'You are off duty. All staff tools are off.');
  await until(() => w.game.ped(2).flags.visible === true && !w.game.ped(2).flags.safe && !w.game.ped(2).flags.frozen && mod.blips.size === 0, 'a normal player again');
  await until(() => !w.game.ped(11).flags.frozen, 'the frozen player is free');
  assert.deepEqual((await mod.read('session')).tools.on, []);
  for (const [name, args, permission] of CALLS) {
    if (name === 'duty.set' || !may('moderator', permission)) continue;
    w.server.advance(3100);
    assert.deepEqual(await said(mod.do(name, args, false)), 'no: You are off duty. Clock on first.', name);
  }
  assert.equal((await mod.do('duty.set', { on: true })).ok, true);
  await until(() => /You're on duty/.test(mod.said()), 'on duty');
  await quiet(w, 300);
  assert.deepEqual((await mod.read('session')).tools.on, []);
  assert.ok(w.game.ped(2).flags.visible && !mod.safe && mod.page.screen.tools.length === 0, 'being on duty switches nothing on');
  await w.finish();
});

test('a lost role closes the panel, ends every tool and stops the live data', async () => {
  const t = await crew(['admin']);
  const { w, admin } = t;
  for (const tool of ['godmode', 'coords', 'inspect']) await admin.do('tool.set', { tool, on: true });
  const open = [admin.page.watch('players'), admin.page.watch('player', 11), admin.page.watch('session')];
  await until(() => open.every((x) => x.value) && admin.page.screen.spot && admin.safe, 'the live pages');
  w.give(ID.admin, 'Helper');
  await until(() => open[2].value.rank === 'helper' && open[2].value.tools.on.length === 0 && !admin.safe && !admin.page.screen.spot, 'the smaller role');
  assert.ok(admin.open, 'a helper keeps the panel');
  assert.match((await admin.do('tool.set', { tool: 'godmode', on: true })).text, /Your role does not allow this/);
  w.give(ID.admin);
  await until(() => !admin.open && !admin.focused, 'the end of the panel');
  await until(() => !w.lua('Live.watching(3)'), 'the end of the live data');
  const sent = w.toClients.length;
  w.server.advance(20_000);
  await quiet(w, 700);
  assert.ok(!w.toClients.slice(sent).some((e) => e.target === 3 && /dev_admin:(data|watching|tools)/.test(e.name)), 'nothing is sent any more');
  assert.equal(admin.page.mode, 'closed');
  await w.finish();
});

test('forged, replayed and doubled requests change nothing, and Owners hear about them', async () => {
  const t = await crew(['helper', 'admin', 'owner']);
  const { w, helper, admin } = t;
  let n = 100_000;
  const raw = (src, ...args) => w.server.fire('dev_admin:call', args, src);
  const answer = (src, id) => w.toClients.find((e) => e.name === 'dev_admin:answer' && e.target === src && e.args[0] === id);
  const water = () => w.game.ox_inventory.GetItemCount(11, 'water');
  assert.equal(water(), 3);
  const twice = await Promise.all([1, 2].map(() => admin.page.call('inventory.give', { id: 11, item: 'water', count: 2, reason: 'Double click' })));
  assert.deepEqual([twice.map((a) => a.ok).sort(), water()], [[false, true], 5]);

  w.server.advance(5000);
  raw(3, n, 'inventory.give', { id: 11, item: 'water', count: 1, reason: 'Because' });
  await until(() => answer(3, n), 'the first answer');
  assert.equal(water(), 6);
  w.toClients.length = 0;
  w.server.advance(5000);
  raw(3, n, 'inventory.give', { id: 11, item: 'water', count: 1, reason: 'Because' });
  raw(3, n - 5, 'inventory.give', { id: 11, item: 'water', count: 1, reason: 'Because' });
  await until(() => answer(3, n) && answer(3, n - 5), 'the refusals');
  assert.deepEqual([answer(3, n).args[1], answer(3, n).args[2], answer(3, n - 5).args[1], water()], [false, 'This request was already sent.', false, 6]);
  await until(() => w.history().some((h) => h.action === 'Forged game event' && h.actor_name === 'Ada' && /repeated request/.test(h.reason)), 'the entry');
  await until(() => w.discord.dms.some((d) => d.to === ID.owner && /Forged game event/.test(d.content)), 'the message to the Owner');


  const bad = [
    { id: 11, item: 'water', count: 1.5, reason: 'Because' }, { id: 11, item: 'water', count: -3, reason: 'Because' }, { id: 11, item: 'water', count: 1e9, reason: 'Because' }, { id: 11, item: 'water', count: NaN, reason: 'Because' },
    { id: 11, item: 'water', count: '5', reason: 'Because' }, { id: 11, item: "water'; DROP TABLE x", count: 1, reason: 'Because' }, { id: 11, item: 'water', count: 1, reason: 'Because', force: true }, { id: 11, item: 'water', count: 1 },
    { id: '11', item: 'water', count: 1, reason: 'Because' }, { id: 0, item: 'water', count: 1, reason: 'Because' }, { id: 11, item: { a: 1 }, count: 1, reason: 'Because' }, { id: 11, item: 'water', count: 1, reason: 'x'.repeat(5000) }, [1, 2, 3], {},
    { id: 11, item: 'water', count: Infinity, reason: 'Because' }, { id: 11, item: 'water', count: 1, reason: '  ^1  ' }, { id: 11, item: 'nothing', count: 1, reason: 'Because' },
  ];
  n += 100;
  for (const args of bad) { w.server.advance(2100); raw(3, ++n, 'inventory.give', args); }
  await until(() => answer(3, n), 'the last answer');
  assert.ok(w.toClients.filter((e) => e.name === 'dev_admin:answer' && e.args[0] > 100_100).every((e) => e.args[1] === false), 'nothing of this is accepted');
  for (const [id, name, args] of [[++n, 'os.execute', {}], [++n, '__index', {}], [++n, 'x'.repeat(200), {}], [0, 'duty.set', { on: false }], [-4, 'duty.set', { on: false }], [1e300, 'duty.set', { on: false }], [++n, 'player.live', { id: 11, action: 'explode' }], [++n, 'tool.set', { tool: 'aimbot', on: true }]]) raw(3, id, name, args);
  for (const [topic, value] of [['secrets', undefined], ['players', 5], ['player', 'x'], ['player', 0], ['logs', 'junk'], ['logs', '{"kind":"all"}'], ['staff', 9999], ['owner', { a: 1 }], ['__index', undefined], ['protection.nothing', undefined]]) w.server.fire('dev_admin:watch', [++n, topic, { value }], 3);
  w.server.fire('dev_admin:watch', [++n, 'players', { value: undefined, extra: 1 }], 3);
  for (const args of [[99_999, true, {}], [-1, true, {}], [1.5, true, {}], ['1', true, {}]]) w.server.fire('dev_admin:done', args, 11);
  w.server.fire('dev_admin:warned', [77], 11);
  await quiet(w, 300);
  assert.equal(water(), 6);
  assert.ok(w.server.call('getAccess', 3).duty.on && w.server.players.has('11') && !w.lua('Live.watching(3)'));
  assert.ok(!w.server.text().includes('SCRIPT ERROR'), w.server.text());

  const before = w.game.where(11);
  for (const event of ['dev_admin:do', 'dev_admin:tools', 'dev_admin:state', 'dev_admin:data', 'dev_admin:open', 'dev_admin:changed']) w.server.fire(event, [1, 'go', { x: 0, y: 0, z: 0 }], 11);
  await quiet(w);
  assert.deepEqual(w.game.where(11), before);

  const sent = w.toClients.length;
  for (let i = 0; i < 600; i++) raw(1, 200_000 + i, 'player.message', { id: 11, text: `Spam number ${i}` });
  await quiet(w, 400);
  assert.ok(done(w, 'sent a message to').length <= 150 && w.toClients.slice(sent).filter((e) => e.name === 'dev_admin:message').length <= 150);
  assert.ok(helper.lua && w.server.players.has('1'), 'nobody is punished automatically');
  await w.finish();
});

test('without dev_discord everything is refused, and it works again when it is back', async () => {
  const t = await crew(['senior_admin', 'owner']);
  const { w, owner } = t;
  await owner.do('tool.set', { tool: 'godmode', on: true });
  await until(() => owner.safe, 'god mode');
  await w.stopBot();
  await until(() => !owner.open && !owner.focused && !owner.safe, 'closed and normal');
  let n = 500;
  for (const [name, args] of CALLS) { w.server.advance(500); w.server.fire('dev_admin:call', [++n, name, args], 4); }
  await quiet(w, 200);
  const answers = w.toClients.filter((e) => e.name === 'dev_admin:answer' && e.args[0] > 500);
  assert.equal(answers.length, CALLS.length);
  for (const e of answers) assert.deepEqual([e.args[1], e.args[3]], [false, 'offline'], e.args[2]);
  w.startBot();
  await until(() => w.server.exported.get('getAccess') && w.server.call('getAccess', 5)?.duty.on, 'duty after the return');
  await until(() => w.toClients.filter((e) => e.name === 'dev_admin:state').at(-1).args[0], 'the news in the game');
  await owner.panel();
  assert.equal((await owner.do('player.message', { id: 11, text: 'Back again' })).ok, true);
  assert.deepEqual((await owner.read('session')).tools.on, [], 'the tools stay off');
  await until(() => w.server.call('getStatus').discord === 'online', 'Discord');
  await w.finish();
});

test('without the database staff can still switch things off, and the history is saved later', async () => {
  const t = await crew(['moderator']);
  const { w, moderator: mod } = t;
  await mod.do('player.message', { id: 11, text: 'Before the outage' });
  await quiet(w);
  const entries = w.history().length;
  w.database.down = true;
  assert.equal((await mod.do('player.message', { id: 11, text: 'During the outage' })).ok, true);
  await until(() => /could not be saved yet and is tried again/.test(w.server.text()), 'the warning');
  const profile = await mod.read('player', 11);
  assert.ok(profile.failed || profile.name === 'Player');
  assert.match((await mod.do('player.warn', { id: 11, reason: 'Because' })).text, /could not finish this/);
  w.database.down = false;
  w.server.advance(16_000);
  await until(() => w.history().some((h) => h.reason === 'During the outage'), 'the late entry');
  assert.ok(w.history().length > entries);
  await until(() => /All history entries are saved now/.test(w.server.text()), 'the end of the outage');

  w.database.failOn = /dev_admin_migrations/;
  await w.restartAdmin();
  await mod.panel();
  assert.match((await mod.do('player.live', { id: 11, action: 'heal' })).text, /The database is not connected/);
  assert.match((await mod.do('tool.set', { tool: 'noclip', on: true })).text, /The database is not connected/);
  assert.equal((await mod.do('tool.set', { tool: 'noclip', on: false })).ok, true);
  assert.match((await mod.do('spectate.step', { step: 0 })).text, /You are not spectating anybody/);
  assert.equal((await mod.do('duty.set', { on: false })).ok, true);
  assert.ok((await mod.read('players')).length === 2, 'the list still works');
  w.database.failOn = null;
  await w.finish();
});

test('a panel that hangs lets the mouse go, one that is slow opens later, and Escape closes', async () => {
  const t = await crew(['moderator']);
  const { w, moderator: mod } = t;
  const watch = mod.page.watch('players');
  await until(() => watch.value, 'live data');
  assert.ok(mod.focused);
  mod.page.silent = true;
  for (let i = 0; i < 20 && mod.focused; i++) { w.server.advance(500); await delay(30); }
  assert.equal(mod.focused, false);
  assert.match(mod.said(), /The panel stopped answering, so it was closed and your mouse is free again/);
  await until(() => !w.lua('Live.watching(2)'), 'the end of the live data');
  mod.page.silent = false;
  mod.page.receive({ type: 'close' });

  await mod.panel();
  for (let i = 0; i < 20; i++) { w.server.advance(500); await delay(30); mod.page.post('alive', {}); }
  assert.ok(mod.focused, 'a panel that answers stays open');
  mod.page.move('closed', false);
  await until(() => !mod.focused, 'the free mouse');

  mod.page.move('pop', false);
  await delay(30);
  assert.equal(mod.focused, false, 'an open profile leaves the mouse to the game');
  mod.pressKey('F7');
  await until(() => mod.focused && mod.page.cursor, 'the mouse on the profile');
  mod.page.move('closed', false);
  await until(() => !mod.focused, 'the free mouse');

  mod.paused = true;
  w.server.advance(16_000);
  mod.type('admin');
  await delay(80);
  assert.ok(!mod.open && !mod.focused, 'not over the pause menu');
  mod.paused = false;

  mod.late = true;
  await w.restartAdmin();
  await until(() => w.lua('Access.connected'), 'the staff system');
  await delay(60);
  mod.type('admin');
  await until(() => /still loading/.test(mod.said()), 'the message');
  assert.equal(mod.focused, false);
  mod.page.post('ready', {});
  await until(() => mod.open && mod.focused, 'the panel opens by itself');
  await w.finish();
});

test('200 players: every page stays small and quick, and a closed panel costs nothing', async () => {
  const t = await crew(['owner'], []);
  const { w, owner } = t;
  w.admin.run(`for i = 20, 219 do
    local name = ('Player with a very long name number %d %s'):format(i, ('x'):rep(20))
    People.online[i] = { src = i, was = i, name = cleanText(name, 64), account = ('license:%040x'):format(i), identity = ('license:%040x'):format(i), character = 'Alexandria Montgomery-Featherstone the Third', stateId = 'AB' .. i, group = 'Los Santos Police Department', groups = {}, warnings = i % 4, fresh = i % 3, isNew = i % 7 == 0, joinedAt = nowMs(), firstAt = nowMs() }
  end`);
  const natural = w.natives.GetPlayerPing;
  w.natives.GetPlayerPing = (id) => (Number(id) >= 20 ? 60 : natural(id));
  const from = Date.now();
  const [players, dashboard, session] = await Promise.all([owner.read('players'), owner.read('dashboard'), owner.read('session')]);
  assert.ok(Date.now() - from < 2500, `${Date.now() - from} ms`);
  assert.deepEqual([players.length, session.server.online], [201, 201]);
  assert.ok(JSON.stringify(players).length < 90_000, `${JSON.stringify(players).length} characters`);
  assert.ok(dashboard.attention.length <= 12, 'only the most urgent players are listed');
  const latent = w.toClients.filter((e) => e.name === 'dev_admin:data').length;
  assert.ok(latent >= 3);

  const live = owner.page.watch('players');
  await until(() => live.value, 'live data');
  const first = live.updates;
  for (let i = 0; i < 4; i++) { w.server.advance(3100); await delay(60); }
  assert.equal(live.updates, first, 'unchanged data is not sent again');
  live.stop();
  owner.page.move('closed', false);
  await until(() => !w.lua('Live.watching(5)'), 'nobody watches');
  await quiet(w, 200);
  const counted = {};
  for (const [name, fn] of Object.entries(w.natives)) w.natives[name] = (...a) => { counted[name] = (counted[name] ?? 0) + 1; return fn(...a); };
  const statements = w.toClients.length;
  await delay(1000);
  const work = Object.entries(counted).filter(([name]) => !/print|Trigger/.test(name)).reduce((sum, [, x]) => sum + x, 0);
  assert.ok(work < 20, `idle work in one second: ${JSON.stringify(counted)}`);
  assert.equal(w.toClients.length, statements);
  w.admin.run('for i = 20, 219 do People.online[i] = nil end');
  await w.finish();
});
