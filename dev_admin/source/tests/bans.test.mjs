import assert from 'node:assert/strict';
import { test } from 'node:test';
import { delay, ID, someone, start, until } from './fake/world.mjs';

const DAY = 86_400_000;
const staff = async (w, src, id, name = 'Staff') => {
  const base = someone(name);
  const client = await w.enter(src, { ...base, identifiers: [...base.identifiers, `discord:${id}`] });
  await until(() => w.server.call('getAccess', src)?.duty?.on, `${name} on duty`);
  return client;
};
const online = async (w, src, person) => {
  const client = await w.enter(src, person);
  await until(() => ['unlinked', 'confirmed', 'not_member'].includes(w.server.call('getAccess', src)?.certainty), 'the role check');
  return client;
};
const ban = async (w, person, args = {}, by = 1) => {
  await online(w, 50, person);
  const answer = await w.call(by, 'player.ban', { id: 50, reason: 'Cheating', ...args });
  assert.equal(answer.ok, true, answer.text);
  await until(() => !w.server.players.has('50'), 'the kick');
  return w.bans().at(-1).id;
};
const pass = async (w, ms) => {
  w.server.advance(ms);
  await delay(50);
  const staffHere = [...w.server.players].filter(([, p]) => p.identifiers.some((x) => x.startsWith('discord:'))).map(([id]) => Number(id));
  await until(() => staffHere.every((src) => w.server.call('getAccess', src)?.certainty === 'confirmed'), 'the role check after a while');
};
const hourly = async (w, check, what) => {
  for (let i = 0; i < 8 && !check(); i++) {
    await w.settle();
    w.server.advance(3_601_000);
    await delay(800);
  }
  assert.ok(check(), what);
};
const linked = (w, id) => w.database.all('SELECT identifier FROM dev_admin_ban_identifiers WHERE ban_id = ? AND attempt_id > 0', id).length;
const ready = async (w) => { await w.live(); return staff(w, 1, ID.senior, 'Senior'); };

test('a banned account is refused, also in test mode, with reason, end, case number and appeal link', async () => {
  const w = await start();
  await staff(w, 1, ID.senior);
  const bad = someone('Bad');
  const id = await ban(w, bad, { seconds: 7 * 86400 });
  assert.equal(w.lua('Settings.values.testMode'), true);
  assert.match(w.dropped[0].text, /^You are banned from this server\.\nReason: Cheating\n/);
  const c = await w.connect(bad);
  assert.match(c.text, new RegExp(`^You are banned from this server\\.\\nReason: Cheating\\nEnds: \\d+ \\w+ 20\\d\\d, \\d\\d:\\d\\d UTC\\nCase: B${id}\\nAppeal on our Discord: discord\\.gg/test$`));
  assert.ok(!/license|hardware|network|token|address/i.test(c.text));
  const oneId = await w.connect({ ...someone('Other'), identifiers: [...someone('x').identifiers, bad.identifiers[2]] });
  assert.match(oneId.text, /You are banned/, 'one matching account ID is enough');
  await w.settle();
  assert.equal(linked(w, id), 0, 'test mode links nothing');
  assert.deepEqual(w.attempts().map((a) => [a.decision, a.why, a.enforced]), [['block', 'ban', 1], ['block', 'ban', 1]]);
  assert.equal((await w.connect(someone('Clean'))).text, null);
  await w.finish();
});

test('bans from txAdmin are copied, followed when they are removed, and not removed here first', async () => {
  const w = await start();
  await staff(w, 1, ID.senior);
  const bad = someone('Bad');
  const event = { author: 'Boss', reason: 'RDM', actionId: 'BABC-1234', expiration: false, targetIds: [...bad.identifiers, 'ip:1.2.3.4', 'junk'], targetHwids: bad.tokens, targetName: 'Bad', targetNetId: null };
  w.server.fire('txAdmin:events:playerBanned', [event]);
  w.server.fire('txAdmin:events:playerBanned', [event]);
  await until(() => w.bans().some((b) => b.state === 'active'), 'the copy');
  await w.settle();
  assert.equal(w.bans().length, 1, 'copied once');
  assert.match((await w.connect(bad)).text, /Reason: RDM\nEnds: Never/);
  const refused = await w.call(1, 'ban.lift', { id: w.bans()[0].id, reason: 'Appeal' });
  assert.match(refused.text, /made in txAdmin/);
  w.server.fire('txAdmin:events:actionRevoked', [{ actionId: 'BABC-1234', actionType: 'warn', revokedBy: 'Boss' }]);
  await w.settle();
  assert.match((await w.connect(bad)).text, /You are banned/);
  w.server.fire('txAdmin:events:actionRevoked', [{ actionId: 'BABC-1234', actionType: 'ban', revokedBy: 'Boss' }]);
  await until(() => w.bans()[0].state === 'revoked', 'the end');
  assert.equal((await w.connect(bad)).text, null);
  assert.equal(w.database.all('SELECT * FROM dev_admin_ban_signals').length, 0);

  w.server.fire('txAdmin:events:playerBanned', [{ ...event, actionId: 'BXYZ-9999', expiration: Math.floor(Date.now() / 1000) + 3600 }]);
  await until(() => w.bans().length === 2 && w.bans()[1].state === 'active', 'the second ban');
  const closed = await w.call(1, 'ban.lift', { id: w.bans()[1].id, reason: 'Removed there while offline', leftover: true });
  assert.equal(closed.ok, true, closed.text);
  for (const broken of [undefined, 'x', {}, { actionId: 5 }, { actionId: 'B1', targetIds: 'license:1' }, { actionId: 'B2', targetIds: ['license:zz'], targetHwids: [1, {}] }]) w.server.fire('txAdmin:events:playerBanned', [broken]);
  await w.settle();
  assert.equal(w.bans().length, 2);
  await w.finish();
});

test('a new account on the same PC is refused and linked, and every try makes the next one harder', async () => {
  const w = await start();
  const senior = await ready(w);
  const bad = someone('Bad');
  const id = await ban(w, bad);
  const second = someone('Second', { tokens: [...bad.tokens.slice(0, 2), ...someone('x').tokens.slice(2)] });
  const c = await w.connect(second);
  assert.match(c.text, new RegExp(`You are banned[\\s\\S]*Case: B${id}`));
  await until(() => linked(w, id) === 3, 'the links');
  await until(() => /Ban evasion/.test(senior.said()), 'the alert');
  assert.match(senior.said(), new RegExp(`Second: refused\\. Case R1, ban B${id} of Bad`));

  const newPc = await w.connect({ ...someone('Third'), identifiers: second.identifiers });
  assert.match(newPc.text, /You are banned/, 'the linked account is refused on a new PC');
  await w.settle();
  const spoofed = await w.connect(someone('Fourth', { tokens: [...second.tokens.slice(2), ...someone('y').tokens.slice(0, 2)] }));
  assert.match(spoofed.text, /You are banned/, 'the hardware learned from the second account counts too');
  await w.settle();
  const known = await w.read(1, 'protection.ban', id);
  assert.equal(known.linked, 2, 'two new accounts');
  assert.ok(known.accounts.every((a) => /^\.\.\.\w{4}$/.test(a.masked)));
  const row = await w.read(1, 'protection.case', w.attempts()[0].id);
  assert.deepEqual([row.why, row.confidence, row.signals[0].text, row.signals[0].confidence], ['Ban evasion', 'High', '2 hardware matches', 'High']);
  await until(() => /Ban evasion/.test(w.discordLog('punishment-log')), 'the Discord entry');
  await w.finish();
});

test('the same address on a different PC waits for staff, and the ban does not grow', async () => {
  const w = await start();
  const senior = await ready(w);
  await staff(w, 2, ID.admin, 'Admin');
  await staff(w, 3, ID.mod, 'Moderator');
  const bad = someone('Bad');
  const id = await ban(w, bad);
  const brother = someone('Brother', { ip: bad.ip });
  const first = await w.connect(brother);
  assert.match(first.text, /^Your connection needs a quick look from staff\.\nCase: R1\nOpen a ticket with this case number on our Discord: discord\.gg\/test$/);
  await w.connect(brother);
  await w.settle();
  assert.equal(w.attempts().length, 1, 'trying again makes no second case');
  assert.equal(linked(w, id), 0);
  assert.equal(w.database.all('SELECT * FROM dev_admin_ban_signals WHERE attempt_id > 0').length, 0);
  assert.equal(senior.notices.filter((n) => /needs review/.test(n.title)).length, 1);
  const queue = await w.read(3, 'protection.queue');
  assert.deepEqual([queue.length, queue[0].summary, queue[0].confidence], [1, 'Same network, First visit of this account', 'Low']);

  assert.equal((await w.call(3, 'protection.approve', { id: 1, reason: 'Is his brother' })).reason, 'denied');
  assert.equal((await w.call(2, 'protection.deny', { id: 1, reason: 'Looks wrong' })).ok, true);
  assert.match((await w.connect(brother)).text, /did not approve/);
  assert.equal((await w.read(3, 'protection.queue')).length, 0);
  assert.equal((await w.call(2, 'protection.approve', { id: 1, reason: 'Is his brother' })).ok, true);
  assert.equal((await w.connect(brother)).text, null);
  await pass(w, 25 * 3_600_000);
  assert.match((await w.connect(brother)).text, /quick look/, 'approved once ends after 24 hours');
  await w.settle();
  const next = (await w.read(3, 'protection.queue'))[0].id;
  assert.equal((await w.call(2, 'protection.allow', { id: next, reason: 'Brother' })).reason, 'denied', 'Admins cannot give exceptions');
  assert.equal((await w.call(1, 'protection.allow', { id: next, reason: 'Brother' })).ok, true);
  w.server.advance(3 * DAY);
  assert.equal((await w.connect(brother)).text, null);
  assert.equal(linked(w, id), 0);
  await w.finish();
});

test('weaker hints are only flagged, and two hints together count', async () => {
  const w = await start();
  await ready(w);
  const bad = someone('Bad', { ip: '91.10.20.30' });
  const id = await ban(w, bad);
  const fresh = () => someone('x').tokens;
  const decide = async (person) => { const c = await w.connect(person); await w.settle(); const a = w.attempts().filter((x) => x.name === person.name).at(-1); return [c.text === null ? 'in' : 'out', a?.decision ?? 'allow', a ? Object.keys(JSON.parse(a.signals)).filter((k) => k !== 'new').sort().join('+') : '']; };

  assert.deepEqual(await decide(someone('One token', { tokens: [bad.tokens[0], ...fresh().slice(1)] })), ['in', 'flag', 'tokens']);
  assert.deepEqual(await decide(someone('Neighbour', { ip: '91.10.20.99' })), ['in', 'flag', 'range']);
  assert.deepEqual(await decide(someone('Far away', { ip: '91.10.21.30' })), ['in', 'allow', '']);
  assert.deepEqual(await decide(someone('Address and token', { ip: bad.ip, tokens: [bad.tokens[1], ...fresh().slice(1)] })), ['out', 'block', 'ip+tokens']);
  assert.equal(linked(w, id), 3);
  w.vpn.answers['91.10.20.30'] = { mobile: true };
  w.server.advance(2 * 3_600_000);
  assert.deepEqual(await decide(someone('On the phone', { ip: bad.ip })), ['in', 'flag', 'ip+weak']);
  assert.deepEqual(await decide(someone('Phone and token', { ip: bad.ip, tokens: [bad.tokens[2], ...fresh().slice(1)] })), ['out', 'hold', 'ip+tokens+weak']);
  delete w.vpn.answers['91.10.20.30'];
  w.server.advance(31 * DAY);
  assert.deepEqual(await decide(someone('Much later', { ip: bad.ip })), ['in', 'flag', 'ip+weak']);
  await w.finish();
});

test('an earlier link between two accounts is held, and with the same address it is refused', async () => {
  const w = await start();
  await ready(w);
  const discord = 'discord:600000000000000123';
  const friend = someone('Friend');
  await w.connect({ ...friend, identifiers: [...friend.identifiers, discord] });
  await w.settle();
  const bad = someone('Bad');
  const id = await ban(w, { ...bad, identifiers: [...bad.identifiers, discord] });
  const c = await w.connect(friend);
  assert.match(c.text, /quick look/);
  await w.settle();
  assert.deepEqual([w.attempts().at(-1).confidence, JSON.parse(w.attempts().at(-1).signals)], ['medium', { past: true }]);
  assert.equal(linked(w, id), 0);
  assert.match((await w.connect({ ...friend, ip: bad.ip })).text, /You are banned/);
  await until(() => linked(w, id) === 3, 'the link');
  await w.finish();
});

test('a VPN is refused, an unsure answer and a hosting company are flagged, and an exception gets in', async () => {
  const w = await start();
  await ready(w);
  const hidden = someone('Hidden');
  Object.assign(w.vpn.answers, { [hidden.ip]: { vpn: true, hosting: true, sure: 95 } });
  const c = await w.connect(hidden);
  assert.match(c.text, /^We can't accept VPN or proxy connections\. Turn it off and join again\.\nCase: R1\nNeed one\? Ask for an exception on our Discord/);
  await w.settle();
  w.server.advance(60_000);
  await w.connect(hidden);
  assert.equal(w.vpn.requests.filter((ip) => ip === hidden.ip).length, 1, 'the answer is remembered');

  const cases = { Unsure: { proxy: true, sure: 60 }, Silent: { vpn: true }, Hosting: { hosting: true, sure: 99 } };
  for (const [name, answer] of Object.entries(cases)) {
    const p = someone(name);
    w.vpn.answers[p.ip] = answer;
    assert.equal((await w.connect(p)).text, null, name);
    await w.settle();
    assert.equal(w.attempts().at(-1).decision, 'flag', name);
  }
  const given = await w.call(1, 'protection.exception', { kind: 'vpn', label: 'Hidden', reason: 'Works abroad', players: ['attempt:1'], days: 30 });
  assert.equal(given.ok, true, given.text);
  assert.equal((await w.connect(hidden)).text, null);
  const list = await w.read(1, 'protection.exceptions');
  assert.deepEqual([list[0].kindText, list[0].players[0].kind, list[0].players[0].masked.length], ['VPN exception', 'Rockstar', 7]);
  await pass(w, 31 * DAY);
  assert.match((await w.connect(hidden)).text, /VPN/, 'the exception ends by itself');
  const again = await w.call(1, 'protection.exception', { kind: 'vpn', label: 'Hidden', reason: 'Works abroad', players: [hidden.identifiers[2]] });
  assert.equal(again.ok, true);
  assert.equal((await w.connect(hidden)).text, null);
  assert.equal((await w.call(1, 'protection.exception.end', { id: (await w.read(1, 'protection.exceptions'))[0].id, reason: 'Not needed' })).ok, true);
  assert.match((await w.connect(hidden)).text, /VPN/);

  const both = someone('Banned with VPN');
  await ban(w, both);
  await w.call(1, 'protection.exception', { kind: 'always', label: 'x', reason: 'Mistake', players: [both.identifiers[0]] });
  assert.match((await w.connect(both)).text, /You are banned/, 'no exception beats a ban on the account');
  await w.finish();
});

test('a trusted household gets in, and a ban on one member does not touch the others', async () => {
  const w = await start();
  await ready(w);
  const one = someone('Sister');
  const two = someone('Brother', { ip: one.ip });
  await online(w, 10, two);
  const few = await w.call(1, 'protection.exception', { kind: 'household', label: 'Family', reason: 'Siblings', players: ['player:10'] });
  assert.match(few.text, /at least 2/);
  const made = await w.call(1, 'protection.exception', { kind: 'household', label: 'Family', reason: 'Siblings', players: ['player:10', one.identifiers[0]] });
  assert.equal(made.ok, true, made.text);
  w.leave(10);
  await ban(w, one);
  assert.equal((await w.connect(two)).text, null);
  assert.match((await w.connect(one)).text, /You are banned/);
  assert.match((await w.connect(someone('Visitor', { ip: one.ip }))).text, /quick look/, 'others on the network still need a review');
  await w.finish();
});

test('a host that hides the real addresses switches network rules off, and nobody is refused', async () => {
  const w = await start();
  await ready(w);
  const owner = await staff(w, 2, ID.owner, 'Owner');
  const bad = someone('Bad', { ip: '45.45.45.45' });
  await ban(w, bad);
  w.vpn.answers['45.45.45.45'] = { hosting: true, vpn: true, sure: 99 };
  const p = await w.connect(someone('Inside', { ip: '172.18.0.1' }));
  assert.equal(p.text, null);
  await until(() => w.lua('Network.state') === 'unsafe', 'the switch');
  await until(() => w.server.sent(2, 'dev_discord:notify').some((e) => /IP addresses look wrong/.test(e.args[0].message)), 'the alert for the Owner');
  const asked = w.vpn.requests.length;
  for (let i = 0; i < 12; i++) assert.equal((await w.connect(someone(`Player ${i}`, { ip: '45.45.45.45' }))).text, null);
  assert.equal(w.vpn.requests.length, asked, 'the address of the host is not looked up');
  assert.match((await w.connect(someone('Same PC', { ip: '45.45.45.45', tokens: bad.tokens }))).text, /You are banned/, 'hardware still counts');
  assert.match(await w.report(), /WARN {2}IP addresses: A player arrived from a private address/);
  w.server.advance(DAY + 60_000);
  await w.connect(someone('Next day', { ip: '45.45.45.45' }));
  await w.settle();
  await delay(600);
  assert.equal(w.lua('Network.state'), 'unsafe', 'one address for everyone is not trusted either');
  for (let i = 0; i < 12; i++) await w.connect(someone(`Real ${i}`));
  await until(() => w.lua('Network.state') === 'proven', 'real addresses again');
  assert.ok(owner.lua);
  await w.finish();
});

test('a ban that runs out and a lifted ban release everything that was linked', async () => {
  const w = await start();
  await ready(w);
  const bad = someone('Bad');
  const short = await ban(w, bad, { seconds: 3600 });
  const alt = someone('Alt', { tokens: bad.tokens });
  assert.match((await w.connect(alt)).text, /You are banned/);
  await until(() => linked(w, short) === 3, 'the link');
  await pass(w, 3_601_000);
  assert.equal((await w.connect(bad)).text, null, 'the end counts at once');
  await until(() => w.bans()[0].state === 'ended', 'the clean-up');
  await w.settle();
  assert.equal((await w.connect(alt)).text, null);
  assert.equal(linked(w, short), 0);

  const worse = someone('Worse');
  const id = await ban(w, worse);
  const other = someone('Other', { ip: worse.ip });
  await w.connect(other);
  await w.settle();
  assert.equal((await w.read(1, 'protection.queue')).length, 1);
  const lifted = await w.call(1, 'ban.lift', { id, reason: 'Appeal accepted' });
  assert.equal(lifted.ok, true, lifted.text);
  await w.settle();
  assert.equal((await w.connect(worse)).text, null);
  assert.equal((await w.connect(other)).text, null);
  assert.equal((await w.read(1, 'protection.queue')).length, 0);
  assert.equal(w.database.all('SELECT * FROM dev_admin_ban_signals').length, 0);
  assert.equal((await w.call(1, 'ban.lift', { id, reason: 'Appeal accepted twice' })).reason, 'gone');
  await w.finish();
});

test('a wrong match can be unlinked and does not happen again', async () => {
  const w = await start();
  await ready(w);
  const bad = someone('Bad');
  const id = await ban(w, bad);
  const innocent = someone('Innocent', { tokens: bad.tokens });
  assert.match((await w.connect(innocent)).text, /You are banned/);
  await until(() => linked(w, id) === 3, 'the link');
  const c = await w.read(1, 'protection.case', w.attempts().at(-1).id);
  assert.equal(c.can.unlink, true);
  assert.equal((await w.call(1, 'protection.unlink', { id: c.id, reason: 'Bought the PC second hand' })).ok, true);
  assert.equal(linked(w, id), 0);
  assert.equal((await w.connect(innocent)).text, null);
  await pass(w, 10 * DAY);
  assert.equal((await w.connect(innocent)).text, null);
  assert.match((await w.connect(someone('Real evader', { tokens: bad.tokens }))).text, /You are banned/);
  await w.connect(bad);
  await w.settle();
  const own = w.attempts().find((a) => a.name === 'Bad');
  assert.match((await w.call(1, 'protection.unlink', { id: own.id, reason: 'Try it anyway' })).text, /is the banned one/);
  await w.finish();
});

test('a VPN service that is slow, broken or used up lets players in quickly and flags them', async () => {
  const w = await start();
  const senior = await ready(w);
  w.vpn.down = true;
  const c = await w.connect(someone('Slow'));
  assert.equal(c.text, null);
  assert.ok(c.ms < 2300, `${c.ms} ms`);
  await w.settle();
  assert.deepEqual([w.attempts().at(-1).decision, w.attempts().at(-1).why], ['flag', 'unchecked']);
  await Promise.all([w.connect(someone('Slow 2')), w.connect(someone('Slow 3'))]);
  await until(() => /VPN check not available/.test(senior.said()), 'the alert');
  const quick = await w.connect(someone('After three failures'));
  assert.ok(quick.ms < 700, `${quick.ms} ms, without waiting again`);
  assert.equal(senior.notices.filter((n) => /VPN check/.test(n.title)).length, 1);
  assert.match(await w.report(), /WARN {2}VPN check: The service has a problem: It did not answer in time/);
  w.server.advance(61_000);
  Object.assign(w.vpn, { down: false, status: 429 });
  assert.equal((await w.connect(someone('Limit'))).text, null);
  const before = w.vpn.requests.length;
  assert.equal((await w.connect(someone('Limit 2'))).text, null);
  assert.equal(w.vpn.requests.length, before, 'no more questions while the limit is used up');
  w.server.advance(601_000);
  w.vpn.status = 401;
  await w.connect(someone('Key'));
  assert.match(await w.report(), /proxycheck\.io does not accept the key/);
  w.server.advance(601_000);
  w.vpn.status = 200;
  await w.connect(someone('Works'));
  await w.settle();
  assert.match(await w.report(), /PASS {2}VPN check: Ready/);
  await w.finish();
});

test('without the database known bans still count, staff are warned, and it recovers', async () => {
  const w = await start();
  const senior = await ready(w);
  const bad = someone('Bad');
  await ban(w, bad);
  w.database.down = true;
  const gone = { actionId: 'B-GONE', author: 'x', reason: 'Gone', expiration: false, targetIds: someone('Gone').identifiers, targetHwids: [], targetName: 'Gone' };
  w.server.fire('txAdmin:events:playerBanned', [gone]);
  w.server.fire('txAdmin:events:actionRevoked', [{ actionId: 'B-GONE', actionType: 'ban', revokedBy: 'x' }]);
  assert.match((await w.connect(bad)).text, /You are banned/);
  assert.match((await w.connect(someone('Alt', { tokens: bad.tokens }))).text, /You are banned/);
  assert.equal((await w.connect(someone('Clean'))).text, null);
  await until(() => /Database problem/.test(senior.said()), 'the warning');
  assert.equal(senior.notices.filter((n) => n.title === 'Database problem').length, 1);
  const lift = await w.call(1, 'ban.lift', { id: w.bans()[0].id, reason: 'Appeal' });
  assert.deepEqual([lift.ok, /did not answer/.test(lift.text)], [false, true]);
  assert.match((await w.connect(bad)).text, /You are banned/, 'an action that failed changes nothing');
  w.server.fire('txAdmin:events:playerBanned', [{ actionId: 'B-LATE', author: 'x', reason: 'Late', expiration: false, targetIds: someone('Late').identifiers, targetHwids: [], targetName: 'Late' }]);
  await delay(100);
  w.database.down = false;
  w.server.advance(21_000);
  await until(() => w.bans().some((b) => b.external_id === 'B-LATE' && b.state === 'active'), 'the ban from the outage');
  await delay(6000);
  assert.ok(!w.bans().some((b) => b.external_id === 'B-GONE'), 'a ban removed during the outage does not come back');
  await w.finish();
});

test('forged and forbidden requests do nothing, and Owners hear about forgeries', async () => {
  const w = await start();
  await ready(w);
  await staff(w, 2, ID.admin, 'Admin');
  await staff(w, 3, ID.mod, 'Moderator');
  await staff(w, 4, ID.admin2, 'Admin two');
  await staff(w, 5, ID.helper, 'Helper');
  const target = someone('Target');
  await online(w, 20, target);
  await online(w, 21, someone('Cheater'));

  const bans = () => w.bans().length;
  for (const [src, args, text] of [
    [3, { id: 20, reason: 'Because', seconds: 3600 }, /role/],
    [2, { id: 20, reason: 'Because' }, /can't ban permanently/],
    [2, { id: 4, reason: 'Because', seconds: 3600 }, /your rank or a higher one/],
    [2, { id: 1, reason: 'Because', seconds: 3600 }, /your rank or a higher one/],
    [2, { id: 2, reason: 'Because', seconds: 3600 }, /yourself/],
    [2, { id: 99, reason: 'Because', seconds: 3600 }, /not on the server/],
    [2, { id: 20, reason: ' x ', seconds: 3600 }, /reason/],
    [2, { id: 20, reason: 'Because', seconds: 1e9 }, /365 days/],
  ]) {
    const a = await w.call(src, 'player.ban', args);
    assert.equal(a.ok, false);
    assert.match(a.text, text);
  }
  assert.equal(bans(), 0);
  await w.settle();
  assert.equal(w.history().filter((h) => h.action === 'Forged game event').length, 0, 'mistakes of staff are no attack');

  const fake = await w.call(21, 'player.ban', { id: 1, reason: 'Because' });
  assert.equal(fake.ok, false);
  await until(() => w.discord.dms.some((d) => d.to === ID.owner && /Forged game event/.test(d.content)), 'the message to the Owner');
  for (const args of [null, 'x', {}, { id: '20', reason: 'x' }, { id: 20.5, reason: 'Because' }, { id: 20, reason: { a: 1 } }, { id: 20, reason: 'Because', extra: 1 }, { id: -1, reason: 'Because' }, { id: NaN, reason: 'Because' }]) {
    assert.equal((await w.call(2, 'player.ban', args)).ok, false);
    w.server.advance(4000);
  }
  for (const [topic, args] of [['protection.case', "1' OR 1=1"], ['protection.attempts', -5], ['protection.bans', { a: 1 }], ['protection.queue', 5]]) assert.match((await w.read(3, topic, args)).failed, /not valid/);
  assert.match((await w.read(3, 'protection.settings')).failed, /role/);
  assert.match((await w.read(5, 'protection.queue')).failed, /role/, 'Helpers see no cases');
  assert.match((await w.call(1, 'protection.setting', { name: 'testMode', value: true })).text, /role/, 'only Owners change settings');
  assert.equal(bans(), 0);

  w.server.advance(20_000);
  const two = await Promise.all([w.call(2, 'player.ban', { id: 20, reason: 'Because', seconds: 3600 }), w.call(2, 'player.ban', { id: 20, reason: 'Because', seconds: 3600 })]);
  assert.deepEqual(two.map((a) => a.ok).sort(), [false, true], 'a double click bans once');
  assert.equal(bans(), 1);
  const found = await w.read(3, 'protection.bans', "'; DROP TABLE dev_admin_seen; --");
  assert.deepEqual(found, []);

  let ok = 0;
  w.server.advance(20_000);
  for (let i = 0; i < 40; i++) ok += (await w.call(1, 'ban.lift', { id: 900 + i, reason: 'Flood' })).text.includes('too fast') ? 0 : 1;
  assert.ok(ok <= 10, `${ok} of 40 got through`);

  const c = await w.read(2, 'protection.overview');
  assert.deepEqual([c.can.settings, c.can.review, c.can.exceptions], [false, true, false]);
  w.clients.get(2).lua.run("TriggerServerEvent('dev_admin:call', 900, 'duty.set', { on = false })");
  await until(() => !w.server.call('getAccess', 2).duty.on, 'off duty');
  w.server.advance(20_000);
  assert.match((await w.call(2, 'ban.create', { identifier: 'fivem:123456', reason: 'Because', seconds: 3600 })).text, /off duty/);
  await w.stopBot();
  assert.deepEqual([(await w.call(1, 'ban.lift', { id: 1, reason: 'Because' })).reason, bans()], ['offline', 1]);
  assert.match((await w.connect(target)).text, /You are banned/, 'bans work without dev_discord');
  await w.finish();
});

test('test mode refuses and links nobody, and Owners get a list after 7 days', async () => {
  const w = await start();
  await w.prove();
  const senior = await staff(w, 1, ID.senior);
  const bad = someone('Bad');
  const id = await ban(w, bad);
  const hidden = someone('Hidden');
  w.vpn.answers[hidden.ip] = { vpn: true, sure: 99 };
  for (const p of [someone('Same PC', { tokens: bad.tokens }), someone('Same net', { ip: bad.ip }), hidden]) assert.equal((await w.connect(p)).text, null, p.name);
  await w.settle();
  assert.deepEqual(w.attempts().map((a) => [a.decision, a.enforced, a.state]), [['block', 0, 'test'], ['hold', 0, 'test'], ['block', 0, 'test']]);
  assert.equal(linked(w, id), 0);
  assert.equal((await w.read(1, 'protection.queue')).length, 0);
  assert.match(senior.said(), /Same PC: let in, test mode is on\. It would have been refused/);
  const reminders = () => w.discord.dms.filter((d) => d.to === ID.owner && /still in test mode/.test(d.content));
  w.server.advance(7 * DAY);
  const online = async () => { await delay(150); await until(() => w.server.call('getStatus').discord === 'online' && w.server.call('getAccess', 1)?.certainty === 'confirmed', 'Discord'); };
  for (let hour = 0; hour < 4 && !reminders().length; hour++) {
    await online();
    w.server.advance(3_580_000);
    await online();
    w.server.advance(21_000);
    await delay(500);
  }
  assert.equal(reminders().length, 1);
  assert.match(w.discord.dms.find((d) => /still in test mode/.test(d.content)).content, /3 connections would have been refused or held: R\d Hidden \(VPN or proxy\)/);
  await w.finish();
});

test('the safety brake goes back to test mode when regular players are refused', async () => {
  const w = await start();
  await ready(w);
  const regulars = Array.from({ length: 5 }, (_, i) => someone(`Regular ${i}`));
  for (let day = 0; day < 4; day++) {
    for (const p of regulars) assert.equal((await w.connect(p)).text, null);
    await w.settle();
    w.server.advance(DAY);
  }
  for (let i = 0; i < 8; i++) {
    const p = someone(`New ${i}`);
    w.vpn.answers[p.ip] = { vpn: true, sure: 99 };
    assert.match((await w.connect(p)).text, /VPN/);
  }
  await w.settle();
  assert.equal(w.lua('Settings.values.testMode'), false, 'new accounts cannot trigger it');
  for (const p of regulars) w.vpn.answers[p.ip] = { vpn: true, sure: 99 };
  for (const p of regulars) assert.match((await w.connect(p)).text, /VPN/);
  await until(() => w.lua('Settings.values.testMode') === true, 'the brake');
  assert.equal((await w.connect(regulars[0])).text, null);
  await until(() => w.discord.dms.some((d) => /Safety brake/.test(d.content)), 'the message to the Owner');
  await w.restartAdmin();
  await until(() => w.lua('Bans.loaded'), 'the restart');
  assert.equal(w.lua('Settings.values.testMode'), true, 'saved');
  await w.finish();
});

test('hardware IDs that many players share are ignored, and an evader cannot make them worthless', async () => {
  const w = await start();
  await ready(w);
  const common = someone('x').tokens;
  for (let i = 0; i < 4; i++) await w.connect(someone(`Cafe ${i}`, { tokens: [...common.slice(0, 2), ...someone('x').tokens.slice(2)] }));
  await w.settle();
  const bad = someone('Bad', { tokens: [...common.slice(0, 2), ...someone('x').tokens.slice(2)] });
  await ban(w, bad);
  assert.equal((await w.connect(someone('Cafe guest', { tokens: [...common.slice(0, 2), ...someone('x').tokens.slice(2)] }))).text, null);
  for (let i = 0; i < 6; i++) assert.match((await w.connect(someone(`Alt ${i}`, { tokens: bad.tokens }))).text, /You are banned/, `account ${i}`);

  const second = someone('Second');
  await ban(w, second, { reason: 'During test mode' });
  const testMode = async (on) => {
    w.admin.run(`CreateThread(function() Settings.set('testMode', ${on}, 'test') Bans.version = Bans.version + 1 end)`);
    await until(() => w.lua('Settings.values.testMode') === on, 'the switch');
    await w.settle();
  };
  await testMode(true);
  for (let i = 0; i < 6; i++) assert.equal((await w.connect(someone(`Watched ${i}`, { tokens: second.tokens }))).text, null);
  await w.settle();
  await testMode(false);
  assert.match((await w.connect(someone('After test mode', { tokens: second.tokens }))).text, /You are banned/, 'accounts that only got in because of test mode do not count');
  await w.finish();
});

test('linking stops at the limit and Owners are told', async () => {
  const w = await start();
  await ready(w);
  await staff(w, 2, ID.owner, 'Owner');
  assert.equal((await w.call(2, 'protection.setting', { name: 'maxLinks', value: 5 })).ok, true);
  for (const [name, value] of [['maxLinks', 1], ['maxLinks', '5'], ['vpn', 'nuke'], ['testMode', 1], ['_network', 'proven'], ['nothing', true]]) {
    w.server.advance(4000);
    assert.equal((await w.call(2, 'protection.setting', { name, value })).ok, false, `${name} ${value}`);
  }
  const bad = someone('Bad');
  const id = await ban(w, bad);
  for (let i = 0; i < 7; i++) { await w.connect(someone(`Alt ${i}`, { tokens: bad.tokens })); await w.settle(); }
  assert.equal(linked(w, id), 15);
  await until(() => w.discord.dms.some((d) => /Too many accounts/.test(d.content)), 'the message');
  const list = await w.read(2, 'protection.settings');
  assert.equal(list.find((s) => s.name === 'maxLinks').value, 5);
  await w.finish();
});

test('48 players at once, long names and IPv6 are all answered in time', async () => {
  const w = await start();
  await ready(w);
  w.vpn.wait = 300;
  const crowd = Array.from({ length: 48 }, (_, i) => someone(i % 2 ? `${'W'.repeat(300)}${i}` : `\u{1F600}^1<b>${i}</b>'"\\%s`, i % 3 ? {} : { ip: `2a02:810:${i}:1::${i}` }));
  const answers = await Promise.all(crowd.map((p) => w.connect(p)));
  assert.ok(answers.every((c) => c.text === null), 'everyone gets in');
  const slowest = Math.max(...answers.map((c) => c.ms));
  assert.ok(slowest < 2000, `${slowest} ms`);
  await w.settle();
  await until(() => w.database.all("SELECT * FROM dev_admin_seen WHERE kind = 'account'").length >= 48, 'all records', 20_000);
  assert.ok(!/SCRIPT ERROR|stopped with an error/.test(w.server.text()), w.server.text());

  const bad = someone('Bad', { ip: '2a02:810:abc:1::1' });
  await ban(w, bad);
  assert.match((await w.connect(someone('Same home', { ip: '2a02:810:abc:1:9999::7' }))).text, /quick look/, 'one home, another device');
  assert.equal((await w.connect(someone('Next home', { ip: '2a02:810:abc:2::1' }))).text, null);
  await w.finish();
});

test('a missing or changed secret turns hashing off or is reported, and account bans go on', async () => {
  const w = await start(undefined, { dev_admin_hash_secret: '' });
  assert.match(w.server.text(), /WARN {2}Hash secret: The line for dev_admin_hash_secret is missing/);
  await staff(w, 1, ID.senior);
  const bad = someone('Bad');
  await ban(w, bad);
  assert.match((await w.connect(bad)).text, /You are banned/);
  assert.equal((await w.connect(someone('Alt', { tokens: bad.tokens, ip: bad.ip }))).text, null);
  await w.settle();
  assert.equal(w.database.all("SELECT * FROM dev_admin_seen WHERE kind IN ('ip', 'token', 'range')").length, 0);
  assert.equal(w.vpn.requests.length, 0);
  for (const [secret, text] of [['short', /shorter than 32/], ['64_RANDOM_LETTERS_AND_DIGITS_64_RANDOM', /example text/], ['a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6', /PASS {2}Hash secret: Set/], ['zzB2c3D4e5F6g7H8i9J0k1L2m3N4o5P6', /WARN {2}Hash secret: It is not the same as before/], ['a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6', /PASS {2}Hash secret: Set/]]) {
    w.server.convars.dev_admin_hash_secret = secret;
    await w.restartAdmin();
    await until(() => w.lua('Bans.loaded'), 'the restart');
    await w.settle();
    assert.match(await w.report(), text);
  }
  await w.finish();
});

test('a crash halfway through a ban leaves no half ban, and everything survives a restart', async () => {
  const w = await start();
  await ready(w);
  const bad = someone('Bad');
  const id = await ban(w, bad);
  const alt = someone('Alt', { tokens: bad.tokens });
  await w.connect(alt);
  await until(() => linked(w, id) === 3, 'the link');
  const victim = someone('Half');
  await online(w, 30, victim);
  w.database.failOn = /INSERT INTO dev_admin_ban_signals/;
  assert.equal((await w.call(1, 'player.ban', { id: 30, reason: 'Cheating' })).ok, false);
  w.database.failOn = null;
  assert.equal(w.bans().at(-1).state, 'new');
  await w.restartAdmin();
  await until(() => w.lua('Bans.loaded'), 'the restart');
  assert.equal(w.bans().at(-1).state, 'failed');
  assert.equal((await w.connect(victim)).text, null);
  assert.match((await w.connect(bad)).text, /You are banned/);
  assert.match((await w.connect(alt)).text, /You are banned/);
  assert.equal(w.lua('Network.state'), 'proven', 'remembered');
  assert.equal(w.lua('Settings.values.testMode'), false);

  w.admin.run("local real = Rules.decide Rules.decide = function() error('broken on purpose') end");
  const during = await w.connect(someone('During a bug'));
  assert.equal(during.text, null, 'the connection is always finished');
  assert.ok(during.ms < 2500, `${during.ms} ms, at once and not after the last limit`);
  assert.match((await w.connect(bad)).text, /You are banned/);
  assert.match(w.server.text(), /A connection check stopped with an error/);
  await w.finish();
});

test('an Owner who is locked out gets in with one line in server.cfg', async () => {
  const w = await start();
  await ready(w);
  const owner = someone('Locked out');
  await ban(w, owner);
  assert.match((await w.connect(owner)).text, /You are banned/);
  w.server.exec(`add_ace identifier.${owner.identifiers[2]} dev_admin.protection.exempt allow`);
  assert.equal((await w.connect(owner)).text, null);
  const other = someone('Other');
  await ban(w, other, { reason: 'Second ban' });
  const alt = someone('Alt', { tokens: other.tokens });
  w.server.convars.dev_admin_protection = 'accounts';
  assert.equal((await w.connect(alt)).text, null);
  assert.match((await w.connect(other)).text, /You are banned/);
  assert.match(await w.report(), /WARN {2}Ban protection: Limited to accounts/);
  w.server.convars.dev_admin_protection = 'off';
  assert.equal((await w.connect(other)).text, null);
  await w.finish();
});

test('an Owner can confirm the addresses, and old records of players without a ban are deleted', async () => {
  const w = await start();
  const base = someone('Owner');
  await w.enter(1, { ...base, identifiers: [...base.identifiers, `discord:${ID.owner}`] });
  await until(() => w.server.call('getAccess', 1)?.duty?.on, 'duty');
  assert.match((await w.call(1, 'protection.network', { address: '9.9.9.9' })).text, /Does not match/);
  assert.match((await w.call(1, 'protection.network', { address: '192.168.1.2' })).text, /not a public/);
  assert.equal(w.lua('Network.state'), 'learning');
  assert.equal((await w.call(1, 'protection.network', { address: ` ${base.ip} ` })).ok, true);
  assert.equal(w.lua('Network.state'), 'proven');

  const bad = someone('Bad');
  const id = await ban(w, bad);
  await w.connect(someone('Same PC', { tokens: bad.tokens }));
  await w.connect(someone('Visitor'));
  await w.settle();
  const signals = w.database.all('SELECT * FROM dev_admin_ban_signals').length;
  assert.ok(signals >= 6);
  w.server.advance(32 * DAY);
  await hourly(w, () => w.database.all('SELECT * FROM dev_admin_seen').length === 0, 'the clean-up');
  assert.equal(w.database.all('SELECT * FROM dev_admin_ip_checks').length, 0);
  assert.equal(w.database.all('SELECT * FROM dev_admin_ban_signals').length, signals, 'what belongs to a ban stays');
  assert.equal(w.attempts().length, 1);
  assert.match((await w.connect(bad)).text, new RegExp(`Case: B${id}`));
  await w.finish();
});
