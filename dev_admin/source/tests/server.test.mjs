import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crew, done, far, place, quiet, said } from './fake/crew.mjs';
import { delay, ID, until } from './fake/world.mjs';

const filter = (more = {}) => JSON.stringify({ text: '', kind: 'all', by: '', days: 0, rows: 50, ...more });
const report = async (w, src, category, description, involved) => {
  w.server.fire('dev_discord:report:create', [{ category, description, ...(involved ? { involved } : {}) }], src);
  const text = () => w.server.ask('getReports', 1, { status: 'open' });
  let found;
  await until(async () => { found = (await text()).data?.find((r) => r.description === description); return found; }, 'the report');
  return found.id;
};

test('reports: alert, claim with one key, answer, resolve, reopen, and a warning when someone else has it', async () => {
  const t = await crew(['helper', 'moderator'], ['Player', 'Second']);
  const { w, helper, moderator: mod, players: [player, second] } = t;
  helper.page.move('closed', false);
  place(w, 11, { x: 2500, y: 600, z: 30, h: 0, bucket: 0 });
  assert.deepEqual(await mod.read('reports'), []);
  const id = await report(w, 11, 'Bug', 'The door at the station is stuck', 'Second (12)');
  await until(() => helper.page.alerts.some((a) => a.report === id) && mod.page.alerts.some((a) => a.report === id), 'the alert for everybody on duty');
  const alert = helper.page.alerts.find((a) => a.report === id);
  assert.deepEqual([alert.kind, alert.title, alert.text, alert.player], ['report', `New report ${id}`, 'Player: Bug', 11]);
  assert.ok(!player.page.alerts.some((a) => a.kind === 'report'));
  const session = await mod.read('session');
  assert.deepEqual([session.openReports, session.notices[0].report], [1, id]);
  assert.equal((await mod.read('players')).find((p) => p.id === 11).report, id);

  helper.pressKey('F9');
  await until(() => helper.page.alerts.some((a) => a.id === 'claimed'), 'the answer');
  assert.deepEqual(helper.page.alerts.find((a) => a.id === 'claimed').text, 'You are next to the player who sent it.');
  assert.ok(far(w.game.where(1), w.game.where(11)) < 2 && !helper.page.alerts.some((a) => a.id === `r${id}`));
  let mine = await helper.read('report', id), theirs = await mod.read('report', id);
  assert.deepEqual([mine.status, mine.claimedByMe, theirs.claimedBy, theirs.claimedByMe], ['claimed', true, 'Hel', false]);
  assert.deepEqual([mine.reporter.id, mine.involved.map((p) => p.name), mine.involvedText], [11, ['Second'], 'Second (12)']);
  assert.equal((await mod.do('report.claim', { id })).ok, false, 'two people cannot have it');
  assert.ok(!mod.page.alerts.some((a) => a.id === `r${id}`), 'the alert is gone for the others too');
  mod.pressKey('F9');
  await quiet(w);
  assert.ok(!mod.page.alerts.some((a) => a.id === 'claimed'), 'and the key no longer points at it');

  assert.equal(await said(helper.do('report.reply', { id, text: 'On my way, wait there' })), 'yes: Sent.');
  assert.equal(await said(helper.do('report.reply', { id, text: ' ' })), 'no: Write a longer message.');
  assert.equal(await said(helper.do('report.resolve', { id, text: 'Opened the door' })), `yes: Report ${id} is resolved.`);
  mine = await helper.read('report', id);
  assert.deepEqual([mine.status, mine.resolution, mine.messages.some((m) => m.from === 'staff' && m.text === 'On my way, wait there')], ['resolved', 'Opened the door', true]);
  assert.equal((await helper.read('session')).openReports, 0);
  assert.equal(await said(helper.do('report.reopen', { id })), `yes: Report ${id} is open again.`);
  assert.deepEqual((await helper.read('player', 11)).reports.map((r) => r.id), [id]);
  assert.deepEqual((await helper.read('player', 12)).reports.map((r) => r.id), [id], 'also for the player who was named');
  assert.deepEqual(done(w, 'resolved').map((h) => [h.actor_name, h.target_name, h.kind, h.reason]), [['Hel', `report ${id}`, 'reports', 'Opened the door']]);
  assert.equal((await helper.read('report', 4242)).reason, 'gone');

  await helper.do('duty.set', { on: false });
  const before = helper.page.alerts.length;
  await report(w, 12, 'Bug', 'Another thing is broken here');
  await until(() => mod.page.alerts.some((a) => a.kind === 'report'), 'the alert');
  assert.ok(!helper.page.alerts.slice(before).some((a) => a.kind === 'report'), 'nobody is disturbed off duty');
  mod.page.move('closed', false);
  await delay(40);
  mod.lua.run("assert(__own('openReports') == true)");
  await until(() => mod.open && mod.page.place?.page === 'reports', 'the reports page of the panel');
  second.lua.run("assert(__own('openReports') == false)");
  assert.equal(second.open, false);
  await w.finish();
});

test('items: capacity, names, slots and amounts are checked, and the log knows before and after', async () => {
  const t = await crew(['admin', 'senior_admin'], ['Player']);
  const { w, admin, senior_admin: senior } = t;
  const give = (c, more) => said(c.do('inventory.give', { id: 11, item: 'water', count: 2, reason: 'Event prize', ...more }));
  const list = await admin.read('items');
  assert.deepEqual(list.map((i) => i.label), ['Bandage', 'Money', 'Pistol', 'Water']);
  assert.deepEqual(list.slice(0, 2).map((i) => i.image), ['nui://ox_inventory/web/images/burger_chicken.png', 'nui://ox_inventory/web/images/money.png']);
  assert.equal(await give(admin), 'yes: Player got 2 Water.');
  assert.match(await give(admin, { count: 100 }), /no: Player can't carry 100 Water/);
  assert.match(await give(admin, { count: 0 }), /no: The amount must be between 1/);
  assert.match(await give(admin, { item: 'nothing' }), /no: This item does not exist/);
  assert.match(await give(admin, { reason: 'x' }), /no: Write a reason/);
  const entry = done(w, 'gave 2 Water to')[0];
  assert.deepEqual([entry.before_value, entry.after_value, entry.reason, entry.target_name, entry.kind], ['3 Water', '5 Water', 'Event prize', 'Player', 'items']);

  const take = (more) => said(admin.do('inventory.take', { id: 11, slot: 1, item: 'water', count: 1, reason: 'Duplicated', ...more }));
  assert.equal(await take({ count: 4 }), 'yes: Took 4 Water from Player.');
  assert.match(await take({ count: 9 }), /no: Player no longer has that many/);
  assert.match(await take({ item: 'money' }), /no: That item is no longer in this slot/);
  assert.match(await take({ slot: 7 }), /no: That item is no longer in this slot/);
  assert.match(await said(admin.do('inventory.give', { id: 4, item: 'water', count: 1, reason: 'Because' })), /no: You can't change the inventory of a higher rank/);

  const bag = w.game.bags.get(11);
  bag.items[2] = { slot: 2, name: 'WEAPON_PISTOL', label: 'Pistol', count: 1, weight: 1130, metadata: { serial: 'AB12', ammo: 7, locked: true, description: '<b>x</b>' } };
  assert.equal((await admin.read('player', 11)).inventory.items[1].info, 'Serial AB12, 7 rounds, <b>x</b>');
  assert.match(await said(senior.do('inventory.clear', { id: 11, reason: 'Duplicated' })), /no: Some items are still there/);
  bag.items[2].metadata.locked = false;
  bag.items[1] = { slot: 1, name: 'money', label: 'Money', count: 90, weight: 0, metadata: {} };
  assert.equal(await said(senior.do('inventory.clear', { id: 11, reason: 'Duplicated' })), 'yes: The inventory of Player is empty.');
  assert.equal(done(w, 'cleared the inventory of')[0].before_value, '90 money, 1 WEAPON_PISTOL');
  assert.match(await said(senior.do('inventory.clear', { id: 11, reason: 'Once more' })), /no: It is already empty/);

  w.server.resources.ox_inventory = 'stopped';
  assert.match(await give(admin), /no: ox_inventory is not running/);
  assert.deepEqual((await admin.read('player', 11)).inventory.items, []);
  w.server.resources.ox_inventory = 'started';
  await w.finish();
});

test('vehicles: spawn, repair, flip, delete and find the owner, and owned ones go to the impound', async () => {
  const t = await crew(['admin'], ['Player']);
  const { w, admin } = t;
  const { db } = w.database;
  db.prepare('INSERT INTO characters VALUES (?, ?, ?)').run(111, 'AB1011', 'Alex Player');
  db.prepare('INSERT INTO characters VALUES (?, ?, ?)').run(500, 'ZZ0500', 'Morgan Somewhere');
  const add = db.prepare('INSERT INTO vehicles VALUES (?, ?, ?, ?, ?, ?)');
  add.run(1, 'OWNED 1', 'VIN1', 111, 'sultan', null);
  add.run(2, 'PARKED2', 'VIN2', 111, 'bati', 'legion_square');
  add.run(3, 'FAR 003', 'VIN3', 500, 'buzzard', 'impound');
  add.run(4, 'LOST 04', 'VIN4', 111, 'bati', null);
  place(w, 3, { x: 100, y: 100, z: 30, h: 0, bucket: 6 });

  assert.deepEqual((await admin.read('models')).map((m) => [m.name, m.label, m.kind]), [['sultan', 'Karin Sultan', 'Sedan'], ['buzzard', 'Nagasaki Buzzard', 'Helicopter'], ['bati', 'Pegassi Bati 801', 'Motorcycle']]);
  assert.equal(await said(admin.do('car.spawn', { model: 'sultan' })), 'yes: The Karin Sultan is in front of you.');
  let cars = await admin.read('cars');
  assert.deepEqual([cars.length, cars[0].model, cars[0].distance, cars[0].driver, cars[0].body, cars[0].engine], [1, 'Sultan', 5, undefined, 100, 100]);
  assert.match(await said(admin.do('car.spawn', { model: 'armytrailer' })), /no: ox_core does not know this model/);
  w.game.noCars = true;
  assert.match(await said(admin.do('car.spawn', { model: 'bati' })), /no: ox_core could not create the vehicle/);

  const owned = w.game.car('sultan', { x: 110, y: 100, z: 30, bucket: 6 }, { plate: 'OWNED 1', vin: 'VIN1', dbId: 1, charId: 111 });
  Object.assign(owned.now, { engine: 120, body: 300 });
  w.game.car('sultan', { x: 104, y: 100, z: 30, bucket: 0 }, { plate: 'OTHER' });
  const distant = w.game.car('sultan', { x: 400, y: 100, z: 30, bucket: 6 });
  w.game.sit(11, owned);
  await quiet(w);
  cars = await admin.read('cars');
  const row = cars.find((c) => c.plate === 'OWNED 1');
  assert.deepEqual([cars.length, row.owner, row.driver, row.engine, row.body], [2, 'Alex Player', 'Player', 12, 30]);
  assert.equal(await said(admin.do('car.do', { id: row.net, action: 'repair' })), 'yes: The Sultan is repaired.');
  assert.equal(owned.now.engine, 1000);
  assert.equal(await said(admin.do('car.do', { id: row.net, action: 'flip' })), 'yes: The Sultan is on its wheels.');
  assert.ok(owned.flags.upright);
  assert.match(await said(admin.do('car.do', { id: distant.net, action: 'delete' })), /no: That vehicle is too far away/);
  assert.match(await said(admin.do('car.do', { id: w.game.ped(11).net, action: 'delete' })), /no: That vehicle is no longer here/, 'a person is not a vehicle');

  const profile = await admin.read('player', 11);
  assert.equal(profile.driving, 'Sultan, OWNED 1');
  assert.deepEqual(profile.vehicles.splice(2).map((v) => [v.plate, v.place, v.out]), [['LOST 04', '', false]]);
  db.prepare('DELETE FROM vehicles WHERE id = 4').run();
  assert.deepEqual(profile.vehicles.map((v) => [v.plate, v.model, v.place, v.out]), [['OWNED 1', 'Sultan', 'Vespucci Blvd, Vespucci Canals', true], ['PARKED2', 'Bati 801', 'legion_square', false]]);
  assert.equal(await said(admin.do('car.do', { id: row.net, action: 'delete' })), 'yes: The Sultan is gone.');
  assert.equal(db.prepare('SELECT stored FROM vehicles WHERE id = 1').get().stored, 'impound');
  assert.equal(done(w, 'deleted')[0].after_value, 'In the impound');
  assert.equal(w.game.ped(11).inside, 0);

  assert.deepEqual((await admin.read('owner', 'morgan')).map((o) => [o.plate, o.owner, o.online, o.stored]), [['FAR 003', 'Morgan Somewhere', undefined, 'the impound']]);
  assert.deepEqual((await admin.read('owner', 'ab1011')).map((o) => [o.plate, o.online]), [['PARKED2', 11], ['OWNED 1', 11]]);
  assert.deepEqual(await admin.read('owner', "' OR 1=1 --"), []);
  assert.deepEqual(await admin.read('owner', '%'), []);
  const stuck = w.game.car('sultan', { x: 101, y: 100, z: 30, bucket: 6 });
  w.game.stuck.add(stuck.id);
  const answer = admin.do('car.do', { id: stuck.net, action: 'delete' });
  for (let i = 0; i < 6; i++) { await delay(40); w.server.advance(600); }
  assert.match(await said(answer), /no: The Sultan could not be removed/);
  w.server.resources.ox_core = 'stopped';
  assert.match(await said(admin.do('car.spawn', { model: 'sultan' })), /no: ox_core is not running/);
  w.server.resources.ox_core = 'started';
  await w.finish();
});

test('world: time and weather for everybody, never against vMenu, announcements and a cleanup that spares players', async () => {
  const t = await crew(['senior_admin'], ['Player']);
  const { w, senior_admin: senior, players: [player] } = t;
  let world = await senior.read('world');
  assert.deepEqual([world.hour, world.minute, world.weather], [13, 37, 'CLOUDS'], 'what the game shows, until somebody changes it');
  assert.equal(await said(senior.do('world.time', { hour: 22, minute: 5, paused: true })), 'yes: It is 22:05 for everybody, and the clock is stopped.');
  await until(() => player.time?.join() === '22,5' && senior.time?.join() === '22,5', 'the time in every game');
  assert.equal((await senior.do('world.time', { hour: 23, minute: 59, paused: false })).ok, true);
  w.server.advance(4000);
  await until(() => player.time?.join() === '0,1', 'the clock runs past midnight');
  assert.equal((await senior.do('world.weather', { weather: 'THUNDER' })).ok, true);
  w.server.advance(15_500);
  await until(() => player.weather === 'THUNDER', 'the weather');
  const late = await w.join(12, 'Late', null);
  w.server.advance(15_500);
  await until(() => late.weather === null || late.weather === 'THUNDER', 'the start');
  await until(() => { w.server.advance(500); return late.weather === 'THUNDER' && late.time; }, 'the same for people who join later');
  world = await senior.read('world');
  assert.deepEqual([world.weather, world.changed.by], ['THUNDER', 'Sen']);
  w.server.convars['vMenu.Enhanced.TimeOptions.Enabled'] = 'true';
  assert.match(await said(senior.do('world.time', { hour: 1, minute: 0, paused: false })), /no: vMenu controls the time and weather/);
  assert.match((await senior.read('session')).limits.world, /vMenu controls/);
  w.server.convars['vMenu.Enhanced.TimeOptions.Enabled'] = 'false';

  assert.equal(await said(senior.do('world.announce', { text: 'Restart in <b>10</b> minutes' })), 'yes: Everybody can see it.');
  await until(() => player.said().includes('Announcement: Restart in <b>10</b> minutes'), 'the announcement');

  place(w, 4, { x: 0, y: 0, z: 30, h: 0, bucket: 0 });
  place(w, 11, { x: 10, y: 0, z: 30, h: 0, bucket: 0 });
  const at = (x, bucket = 0) => ({ x, y: 0, z: 30, bucket });
  const used = w.game.car('sultan', at(10)), empty = w.game.car('sultan', at(20)), distant = w.game.car('sultan', at(90)), elsewhere = w.game.car('sultan', at(5, 3));
  w.game.sit(11, used);
  const mine = w.game.car('sultan', at(25), { plate: 'MINE 01', vin: 'VIN9', dbId: 9, charId: 111 }), traffic = w.game.car('sultan', at(70));
  traffic.seats[-1] = w.game.add(1, 'a_m_y_beach_01', at(70)).id;
  const ped = w.game.add(1, 'a_m_y_beach_01', at(12)), prop = w.game.add(3, 'prop_cone', at(13)), held = w.game.add(3, 'prop_phone', at(10), { attached: 5 });
  await quiet(w);
  const { near } = await senior.read('world');
  assert.deepEqual(near[1], { radius: 50, cars: 1, peds: 1, props: 1 });
  assert.equal(near[2].cars, 2, 'one with a driver from the city does not count as empty');
  assert.equal(await said(senior.do('world.cleanup', { radius: 50, cars: true, peds: true, props: true })), 'yes: The area is clean.');
  assert.deepEqual([used, empty, distant, elsewhere, ped, prop, held].map((e) => w.game.entities.has(e.id)), [true, false, true, true, false, false, true]);
  assert.ok(w.game.entities.has(mine.id) && w.game.entities.has(traffic.id), 'a vehicle that belongs to a player stays');
  assert.ok(w.game.ped(11) && w.game.ped(4) && w.game.ped(11).inside === used.id);
  assert.equal(done(w, 'cleaned up')[0].after_value, 'Removed 1 vehicle, 1 ped and 1 object');
  assert.match(await said(senior.do('world.cleanup', { radius: 50, cars: true, peds: true, props: true })), /no: There is nothing to clean up/);
  w.stopAdmin();
  assert.deepEqual([player.time, player.weather, Object.keys(w.game.state).length], [null, null, 0], 'the game has its own time and weather again');
  await w.finish();
});

test('resources: only Owners, never the protected ones, and what depends on them comes back too', async () => {
  const t = await crew(['owner']);
  const { w, owner } = t;
  Object.assign(w.server.resources, { phone: 'started', phone_app: 'started', garage: 'stopped', _cfx_internal: 'started' });
  Object.assign(w.game.meta, { phone: { description: 'A <b>phone</b>' }, phone_app: { dependency: ['phone', '/server:7290'] }, garage: {} });
  const list = await owner.read('resources');
  const row = (name) => list.find((r) => r.name === name);
  for (const name of ['oxmysql', 'ox_lib', 'ox_core', 'ox_inventory', 'dev_discord', 'dev_admin', 'monitor']) assert.ok(row(name).locked, name);
  assert.deepEqual([row('phone').locked, row('phone').neededBy, row('garage').state, row('_cfx_internal')], [undefined, ['phone_app'], 'stopped', undefined]);
  for (const name of ['oxmysql', 'ox_lib', 'ox_core', 'ox_inventory', 'dev_discord', 'dev_admin', 'monitor']) for (const action of ['stop', 'restart']) {
    const answer = await owner.do('resource.do', { name, action });
    w.server.advance(2000);
    assert.deepEqual([answer.ok, answer.reason], [false, 'denied'], `${action} ${name}`);
  }
  w.server.advance(11_000);
  assert.equal(await said(owner.do('resource.do', { name: 'garage', action: 'start' })), 'yes: garage was started.');
  assert.equal(await said(owner.do('resource.do', { name: 'garage', action: 'start' })), 'no: garage is already running.');
  assert.equal(await said(owner.do('resource.do', { name: 'phone', action: 'restart' })), 'yes: phone was restarted.');
  assert.deepEqual([w.server.resources.phone, w.server.resources.phone_app], ['started', 'started']);
  w.game.broken = 'phone_app';
  const answer = owner.do('resource.do', { name: 'phone', action: 'restart' });
  for (let i = 0; i < 24; i++) { await delay(40); w.server.advance(300); }
  assert.match(await said(answer), /no: phone_app did not come back/);
  assert.equal(w.history().filter((h) => h.action === 'restarted').map((h) => h.result).join(), 'done,failed');
  w.server.advance(11_000);
  assert.match(await said(owner.do('resource.do', { name: 'nothing', action: 'stop' })), /no: This resource does not exist/);
  assert.ok(Object.entries(w.server.resources).every(([name, state]) => state === 'started' || name === 'phone_app'));
  await w.finish();
});

test('logs: search and filters, a file that is safe to open, and nothing private in it', async () => {
  const t = await crew(['moderator', 'senior_admin'], ['=HYPERLINK("x")', 'Player']);
  const { w, moderator: mod, senior_admin: senior } = t;
  await mod.do('player.warn', { id: 11, reason: '=1+1' });
  await mod.do('player.message', { id: 12, text: 'Say "hello", please' });
  await senior.do('inventory.give', { id: 12, item: 'water', count: 1, reason: 'Event' });
  await mod.do('inventory.give', { id: 12, item: 'water', count: 1, reason: 'Event' });
  await quiet(w);
  const texts = async (more) => (await senior.read('logs', filter(more))).rows.map((r) => `${r.by} ${r.action} ${r.target ?? ''}`.trim());
  assert.deepEqual(await texts(), ['Mod tried to give an item to Player', 'Sen gave 1 Water to Player', 'Mod sent a message to Player', 'Mod warned =HYPERLINK("x")']);
  assert.deepEqual(await texts({ kind: 'items' }), ['Sen gave 1 Water to Player']);
  assert.deepEqual(await texts({ kind: 'refused' }), ['Mod tried to give an item to Player']);
  assert.equal((await texts({ by: 'Mod' })).length, 3);
  assert.deepEqual(await texts({ text: 'EVENT' }), ['Sen gave 1 Water to Player']);
  assert.deepEqual(await texts({ text: "' OR '1'='1" }), []);
  const page = await senior.read('logs', filter({ rows: 2 }));
  assert.deepEqual([page.rows.length, page.more, page.people], [2, true, ['Mod', 'Sen']]);
  assert.deepEqual([page.rows[1].targetId, page.rows[1].before, page.rows[1].after], [12, '3 Water', '4 Water']);

  const answer = await said(senior.do('logs.export', { filter: filter() }));
  assert.match(answer, /^yes: exports\/log-\d+-1\.csv is ready with 4 entries\.$/);
  const [text] = Object.values(w.game.files);
  const lines = text.trim().split('\r\n');
  assert.equal(lines.length, 5);
  assert.ok(text.startsWith('\uFEFFEntry,Date') && text.includes('"\'=1+1"') && text.includes('"\'=HYPERLINK(""x"")"') && text.includes('"Say ""hello"", please"'), text);
  assert.ok(!/license|discord:|\d{17}/.test(text));
  assert.equal(done(w, 'exported').length, 1);
  w.game.writes = false;
  w.server.advance(11_000);
  assert.match(await said(senior.do('logs.export', { filter: filter() })), /no: The file could not be written/);
  await w.finish();
});

test('dashboard, staff hours and people who left are right, and a restart loses no playtime', async () => {
  const t = await crew(['helper', 'owner'], ['Player']);
  const { w, helper, owner } = t;
  await report(w, 11, 'Bug', 'Nothing works any more here');
  await until(() => owner.page.alerts.some((a) => a.kind === 'report'), 'the alert');
  w.game.pings.set(11, 260);
  let board = await owner.read('dashboard');
  assert.deepEqual(board.attention.map((a) => a.title), ['Report 1 is not claimed', 'Player has a bad connection']);
  assert.deepEqual([board.onDuty, board.staff.map((s) => s.name).sort(), board.reports.length], [2, ['Boss', 'Hel'], 1]);
  assert.equal(board.history.at(-1).players, 3);
  await helper.do('report.claim', { id: 1 });
  await helper.do('report.resolve', { id: 1, text: 'Restarted it' });
  await quiet(w);
  board = await owner.read('dashboard');
  assert.ok(!board.attention.some((a) => a.report));
  assert.deepEqual(board.actions.map((a) => `${a.by} ${a.action}`), ['Hel resolved', 'Hel claimed']);

  await w.pass(4);
  const hours = async () => (await owner.read('staff', 7)).find((s) => s.rank === 'helper');
  assert.deepEqual([(await hours()).name, (await hours()).actions], ['helper', undefined], 'a different name in Discord is not guessed');
  w.guild.members.get(ID.helper).nick = '[Support] HEL | he/him';
  w.give(ID.helper, 'Helper');
  await until(async () => (await hours()).name.startsWith('[Support]'), 'the new name');
  const hel = await hours();
  assert.ok(hel.on && hel.since && hel.active >= 3 * 60_000 && hel.actions === 2 && hel.reports === 1 && hel.logName === 'Hel', JSON.stringify(hel));
  assert.ok(!/\d{17}/.test(JSON.stringify(await owner.read('staff', 30))));

  const before = (await owner.read('player', 11)).playtime;
  assert.ok(before >= 3 * 60_000);
  await w.restartAdmin();
  await owner.panel();
  await until(() => w.lua('People.ready'), 'the list of players');
  await until(async () => (await owner.read('player', 11)).playtime >= before, 'the playtime goes on');
  assert.equal(w.database.all('SELECT COUNT(*) AS n FROM dev_admin_sessions WHERE left_at = 0')[0].n, 3, 'the same visit, not a second one');
  w.leave(11);
  await quiet(w);
  const [gone] = await owner.read('people', '');
  const profile = await owner.read('player', gone.id);

  assert.ok(profile.leftAt > 0 && profile.playtime >= before && profile.identifiers.every((x) => !/license:/.test(x.masked)), JSON.stringify(profile));
  assert.deepEqual(profile.activity.slice(0, 2).map((a) => a.text), ['Left the server', 'Joined the server']);
  await w.finish();
});
