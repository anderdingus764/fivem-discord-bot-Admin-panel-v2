import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERMS } from './fake/discord.mjs';
import { delay, until } from './fake/server.mjs';
import { finish, finished, ID, online, ready } from './fake/world.mjs';

const has = (w, id, name) => w.guild.members.get(id).roles.includes(w.discord.role(w.guild, name).id);
const cid = (message, action) => message.components.flatMap((r) => r.components).find((c) => c.custom_id?.includes(`:${action}:`))?.custom_id;

test('staff ranks: nobody can go above their own level, and nobody can promote themselves', async () => {
  const w = await ready();
  const { discord, guild, database } = w;
  const run = (actor, sub, options) => discord.command(guild, actor, 'staff', sub, { reason: 'testing', ...options });

  for (const sub of ['promote', 'demote', 'remove']) assert.match((await run(ID.mod, sub, { user: ID.mod })).text, /do not have permission/);
  assert.match((await run(ID.admin, 'promote', { user: ID.admin })).text, /cannot change your own rank/);
  assert.match((await run(ID.admin, 'add', { user: ID.other, rank: 'admin' })).text, /your own rank or a higher/);
  assert.match((await run(ID.admin, 'demote', { user: ID.senior })).text, /equal or higher rank/);
  assert.match((await run(ID.admin, 'remove', { user: ID.admin2 })).text, /equal or higher rank/);
  assert.match((await run(ID.senior, 'add', { user: ID.other, rank: 'owner' })).text, /Only the owner of the Discord server/);
  assert.match((await run(ID.senior, 'remove', { user: ID.owner })).text, /always keeps the Owner role/);
  assert.match((await run(ID.cop, 'add', { user: ID.other, rank: 'helper' })).text, /do not have permission/);
  assert.match((await run(ID.owner, 'add', { user: '599999999999999999', rank: 'helper' })).text, /not in this Discord server/);
  assert.match((await run(ID.owner, 'add', { user: ID.other, rank: 'emperor' })).text, /does not exist/);

  const added = await run(ID.admin, 'add', { user: ID.other, rank: 'helper' });
  assert.match(added.text, /none to \*\*Helper/);
  assert.equal(added.ephemeral, true);
  assert.ok(has(w, ID.other, 'Helper'));
  await run(ID.admin, 'promote', { user: ID.other });
  assert.ok(has(w, ID.other, 'Moderator') && !has(w, ID.other, 'Helper'));

  const ask = await run(ID.senior, 'promote', { user: ID.other });
  assert.match(ask.text, /Please confirm/);
  assert.ok(!has(w, ID.other, 'Admin'));
  const confirm = cid(ask.last, 'confirm');
  assert.match((await discord.button(guild, ID.admin, confirm)).text, /Only the person who started this/);
  const [one, two] = await Promise.all([discord.button(guild, ID.senior, confirm), discord.button(guild, ID.senior, confirm)]);
  assert.equal([one, two].filter((r) => /Rank changed/.test(r.text)).length, 1, 'a double click counts once');
  assert.ok(has(w, ID.other, 'Admin') && !has(w, ID.other, 'Moderator'));
  await until(() => discord.dms.some((d) => d.to === ID.owner && /High rank granted/.test(d.content)), 'the owner alert');

  w.server.advance(11_000);
  await run(ID.senior, 'demote', { user: ID.other });
  assert.match((await discord.button(guild, ID.senior, confirm)).text, /has expired/);
  assert.ok(!has(w, ID.other, 'Admin'));

  const late = await run(ID.senior, 'add', { user: ID.helper, rank: 'admin' });
  w.give(ID.senior);
  await delay(50);
  assert.match((await discord.button(guild, ID.senior, cid(late.last, 'confirm'))).text, /do not have permission/);
  assert.ok(!has(w, ID.helper, 'Admin'));

  const log = database.all("SELECT * FROM dev_discord_audit_log WHERE action = 'Staff rank set' ORDER BY id");
  assert.equal(log.length, 4);
  assert.deepEqual([log[0].actor_id, log[0].target_id, log[0].before_value, log[0].after_value, log[0].reason], [ID.admin, ID.other, 'none', 'Helper', 'testing']);
  await until(() => discord.messagesIn(guild, 'permission-log').some((m) => m.embeds.some((e) => /Attempt denied/.test(JSON.stringify(e)))), 'denied attempts in the log');
  await finish(w);
});

test('a rank does not change when it cannot be written to the audit log', async () => {
  const w = await ready();
  w.database.failOn = /INSERT INTO dev_discord_audit_log/;
  const r = await w.discord.command(w.guild, ID.owner, 'staff', 'add', { user: ID.other, rank: 'helper', reason: 'testing' });
  assert.match(r.text, /Something went wrong.*reference/);
  assert.ok(!has(w, ID.other, 'Helper'));
  await finish(w);
});

test('verification, help, lookup, announce, duty and the permission check', async () => {
  const w = await ready();
  const { discord, guild, server, database } = w;
  const run = (actor, name, sub, options) => discord.command(guild, actor, name, sub, options);

  discord.addMember(guild, '500000000000000050', 'newbie');
  await until(() => has(w, '500000000000000050', 'Unverified'), 'the Unverified role');
  const button = discord.messagesIn(guild, 'verify')[0].components[0].components[0].custom_id;
  await discord.button(guild, '500000000000000050', button);
  assert.ok(has(w, '500000000000000050', 'Verified Member') && !has(w, '500000000000000050', 'Unverified'));

  const helpMember = (await run(ID.member, 'help')).text;
  const helpOwner = (await run(ID.owner, 'help')).text;
  assert.ok(!/staff add|setup|lookup|\/reports/.test(helpMember) && /server status/.test(helpMember));
  assert.ok(/staff add/.test(helpOwner) && /\/setup/.test(helpOwner));

  server.join(7, '^1Evil**[x](http://a)', ID.other);
  server.load(7);
  server.join(8, 'Hel', ID.helper);
  server.join(9, 'Adam', ID.admin);
  await until(() => server.groupsOf(8).length && server.groupsOf(9).length, 'access');
  assert.match((await run(ID.helper, 'player', 'lookup', { player: '7' })).text, /do not have permission/);
  const forMod = await run(ID.mod, 'player', 'lookup', { player: '7' });
  assert.ok(forMod.ephemeral && /Alex Stone/.test(forMod.text) && !/License/.test(forMod.text) && !/(?<!\\)\[[^\]]*\]\(http/.test(forMod.text), forMod.text);
  const forAdmin = await run(ID.admin, 'player', 'lookup', { player: 'evil' });
  assert.match(forAdmin.text, /License/);
  assert.ok(!forAdmin.text.includes(server.players.get('7').identifiers[0].slice(8)), 'the identifier is masked');

  assert.match((await run(ID.mod, 'server', 'announce', { message: 'hello all' })).text, /do not have permission/);
  await run(ID.admin, 'server', 'announce', { message: '@everyone restart <@&123> soon' });
  assert.equal(server.netEvents.filter((e) => e.target === -1 && e.args[0].announcement).length, 1);
  assert.equal(discord.messagesIn(guild, 'announcements').length, 1);

  assert.match((await run(ID.member, 'duty', 'on')).text, /Only staff/);
  assert.match((await run(ID.mod, 'duty', 'on')).text, /Join the game server first/);
  await run(ID.helper, 'duty', 'on');
  assert.ok(has(w, ID.helper, 'Staff On Duty'));
  assert.match((await run(ID.helper, 'duty', 'on')).text, /already on duty/);
  database.db.exec('UPDATE dev_discord_duty_sessions SET started_at = started_at - 3600000');
  assert.match((await run(ID.helper, 'duty', 'hours')).text, /7 days:\*\* 1h/);
  assert.match((await run(ID.helper, 'server', 'status')).text, /on duty:\*\* 1/i);
  await server.restart();
  await until(() => server.commands.has('dev_discord_report') && discord.sessions.size === 1 && server.groupsOf(8).length, 'the restart');
  await until(async () => /on duty:\*\* 1/i.test((await run(ID.helper, 'server', 'status')).text), 'duty continues after a restart');
  server.leave(8);
  await until(() => !has(w, ID.helper, 'Staff On Duty'), 'duty ends on disconnect');
  assert.equal(database.all('SELECT * FROM dev_discord_duty_sessions WHERE ended_at IS NULL').length, 0);

  assert.match((await run(ID.mod, 'permissions', 'check', { user: ID.admin, permission: 'dev_discord.reports.handle' })).text, /ALLOWED[\s\S]*group\.dd_admin includes it/);
  assert.match((await run(ID.mod, 'permissions', 'check', { user: ID.cop, permission: 'dev_discord.reports.handle' })).text, /DENIED/);
  const check = async (who) => (await run(ID.mod, 'permissions', 'check', { user: who, permission: 'dev_admin.players.kick' })).text;
  assert.match(await check(ID.admin), /DENIED/);
  server.call('registerPermissions', [{ name: 'dev_admin.players.kick', rank: 'moderator' }]);
  assert.match(await check(ID.admin), /ALLOWED[\s\S]*included from Moderator up/);
  assert.match(await check(ID.helper), /DENIED/);
  assert.match(await check(ID.cop), /DENIED/);
  assert.match((await run(ID.mod, 'permissions', 'check', { user: ID.admin, permission: 'a b;c' })).text, /looks like/);
  assert.match((await run(ID.admin, 'permissions', 'sync')).text, /Checked 2 connected/);
  await finish(w);
});

test('tickets: private, limited, race-safe, and every button works after a restart', async () => {
  const w = await ready();
  const { discord, guild, server, database } = w;
  const open = (who, subject = 'Need help') => discord.modal(guild, who, 'dd:ticket:create:support', { subject, description: 'Something is wrong here' });
  const picked = await discord.select(guild, ID.member, discord.messagesIn(guild, 'open-ticket')[0].components[0].components[0].custom_id, ['support']);
  assert.equal(picked.modal.custom_id, 'dd:ticket:create:support');

  await Promise.all([open(ID.member), open(ID.member)]);
  assert.equal([...guild.channels.values()].filter((c) => c.name.startsWith('ticket-')).length, 1, 'a double submit counts once');
  await open(ID.member, 'Second one');
  assert.match((await open(ID.member)).text, /already have 2 open tickets/);
  const tickets = [...guild.channels.values()].filter((c) => c.name.startsWith('ticket-'));
  assert.equal(tickets.length, 2);
  const t = tickets[0];
  const sees = (id) => discord.canIn(guild, t, guild.members.get(id).roles, PERMS.view, id);
  assert.ok(discord.canIn(guild, { permission_overwrites: t.born }, [], PERMS.view) === false, 'private from creation');
  assert.ok(sees(ID.member) && sees(ID.helper) && !sees(ID.other) && !sees(ID.cop));
  const intro = discord.messagesIn(guild, t.name)[0];

  await server.restart();
  await online(w);
  await delay(400);
  const ch = t.name;
  assert.match((await discord.button(guild, ID.member, cid(intro, 'claim'), ch)).text, /do not have permission/);
  const claims = await Promise.all([discord.button(guild, ID.helper, cid(intro, 'claim'), ch), discord.button(guild, ID.mod, cid(intro, 'claim'), ch)]);
  assert.equal(claims.filter((r) => /This ticket is yours/.test(r.text)).length, 1);
  assert.match((await discord.button(guild, ID.helper, cid(intro, 'claim'), 'general')).text, /not a ticket channel/, 'a button ID cannot be used from another channel');

  await discord.command(guild, ID.helper, 'ticket', 'add', { user: ID.other }, ch);
  assert.ok(sees(ID.other));
  assert.match((await discord.command(guild, ID.member, 'ticket', 'add', { user: ID.cop }, ch)).text, /do not have permission/);
  await discord.command(guild, ID.helper, 'ticket', 'remove', { user: ID.other }, ch);
  assert.ok(!sees(ID.other));

  const id = Number(ch.slice(7));
  assert.match((await discord.modal(guild, ID.cop, `dd:ticket:closing:${id}`, { reason: 'because' }, ch)).text, /Only staff or the person who opened/);
  await discord.modal(guild, ID.helper, `dd:ticket:closing:${id}`, { reason: 'all fixed' }, ch);
  await until(() => !sees(ID.member) && sees(ID.helper), 'the lock');
  await until(() => discord.messagesIn(guild, 'ticket-log').some((m) => m.file?.name === `ticket-${id}.txt` && /all fixed/.test(m.file.text)), 'the transcript');
  await until(() => discord.dms.some((d) => d.to === ID.member && /all fixed/.test(JSON.stringify(d.embeds))), 'the message to the opener');
  const closed = discord.messagesIn(guild, ch).find((m) => cid(m, 'reopen'));
  await discord.button(guild, ID.mod, cid(closed, 'reopen'), ch);
  assert.ok(sees(ID.member));
  assert.equal(database.all('SELECT status FROM dev_discord_tickets WHERE id = ?', id)[0].status, 'open');

  discord.loseAnswerOnly = true;
  discord.loseAnswerAt = discord.creations + 1;
  const before = guild.channels.size;
  assert.match((await open(ID.cop)).text, /Your ticket is ready/);
  assert.equal(guild.channels.size, before + 1);
  await finish(w);
});

test('applications: review, cooldown, denial reason and automatic role', async () => {
  const w = await ready();
  const { discord, guild, server, database } = w;
  const answers = { q0: 'one', q1: 'two', q2: 'three @everyone', q3: 'four', q4: 'five' };
  const start = await discord.button(guild, ID.member, 'dd:app:start:staff', 'staff-applications');
  assert.equal(start.modal.components.length, 5);
  await Promise.all([1, 2].map(() => discord.modal(guild, ID.member, 'dd:app:submit:staff', answers)));
  assert.equal(database.all('SELECT * FROM dev_discord_applications').length, 1, 'a double submit counts once');
  const review = discord.messagesIn(guild, 'reviews');
  assert.equal(review.length, 1);
  await server.restart();
  await online(w);
  await delay(400);
  assert.match((await discord.button(guild, ID.mod, cid(review[0], 'approve'))).text, /do not have permission/);
  assert.match((await discord.modal(guild, ID.mod, 'dd:app:denying:1', { reason: 'nope nope' })).text, /do not have permission/, 'the form is checked too');
  assert.ok((await discord.button(guild, ID.admin, cid(review[0], 'deny'))).modal);
  await discord.modal(guild, ID.admin, 'dd:app:denying:1', { reason: 'Too little experience' });
  assert.ok(discord.dms.some((d) => d.to === ID.member && /Too little experience/.test(JSON.stringify(d.embeds))));
  assert.match((await discord.button(guild, ID.member, 'dd:app:start:staff')).text, /You can apply again/);
  assert.match((await discord.modal(guild, ID.member, 'dd:app:submit:staff', answers)).text, /You can apply again/);
  server.advance(15 * 86_400_000);
  await discord.modal(guild, ID.member, 'dd:app:submit:staff', answers);
  const both = await Promise.all([ID.admin, ID.senior].map((id) => discord.button(guild, id, 'dd:app:approve:2')));
  assert.equal(both.filter((r) => /Accepted/.test(r.text)).length, 1);
  assert.ok(has(w, ID.member, 'Helper'));

  await discord.modal(guild, ID.admin, 'dd:app:submit:police', answers);
  assert.match((await discord.button(guild, ID.admin, 'dd:app:approve:3')).text, /cannot review your own/);
  await discord.button(guild, ID.senior, 'dd:app:approve:3');
  for (const role of ['Police', 'LSPD', 'LSPD Cadet', 'Admin']) assert.ok(has(w, ID.admin, role), role);
  assert.match((await discord.button(guild, ID.member, 'dd:app:start:owner')).text, /does not exist/);
  await finish(w);
});

test('reports work in both directions, survive an outage, and hostile clients get nothing', async () => {
  const w = await ready();
  const { discord, guild, server, database } = w;
  server.join(1, 'Player', ID.member);
  server.join(2, 'Hel', ID.helper);
  server.join(3, 'Unlinked', null);
  server.join(4, 'Cheater', ID.other);
  await until(() => server.groupsOf(2).length, 'access');
  await discord.command(guild, ID.helper, 'duty', 'on');
  const good = { category: 'Cheating', description: 'Player 9 flies around the map', involved: '9' };
  const say = (id) => server.sent(id, 'dev_discord:notify').map((e) => e.args[0].message).join('\n');

  server.fire('dev_discord:report:create', [good], 1);
  await until(() => discord.messagesIn(guild, 'reports').length === 1, 'the report in Discord');
  await until(() => /Cheating/.test(say(2)), 'the alert for staff on duty');
  const message = discord.messagesIn(guild, 'reports')[0];
  assert.match((await discord.button(guild, ID.member, cid(message, 'claim'))).text, /do not have permission/);
  await discord.button(guild, ID.helper, cid(message, 'claim'));
  await until(() => /looking into your report/.test(say(1)), 'the claim in-game');
  await discord.modal(guild, ID.helper, 'dd:report:replying:1', { text: 'Which car? [x](http://evil)' });
  await until(() => /Which car/.test(say(1)), 'the reply in-game');
  assert.ok(!/\]\(http/.test(say(1)));
  server.fire('dev_discord:report:say', [{ id: 1, text: 'A red one' }], 1);
  await until(() => /A red one/.test(JSON.stringify(message.embeds)), 'the answer in Discord');
  server.fire('dev_discord:report:handle', [{ id: 1, action: 'resolve', text: 'Banned the cheater' }], 2);
  await until(() => /Banned the cheater/.test(JSON.stringify(message.embeds)) && cid(message, 'reopen'), 'the resolution in Discord');
  await until(() => /was resolved/.test(say(1)), 'the resolution in-game');
  await discord.button(guild, ID.mod, cid(message, 'reopen'));
  await until(() => cid(message, 'claim'), 'reopened');
  assert.equal(discord.messagesIn(guild, 'reports').length, 1, 'one message for the whole report');

  const attack = (name, data, from = 4) => server.fire(name, [data], from);
  attack('dev_discord:report:queue');
  attack('dev_discord:report:handle', { id: 1, action: 'resolve', text: 'hacked it' });
  attack('dev_discord:report:say', { id: 1, text: 'not my report' });
  attack('dev_discord:report:say', { id: '1 OR 1=1', text: 'sql' });
  for (const bad of ['text', 5, [1], { category: {}, description: 'long enough text' }, { category: 'Nope', description: 'long enough text' }, { category: 'Bug', description: { toString: 1 } }, { category: 'Bug', description: 'short' }, { __proto__: { category: 'Bug' } }]) attack('dev_discord:report:create', bad, 3);
  await delay(300);
  assert.equal(database.all('SELECT * FROM dev_discord_reports').length, 1);
  assert.equal(database.all('SELECT status FROM dev_discord_reports')[0].status, 'open');
  assert.equal(server.sent(4, 'dev_discord:report:data').length, 0);
  assert.match(say(4), /That report does not exist/);
  assert.equal(database.all("SELECT * FROM dev_discord_audit_log WHERE action = 'Game event rejected' AND actor_id = ?", ID.other).length, 1, 'logged once, not flooded');
  attack('txAdmin:events:playerBanned', { targetName: 'Fake', author: 'Fake' });
  attack('onResourceStop', 'dev_discord');
  await delay(100);
  assert.ok(server.groupsOf(2).length, 'a client cannot stop the resource');
  const calls = database.statements.size;
  for (let i = 0; i < 500; i++) attack('dev_discord:report:mine');
  assert.ok(database.statements.size - calls < 5);

  server.fire('dev_discord:report:create', [good], 1);
  await until(() => /Please wait/.test(say(1)), 'the cooldown');
  discord.goDown();
  await delay(200);
  server.advance(130_000);
  server.fire('dev_discord:report:create', [{ ...good, category: 'Bug' }], 1);
  await until(() => database.all('SELECT * FROM dev_discord_reports').length === 2, 'saved during the outage');
  discord.comeBack();
  for (let i = 0; i < 10 && discord.messagesIn(guild, 'reports').length < 2; i++) { server.advance(30_000); await delay(700); }
  assert.equal(discord.messagesIn(guild, 'reports').length, 2, 'posted after the outage');
  await finish(w);
});

test('status is one edited message and shows offline, and txAdmin punishments are logged', async () => {
  const w = await ready();
  const { discord, guild, server } = w;
  server.join(1, 'Adam', ID.admin);
  await until(() => /of 48 players/.test(JSON.stringify(discord.messagesIn(guild, 'server-status')[0].embeds)), 'the status');
  const before = discord.messagesIn(guild, 'server-status')[0].edits;
  server.advance(61_000);
  await until(() => discord.messagesIn(guild, 'server-status')[0].edits > before, 'an update');
  server.fire('txAdmin:events:playerBanned', [{ author: 'Adam', reason: 'cheating @here', actionId: 'B1', expiration: false, targetNetId: 5, targetName: 'Bad', targetIds: ['license:secret'], targetHwids: ['h'] }]);
  server.fire('txAdmin:events:playerKicked', [{ target: 1, author: 'txAdmin', reason: 'afk' }]);
  await until(() => discord.messagesIn(guild, 'punishment-log').length, 'the log');
  const text = JSON.stringify(discord.messagesIn(guild, 'punishment-log').map((m) => m.embeds));
  assert.ok(/permanent/.test(text) && /Bad/.test(text) && /Adam/.test(text) && !/secret/.test(text));
  server.fire('txAdmin:events:serverShuttingDown', [{ delay: 5000, author: 'txAdmin', message: 'bye' }]);
  await until(() => /Offline/.test(JSON.stringify(discord.messagesIn(guild, 'server-status')[0].embeds)), 'offline');
  assert.equal(discord.messagesIn(guild, 'server-status').length, 1);
  server.output.length = 0;
  await server.restart();
  await finished(server);
  await until(() => /Online/.test(JSON.stringify(discord.messagesIn(guild, 'server-status')[0].embeds)), 'online again');
  await finish(w);
});
