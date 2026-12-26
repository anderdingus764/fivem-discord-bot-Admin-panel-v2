import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crew, done, far, place, quiet, said, sameSpot } from './fake/crew.mjs';
import { delay, ID, until } from './fake/world.mjs';

const live = (c, action, more = {}) => c.do('player.live', { id: 11, action, ...more });
const normal = (w, src) => { const f = w.game.ped(src).flags; return f.visible !== false && !f.frozen && !f.safe && f.solid !== false && f.alpha === undefined; };

test('teleport, bring and return: right place, right dimension, and back to the first place', async () => {
  const t = await crew(['helper', 'moderator']);
  const { w, helper, moderator: mod } = t;
  const home = { x: 1234.5, y: -987.25, z: 41.5, h: 123, bucket: 7 };
  place(w, 11, home);
  place(w, 1, { x: 10, y: 20, z: 30, h: 0, bucket: 0 });
  assert.equal(await said(live(helper, 'teleport')), 'yes: You are next to Player.');
  assert.ok(far(w.game.where(1), home) < 2 && w.game.where(1).bucket === 7);

  assert.equal(await said(live(helper, 'return')), 'no: Nobody has brought them, so there is no place to return to.');
  place(w, 1, { x: 10, y: 20, z: 30, h: 0, bucket: 0 });
  assert.equal(await said(live(helper, 'bring')), 'yes: Player is next to you. Use Return to send them back.');
  assert.ok(far(w.game.where(11), w.game.where(1)) < 2 && w.game.where(11).bucket === 0);
  assert.equal((await helper.read('player', 11)).canReturn, true);
  place(w, 2, { x: 700, y: 700, z: 30, h: 0, bucket: 3 });
  assert.equal((await live(mod, 'bring')).ok, true);
  assert.ok(far(w.game.where(11), w.game.where(2)) < 2 && w.game.where(11).bucket === 3);
  assert.equal(await said(live(mod, 'return')), 'yes: Player is back where they were.');
  sameSpot(w.game.where(11), home, 'the place before the first bring');
  assert.ok(normal(w, 11));

  const car = w.game.car('sultan', { x: 1234.5, y: -987.25, z: 41.5, bucket: 7 });
  w.game.sit(11, car);
  assert.equal((await live(helper, 'bring')).ok, true);
  assert.equal(w.game.ped(11).inside, 0);
  assert.deepEqual(done(w, 'brought').map((h) => [h.actor_name, h.target_name, h.kind]), [['Hel', 'Player', 'players'], ['Mod', 'Player', 'players'], ['Hel', 'Player', 'players']]);
  assert.equal(await said(helper.do('player.live', { id: 1, action: 'teleport' })), "no: You can't do this to yourself.");
  await w.finish();
});

test('a player whose game does not answer is not reported as moved, and stays in their dimension', async () => {
  const t = await crew(['moderator']);
  const { w, moderator: mod, players: [player] } = t;
  place(w, 11, { x: 900, y: 900, z: 30, h: 5, bucket: 4 });
  const before = w.game.where(11);
  player.hangs = true;
  for (const [action, more] of [['bring', {}], ['freeze', { on: true }], ['heal', {}]]) {
    if (action === 'heal') w.game.ped(11).now.health = w.game.ped(11).sent.health = 120;
    const answer = live(mod, action, more);
    for (let i = 0; i < 12; i++) { w.server.advance(1000); await delay(30); }
    assert.equal(await said(answer), "no: Player's game did not answer. Check where they are before you try again.");
  }
  sameSpot(w.game.where(11), before, 'nothing moved');
  assert.equal(done(w, 'brought').length + done(w, 'froze').length + done(w, 'healed').length, 0);
  assert.equal((await mod.read('player', 11)).frozen, false);
  const answer = live(mod, 'bring');
  await delay(60);
  w.leave(11);
  w.server.advance(9000);
  assert.equal((await answer).ok, false);
  assert.match((await live(mod, 'bring')).text, /Player has left the server\. Nothing was changed/);
  await w.finish();
});

test('heal and revive say only what really happened', async () => {
  const t = await crew(['moderator']);
  const { w, moderator: mod } = t;
  const set = (health) => { w.game.ped(11).now.health = w.game.ped(11).sent.health = health; };
  set(130);
  assert.equal(await said(live(mod, 'heal')), 'yes: Player has full health.');
  assert.deepEqual([w.game.ped(11).now.health, done(w, 'healed')[0].before_value], [200, '30 % health']);
  set(130);
  w.game.heals = false;
  const blocked = live(mod, 'heal');
  for (let i = 0; i < 6; i++) { w.server.advance(500); await delay(30); }
  assert.match(await said(blocked), /no: The health of Player did not go up/);
  w.game.heals = true;

  assert.match(await said(live(mod, 'revive')), /no: ox_core has its own death system on/);
  w.server.convars['ox:deathSystem'] = '0';
  assert.equal(await said(live(mod, 'revive')), 'no: Player is not down.');
  w.game.dead.add(11);
  set(0);
  assert.match(await said(live(mod, 'heal')), /no: Player is down/);
  assert.equal((await mod.read('player', 11)).dead, true);
  assert.equal(await said(live(mod, 'revive')), 'yes: Player was revived.');
  assert.equal(w.game.dead.size, 0);
  assert.equal(done(w, 'healed').length + done(w, 'revived').length, 2);
  await w.finish();
});

test('spectate brings staff back to the exact place and dimension: by hand, after switching, and when the target leaves', async () => {
  const t = await crew(['moderator'], ['Player', 'Second', 'Third']);
  const { w, moderator: mod } = t;
  const home = { x: 512.5, y: -300.25, z: 30, h: 271, bucket: 2 };
  place(w, 2, home);
  for (const [src, bucket] of [[11, 0], [12, 5], [13, 0]]) place(w, src, { x: src * 300, y: 900, z: 30, h: 0, bucket });
  assert.equal(await said(live(mod, 'spectate')), 'yes: You are spectating Player.');
  assert.deepEqual([mod.watching, w.game.where(2).bucket, mod.page.screen.watching.name, mod.page.screen.watching.place], [11, 0, 'Player', 'Vespucci Blvd, Vespucci Canals']);
  assert.ok(w.game.ped(2).flags.visible === false && w.game.ped(2).flags.safe && w.game.ped(2).flags.solid === false && w.game.where(2).z < 30, 'hidden, safe and below the target');
  assert.match(await said(live(mod, 'bring')), /no: Stop spectating first/);
  assert.match(await said(mod.do('tool.set', { tool: 'noclip', on: true })), /no: Stop spectating first/);
  assert.match(await said(live(mod, 'teleport')), /yes/);
  assert.equal(mod.watching, null);
  assert.ok(far(w.game.where(2), w.game.where(11)) < 2, 'going there ends spectating');

  place(w, 2, home);
  await quiet(w);
  assert.equal((await live(mod, 'spectate')).ok, true);
  mod.page.move('closed', false);
  await delay(40);
  mod.taps.add(175);
  await until(() => mod.watching === 12 && w.game.where(2).bucket === 5, 'the next player in the other dimension');
  mod.taps.add(174);
  await until(() => mod.watching === 11 && w.game.where(2).bucket === 0, 'the one before');
  mod.taps.add(194);
  await until(() => mod.watching === null && normal(w, 2), 'the end');
  sameSpot(w.game.where(2), home, 'after Backspace');
  await until(() => w.game.kvp.size === 0 && !mod.page.screen.watching, 'nothing is owed');

  assert.equal((await mod.do('player.live', { id: 12, action: 'spectate' })).ok, true);
  w.leave(12);
  await until(() => /Second left the server\. You are back where you were/.test(mod.said()), 'the message');
  sameSpot(w.game.where(2), home, 'after the target left');
  assert.ok(normal(w, 2) && !mod.dark);
  assert.equal(done(w, 'spectated').length, 5);
  await w.finish();
});

test('spectate returns staff after a lost role, going off duty, a hanging game, and restarts', async () => {
  const t = await crew(['moderator', 'admin']);
  const { w, moderator: mod, admin } = t;
  const home = { x: 512.5, y: -300.25, z: 30, h: 90, bucket: 2 };
  const other = { x: -80, y: 77.75, z: 30, h: 12, bucket: 0 };
  place(w, 11, { x: 3300, y: 900, z: 30, h: 0, bucket: 9 });
  place(w, 2, home);
  place(w, 3, other);
  assert.equal((await live(mod, 'spectate')).ok, true);
  assert.equal((await live(admin, 'spectate')).ok, true);
  w.give(ID.mod);
  await until(() => mod.watching === null && normal(w, 2) && !mod.open, 'the end after the lost role');
  sameSpot(w.game.where(2), home, 'after the lost role');
  assert.equal((await admin.do('duty.set', { on: false })).ok, true);
  await until(() => admin.watching === null && normal(w, 3), 'the end after clocking off');
  sameSpot(w.game.where(3), other, 'after clocking off');

  await admin.do('duty.set', { on: true });
  assert.equal((await live(admin, 'spectate')).ok, true);
  admin.hangs = true;
  w.leave(11);
  for (let i = 0; i < 9; i++) { w.server.advance(1000); await delay(40); }
  assert.equal(w.game.kvp.size, 1, 'the old place is remembered');
  admin.hangs = false;
  for (let i = 0; i < 40 && !/You are back where you were/.test(admin.said()); i++) { w.server.advance(500); await delay(40); }
  sameSpot(w.game.where(3), other, 'after the game answered again');
  await until(() => w.game.kvp.size === 0 && normal(w, 3), 'nothing is owed');

  await w.join(12, 'Second', null);
  place(w, 12, { x: 3300, y: 900, z: 30, h: 0, bucket: 9 });
  await quiet(w);
  assert.equal((await admin.do('player.live', { id: 12, action: 'spectate' })).ok, true);
  await w.restartAdmin();
  await until(() => admin.watching === null && normal(w, 3) && !admin.dark, 'normal after the restart');
  sameSpot(w.game.where(3), other, 'after restarting dev_admin');
  await until(() => { w.server.advance(500); return w.game.kvp.size === 0; }, 'nothing is owed');

  await admin.panel();
  assert.equal((await admin.do('player.live', { id: 12, action: 'spectate' })).ok, true);
  w.leave(3);
  await quiet(w);
  assert.equal(w.game.kvp.size, 1);
  const back = await w.join(3, 'Ada', ID.admin);
  assert.ok(far(w.game.where(3), other) > 100);
  for (let i = 0; i < 40 && w.game.kvp.size; i++) { w.server.advance(500); await delay(40); }
  sameSpot(w.game.where(3), other, 'after losing the connection while spectating');
  assert.ok(back.lua);
  await w.finish();
});

test('spectate from a vehicle puts staff back into their seat', async () => {
  const t = await crew(['moderator']);
  const { w, moderator: mod } = t;
  const car = w.game.car('sultan', { x: 512.5, y: -300.25, z: 30, h: 0 });
  w.game.sit(2, car, 1);
  place(w, 11, { x: 3300, y: 900, z: 30, h: 0 });
  await quiet(w);
  assert.equal((await live(mod, 'spectate')).ok, true);
  assert.equal(w.game.ped(2).inside, 0);
  assert.equal(await said(live(mod, 'spectate', { on: false })), 'yes: You are back where you were.');
  assert.deepEqual([w.game.ped(2).inside, car.seats[1]], [car.id, w.game.ped(2).id]);
  await w.finish();
});

test('noclip, invisibility, god mode, names, blips, coordinates and inspector do their job and clean up', async () => {
  const t = await crew(['admin'], ['~r~Red <b>Name^1', 'Far away']);
  const { w, admin } = t;
  const flags = w.game.ped(3).flags;
  const tool = async (name, on = true) => assert.equal((await admin.do('tool.set', { tool: name, on })).ok, true, name);
  place(w, 3, { x: 100, y: 100, z: 60, h: 0 });
  place(w, 11, { x: 110, y: 100, z: 30, h: 0 });
  place(w, 12, { x: 5000, y: 100, z: 30, h: 0 });

  await tool('noclip');
  await until(() => flags.visible === false && flags.frozen && flags.solid === false && admin.safe && flags.alpha === 102, 'flying');
  admin.held.add(32);
  await until(() => w.game.where(3).y > 105, 'forward');
  admin.held.clear();
  const slow = w.game.where(3).y;
  admin.taps.add(15);
  await until(() => admin.page.screen.speed === 3, 'the wheel');
  w.server.advance(700);
  await until(() => w.lua('select(2, Tools.value(3))') === 3, 'the server knows the speed');
  admin.held.add(22);
  await until(() => w.game.where(3).z > 70, 'up');
  admin.held.clear();
  assert.equal(w.game.where(3).y, slow);
  await tool('noclip', false);
  await until(() => normal(w, 3) && !admin.safe && w.game.where(3).z === 31, 'standing on the ground again');

  const car = w.game.car('sultan', { x: 100, y: 105, z: 30 });
  w.game.sit(3, car);
  await tool('noclip');
  await until(() => car.flags.solid === false && car.flags.visible === false, 'flying with the vehicle');
  await tool('noclip', false);
  await until(() => car.flags.solid === true && car.flags.visible === true && !car.flags.frozen && normal(w, 3), 'the vehicle is normal');
  w.game.leaveCar(w.game.ped(3));

  await tool('invisible');
  await until(() => flags.visible === false && !flags.safe && !flags.frozen, 'only invisible');
  await tool('godmode');
  await until(() => admin.safe && flags.safe, 'safe');
  await tool('names');
  await until(() => [...admin.written].some((x) => /^11 {2}rRed bName/.test(x)), 'the name without colour codes');
  assert.ok(![...admin.written].some((x) => /[~<>^]|Far away/.test(x)), JSON.stringify([...admin.written]));
  await tool('blips');
  await until(() => admin.blips.size === 1, 'one player near enough');
  w.leave(11);
  w.server.advance(1100);
  await until(() => admin.blips.size === 0, 'no blip without a player');
  await tool('coords');
  await until(() => admin.page.screen.spot?.x === w.game.where(3).x, 'the coordinates');
  await tool('inspect');
  admin.lookingAt = car.id;
  await until(() => admin.page.screen.spot?.entity?.model === 'sultan' && admin.page.screen.spot.entity.kind === 'Vehicle', 'the vehicle in front');
  assert.deepEqual((await admin.read('session')).tools.on, ['invisible', 'godmode', 'names', 'blips', 'coords', 'inspect']);
  assert.deepEqual(done(w, 'turned on invisibility').length + done(w, 'turned on god mode').length + done(w, 'turned on noclip').length, 4);

  w.stopAdmin();
  assert.ok(normal(w, 3) && !admin.safe && admin.blips.size === 0, 'stopping dev_admin ends every tool');
  await w.finish();
});

test('frozen players know it and are let go when the staff member leaves', async () => {
  const t = await crew(['moderator', 'admin']);
  const { w, moderator: mod, admin, players: [player] } = t;
  assert.equal(await said(live(mod, 'freeze', { on: true })), 'yes: Player is frozen and has been told why.');
  assert.ok(w.game.ped(11).flags.frozen && player.page.screen.frozen === true && player.blocked);
  assert.equal((await admin.read('players')).find((p) => p.id === 11).frozen, true);
  assert.equal(await said(live(admin, 'freeze', { on: false })), 'yes: Player can move again.');
  assert.ok(!w.game.ped(11).flags.frozen && player.page.screen.frozen === false);
  assert.equal((await live(mod, 'freeze', { on: true })).ok, true);
  w.leave(2);
  await until(() => !w.game.ped(11).flags.frozen && player.page.screen.frozen === false, 'free again');
  assert.equal((await live(admin, 'freeze', { on: true })).ok, true);
  w.stopAdmin();
  assert.ok(!w.game.ped(11).flags.frozen, 'stopping dev_admin lets everybody go');
  await w.finish();
});

test('messages, notes and warnings: the player must confirm, and players who left see it when they are back', async () => {
  const t = await crew(['moderator']);
  const { w, moderator: mod, players: [player] } = t;
  assert.equal(await said(mod.do('player.message', { id: 11, text: '  Please <b>stop</b> ^1now  ' })), 'yes: Player got your message.');
  await until(() => player.said().includes('Message from Mod: Please <b>stop</b> now'), 'the message as plain text');
  assert.equal(await said(mod.do('player.message', { id: 11, text: ' ' })), 'no: Write a longer message.');
  assert.equal(await said(mod.do('player.note', { id: 11, text: 'Talked to them' })), 'yes: Note saved.');
  assert.equal(await said(mod.do('player.warn', { id: 11, reason: 'ab' })), 'no: Write a reason of at least 3 letters.');

  assert.equal(await said(mod.do('player.warn', { id: 11, reason: 'Driving into people' })), 'yes: Player was warned.');
  assert.equal((await mod.do('player.warn', { id: 11, reason: 'Second one' })).ok, true);
  await until(() => player.page.screen.warned, 'the warning');
  assert.deepEqual(player.page.screen.warned, { by: 'Mod', reason: 'Driving into people', holding: false });
  const state = () => w.bans().map((b) => b.state);
  player.held.add(22);
  await until(() => player.page.screen.warned.holding, 'the bar');
  player.held.clear();
  await until(() => !player.page.screen.warned.holding, 'let go too early');
  assert.deepEqual(state(), ['open', 'open']);
  player.held.add(22);
  await until(() => player.page.screen.warned.reason === 'Second one', 'the next one');
  await until(() => player.page.screen.warned === false, 'both confirmed');
  player.held.clear();
  await until(() => state().every((s) => s === 'done'), 'written down');
  const profile = await mod.read('player', 11);
  assert.deepEqual([profile.warnings, profile.punishments.length, profile.punishments[0].reason, profile.notes[0].text], [2, 2, 'Second one', 'Talked to them']);

  w.leave(11);
  await quiet(w);
  const [gone] = await mod.read('people', 'play');
  assert.ok(gone.id < 0 && gone.warnings === 2 && gone.name === 'Player');
  assert.equal(await said(mod.do('player.warn', { id: gone.id, reason: 'Left during a talk' })), 'yes: Player was warned and sees it when they join again.');
  assert.match((await mod.do('player.kick', { id: gone.id, reason: 'Because' })).text, /already left/);
  assert.equal((await mod.read('player', gone.id)).punishments.length, 3);
  const back = await w.join(11, 'Player', null);
  await delay(60);
  w.server.advance(5100);
  await until(() => back.page.screen.warned?.reason === 'Left during a talk', 'the warning after joining');
  assert.ok(back.blocked && !back.focused);
  await w.finish();
});

test('kick and ban from the panel, and only on lower ranks', async () => {
  const t = await crew(['helper', 'moderator', 'admin', 'senior_admin'], ['Player', 'Second']);
  const { w, helper, moderator: mod, admin, senior_admin: senior } = t;
  for (const [c, id, action] of [[helper, 2, 'bring'], [mod, 3, 'freeze'], [mod, 2, 'freeze'], [helper, 4, 'bring']]) {
    const answer = await c.do('player.live', { id, action, ...(action === 'freeze' ? { on: true } : {}) });
    assert.deepEqual([answer.ok, answer.reason], [false, 'denied'], `${c.src} on ${id}: ${answer.text}`);
  }
  for (const [c, id] of [[mod, 3], [mod, 2], [admin, 4]]) for (const [name, args] of [['player.warn', { id, reason: 'Because' }], ['player.kick', { id, reason: 'Because' }]]) {
    const answer = await c.do(name, args);
    assert.deepEqual([answer.ok, answer.reason], [false, 'denied'], `${c.src} ${name} ${id}: ${answer.text}`);
  }
  assert.equal((await mod.do('player.live', { id: 1, action: 'bring' })).ok, true, 'lower ranks can be helped');
  assert.match((await admin.do('player.ban', { id: 11, reason: 'Cheating', seconds: undefined })).text, /Your role can't ban permanently/);
  assert.ok(w.dropped.length === 0 && ['1', '2', '3', '4', '11', '12'].every((id) => w.server.players.has(id)));

  assert.equal(await said(mod.do('player.kick', { id: 12, reason: 'Calm down <please>' })), 'yes: Second was kicked.');
  assert.equal(w.dropped[0].text, 'You were kicked.\nReason: Calm down please\nYou can join again.');
  await quiet(w);
  const banned = await admin.do('player.ban', { id: 11, reason: 'Cheating', seconds: 7200 });
  assert.match(await said(banned), /yes: Player is banned until .* Case B\d+\./);
  await until(() => !w.server.players.has('11'), 'gone');
  const [second] = await senior.read('people', 'second');
  assert.match(await said(senior.do('player.ban', { id: second.id, reason: 'Same as before' })), /yes: Second is banned permanent/);
  const rows = await senior.read('punishments', '');
  assert.deepEqual(rows.map((r) => [r.kind, r.player.name, r.state, r.by]), [['ban', 'Second', 'active', 'Sen'], ['ban', 'Player', 'active', 'Ada'], ['kick', 'Second', 'done', 'Mod']]);
  assert.deepEqual((await senior.read('punishments', 'CHEAT')).length, 1);
  const lifted = await senior.do('punishment.lift', { id: rows[0].id, reason: 'Wrong person' });
  assert.match(await said(lifted), /yes: Second can join again/);
  assert.deepEqual((await senior.read('punishments', ''))[0].lifted.by, 'Sen');
  assert.equal((await senior.read('people', '')).find((p) => p.name === 'Player').bans, 1);

  await admin.do('tool.set', { tool: 'godmode', on: true });
  w.leave(3);
  await quiet(w);
  const gone = (await mod.read('people', 'ada'))[0];
  assert.match(await said(mod.do('player.warn', { id: gone.id, reason: 'Because' })), /no: This person was last seen here with your rank or a higher one/);
  await w.finish();
});
