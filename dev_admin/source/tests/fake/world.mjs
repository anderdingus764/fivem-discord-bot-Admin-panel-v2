import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import nodeTimers from 'node:timers';
import { fileURLToPath } from 'node:url';
import { delay, until } from '../../../../dev_discord/source/tests/fake/server.mjs';
import * as bot from '../../../../dev_discord/source/tests/fake/world.mjs';
import { Game, Page } from './game.mjs';

const { LuaFactory } = createRequire(import.meta.url)('wasmoon');
const { Parser } = createRequire(import.meta.url)('node-sql-parser');
const parser = new Parser();
const root = fileURLToPath(new URL('../../../', import.meta.url));
export const read = (file) => readFileSync(root + file, 'utf8').replace(/\r\n/g, '\n');
const runtime = readFileSync(new URL('./runtime.lua', import.meta.url), 'utf8');
const factory = new LuaFactory();
export const ID = bot.ID;
export { delay, until };

export function manifestFiles(kind) {
  const text = read('fxmanifest.lua');
  const block = new RegExp(`${kind}s? (?:'([^']+)'|\\{([^}]*)\\})`).exec(text);
  return block ? [...(block[1] ? [block[1]] : [...block[2].matchAll(/'([^']+)'/g)].map((m) => m[1]))] : [];
}

export function lua(value) {
  if (value === null || value === undefined) return 'nil';
  if (typeof value === 'number') return Number.isNaN(value) ? '(0/0)' : !Number.isFinite(value) ? (value > 0 ? 'math.huge' : '-math.huge') : Number.isInteger(value) && Math.abs(value) < 2 ** 53 ? String(BigInt(value)) : String(value);
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return `"${[...Buffer.from(value)].map((b) => `\\${String(b).padStart(3, '0')}`).join('')}"`;
  if (Array.isArray(value)) return `{${value.map(lua).join(',')}}`;
  return `{${Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => `[${lua(k)}]=${lua(v)}`).join(',')}}`;
}
const pack = (args) => `{n=${args.length}${args.map((a, i) => `,[${i + 1}]=${lua(a)}`).join('')}}`;

class Side {
  constructor(world, side, host) {
    Object.assign(this, { world, side, host, alive: true });
  }
  async load(files) {
    const engine = (this.engine = await factory.createEngine());
    const revive = (v) => {
      if (Array.isArray(v)) return v.map(revive);
      if (v && typeof v === 'object') {
        if (v.__fn) return (...args) => this.alive && this.invoke(v.__fn, args);
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]));
      }
      return v;
    };
    const g = engine.global;
    g.set('__side', this.side);
    g.set('__now', (wall) => (wall ? Date.now() : this.world.clock()));
    g.set('__native', (name, json) => {
      const fn = this.host.natives[name];
      if (!fn) throw new Error(`unknown native ${name}`);
      const result = fn(...revive(JSON.parse(json)));
      return pack(Array.isArray(result) && result.many ? result : [result]);
    });
    g.set('__hasExport', (resource, name) => Boolean(this.host.exports(resource)?.[name]));
    g.set('__export', (resource, name, json) => {
      try {
        return pack([this.host.exports(resource)[name](...revive(JSON.parse(json)))]);
      } catch (error) {
        return `{failure=${lua(error.message)}}`;
      }
    });
    engine.doStringSync(runtime);
    for (const [name, source] of files) {
      try {
        engine.doStringSync(source);
      } catch (error) {
        throw new Error(`${name}: ${error.message}`);
      }
    }
    return this;
  }
  run(code) {
    if (!this.alive) return undefined;
    return this.engine.doStringSync(code);
  }
  deliver(name, args, from) {
    this.run(`__deliver(${lua(name)}, ${lua(pack(args))}, ${lua(from)})`);
  }
  invoke(id, args) {
    this.run(`__invoke(${id}, ${lua(pack(args))})`);
  }
  nui(name, body) {
    this.run(`__nui(${lua(name)}, ${lua(lua(body))})`);
  }
  command(name, src, ...args) {
    this.run(`__command(${lua(name)}, ${src}${args.map((a) => `, ${lua(a)}`).join('')})`);
  }
  tick() {
    this.run('__tick()');
  }
  close() {
    this.alive = false;
    this.engine.global.close();
  }
}

class Client {
  constructor(world, src) {
    Object.assign(this, { world, src, notices: [], sent: [], focused: false, paused: false, talking: false, cursor: [0, 0], joinedAt: Date.now(), keys: new Map() });
    Object.assign(this, { written: new Set(), blips: new Map(), taps: new Set(), dark: false, watching: null, time: null, weather: null, pitch: 0, lookingAt: 0, hangs: false });
    this.page = new Page(this);
    this.held = new Set();
    this.axes = new Map();
    this.commands = new Set();
    this.calls = 0;
    const count = (fn) => (...a) => (this.calls++, fn(...a));
    this.natives = {
      ...world.game.clientNatives(this),
      print: (t) => world.server.output.push(t),
      TriggerEvent: () => undefined,
      TriggerServerEvent: (name, ...args) => {
        this.sent.push([name, ...args]);
        world.later(() => world.server.players.has(String(src)) && world.server.fire(name, args, src));
      },
      GetGameTimer: () => world.clock(),
      GetCurrentResourceName: () => 'dev_admin',
      GetResourceState: (n) => world.server.resources[n] ?? 'missing',
      NetworkIsSessionStarted: () => true,
      RegisterCommand: (n) => void this.commands.add(n),
      RegisterKeyMapping: (command, _text, mapper, key) => void this.keys.set(key, { command, mapper }),
      GetControlNormal: count((_p, c) => this.axes.get(c) ?? 0),
      GetDisabledControlNormal: count((_p, c) => this.axes.get(c) ?? 0),
      IsControlPressed: count((_p, c) => this.held.has(c)),
      IsDisabledControlPressed: count((_p, c) => this.held.has(c)),
      NetworkIsPlayerTalking: () => this.talking,
      PlayerId: () => 128,
      IsNuiFocused: () => this.focused,
      IsPauseMenuActive: () => this.paused,
      GetNuiCursorPosition: () => Object.assign([...this.cursor], { many: true }),
    };
    const oxLib = { notify: (d) => void this.notices.push(d) };
    this.exports = (resource) => (resource === 'ox_lib' && world.server.resources.ox_lib === 'started' ? oxLib : undefined);
  }
  async start(change = {}) {
    const files = [...manifestFiles('shared_script'), ...manifestFiles('client_script')].map((f) => [f, change[f] ?? read(f)]);
    this.lua = await new Side(this.world, 'client', this).load(files);
    if (!this.late) this.page.post('ready', {});
  }
  stop() {
    this.lua?.deliver('onResourceStop', ['dev_admin']);
    this.lua?.close();
    this.lua = null;
    this.page.close();
    this.page = new Page(this);
  }
  type(command) {
    assert.ok(this.commands.has(command), `/${command} does not exist`);
    this.lua.command(command, 0);
  }
  pressKey(key = 'F6') {
    this.lua.command(this.keys.get(key).command, 0);
  }
  get open() {
    return this.page.mode === 'panel';
  }
  async panel() {
    if (this.open) return this.page;
    await until(() => this.world.lua('Access.connected'), 'the staff system');
    await delay(30);
    this.world.server.advance(16_000);
    this.type('admin');
    await until(() => this.open && this.focused, 'the panel');
    return this.page;
  }
  async read(topic, args) {
    const w = this.page.watch(topic, args);
    await until(() => w.updates || w.lost, `the page ${topic}`);
    w.stop();
    return w.lost ? { failed: w.lost.message, reason: w.lost.reason } : w.value;
  }
  async do(name, args = {}, calm = true) {
    if (calm) this.world.server.advance(1600);
    return this.page.call(name, args);
  }
  said() {
    return [...this.notices.map((n) => `${n.title}: ${n.description}`), ...this.page.seen.filter((m) => m.type === 'alert').map((m) => `${m.alert.title}: ${m.alert.text}`)].join('\n');
  }
}

let people = 0;
export function someone(name, change = {}) {
  const n = ++people;
  const hex = (length) => (n * 2654435761).toString(16).padStart(12, '0').repeat(12).slice(0, length);
  return {
    name,
    identifiers: [`license:${hex(40)}`, `license2:${hex(39)}b`, `fivem:${700000 + n}`],
    tokens: [2, 3, 4, 5].map((kind) => `${kind}:${`${kind}${hex(63)}`}`),
    ip: `${20 + (n % 60)}.${n % 200}.${(n * 7) % 250}.${1 + (n % 250)}`,
    ...change,
  };
}

class World {
  constructor(parts) {
    Object.assign(this, parts);
    this.clients = new Map();
    this.pending = [];
    const { server } = this;
    this.game = new Game(this);
    server.resources = { dev_discord: 'started', dev_admin: 'stopped', monitor: 'started', ...server.resources };
    const load = server.load.bind(server), leave = server.leave.bind(server);
    server.load = (id, charId) => { this.game.spawn(id); load(id, charId); };
    server.leave = (id) => { leave(id); this.game.remove(id); };
    this.toClients = [];
    this.changes = [];
    this.connections = new Map();
    this.answers = new Map();
    this.number = 0;
    this.secrets = new Set();
    this.dropped = [];
    this.vpn = { answers: {}, status: 200, wait: 0, down: false, requests: [] };
    this.oxBans = { ox_core: 0, ox_lib: 0 };
    const run = this.database.run.bind(this.database);
    this.database.run = (method, sql, params) => {
      if (/information_schema|FROM banned_users/.test(sql)) return this.database.down ? run(method, sql, params) : [{ n: /information_schema/.test(sql) ? 1 : this.oxBans.ox_core }];
      return run(method, sql, params);
    };
    const who = (id) => { assert.equal(typeof id, 'string'); return this.connections.get(id)?.person ?? server.players.get(id); };
    server.neighbours.push({ local: (name, args) => this.admin?.deliver(name, args) });
    const fire = server.fire.bind(server);
    server.fire = (name, args = [], from) => {
      fire(name, args, from);
      this.admin?.deliver(name, args, from);
    };
    this.ticker = nodeTimers.setInterval(() => this.tick(), 5);
    this.natives = {
      ...this.game.server,
      print: (t) => server.output.push(t),
      TriggerEvent: (name, ...args) => { this.changes.push([name, ...args]); this.later(() => this.admin?.deliver(name, args)); },
      GetConvar: (name, standard) => server.convars[name] ?? standard,
      GetNumPlayerIdentifiers: (id) => (who(id) ? who(id).identifiers.length + (who(id).ip ? 1 : 0) : 0),
      GetPlayerIdentifier: (id, i) => [...(who(id)?.identifiers ?? []), ...(who(id)?.ip ? [`ip:${who(id).ip}`] : [])][i] ?? null,
      GetPlayerEndpoint: (id) => who(id)?.ip ?? null,
      GetNumPlayerTokens: (id) => who(id)?.tokens?.length ?? 0,
      GetPlayerToken: (id, i) => who(id)?.tokens?.[i] ?? null,
      IsPrincipalAceAllowed: (principal, ace) => server.check([principal], ace),
      DropPlayer: (id, text) => { this.dropped.push({ id: Number(id), text }); this.later(() => this.leave(Number(id))); },
      PerformHttpRequest: (url, cb) => this.lookup(url, cb),
      jsonEncode: (value) => JSON.stringify(value),
      jsonDecode: (text) => JSON.parse(text),
      deferral: (number, what, text) => this.deferral(number, what, text),
      testAnswer: (number, ...values) => { this.answers.get(number)?.(values); this.answers.delete(number); },
      TriggerClientEvent: (name, target, ...args) => {
        this.toClients.push({ name, target, args });
        this.later(() => { for (const c of this.clients.values()) if (!c.hangs && (target === -1 || target === c.src)) c.lua?.deliver(name, args, 'server'); });
      },
      GetCurrentResourceName: () => 'dev_admin',
      GetResourceState: (n) => server.resources[n] ?? 'missing',
      GetNumResources: () => Object.keys(server.resources).length,
      GetResourceByFindIndex: (i) => Object.keys(server.resources)[i],
      GetGameTimer: () => this.clock(),
      GetPlayers: () => [...server.players.keys()],
      GetPlayerName: (id) => who(id)?.name ?? null,
      GetPlayerIdentifierByType: (id, type) => who(id)?.identifiers.find((x) => x.startsWith(`${type}:`)) ?? null,
      LoadResourceFile: (_r, f) => { try { return read(f); } catch { return null; } },
      RegisterCommand: (name, restricted) => void (this.restricted = { ...this.restricted, [name]: restricted }),
    };
    const oxmysql = Object.fromEntries(['query', 'insert', 'update'].map((method) => [method, (sql, params, cb, resource, isPromise) => {
      assert.ok(resource === 'dev_admin' && isPromise === true);
      this.later(() => {
        let result, error;
        try { result = this.database.run(method, sql, params); } catch (e) { error = e.message; }
        cb(result ?? null, error);
      });
    }]));
    this.exports = (resource) => {
      if (server.resources[resource] !== 'started') return undefined;
      if (resource === 'oxmysql') return oxmysql;
      if (resource === 'ox_core') return this.game.ox_core;
      if (resource === 'ox_inventory') return this.game.ox_inventory;
      if (resource === 'ox_lib') return { dbFindOne: () => ({ n: this.oxBans.ox_lib }) };
      if (resource !== 'dev_discord') return undefined;
      return new Proxy({}, { get: (_t, name) => (server.exported?.has(name) && !this.oldBot ? (...a) => structuredCloneData(server.callAs('dev_admin', name, ...a)) : undefined) });
    };
  }
  clock() {
    return Date.now() - (this.server.bootedAt ?? 0);
  }
  later(fn) {
    this.pending.push(fn);
  }
  tick() {
    for (const fn of this.pending.splice(0)) fn();
    this.game.sync();
    this.admin?.tick();
    for (const c of this.clients.values()) if (!c.hangs) c.lua?.tick();
  }

  async startAdmin(change = {}) {
    this.adminFiles = change;
    this.server.resources.dev_admin = 'started';
    const files = [...manifestFiles('shared_script'), ...manifestFiles('server_script')].map((f) => [f, change[f] ?? read(f).replace("appeal = ''", "appeal = 'discord.gg/test'")]);
    this.admin = await new Side(this, 'server', this).load(files);
    for (const c of this.clients.values()) await c.start(change);
  }
  stopAdmin() {
    this.server.fire('onResourceStop', ['dev_admin']);
    this.server.resources.dev_admin = 'stopped';
    this.admin.close();
    this.admin = null;
    this.pending.length = 0;
    for (const c of this.clients.values()) c.stop();
  }
  async restartAdmin() {
    this.stopAdmin();
    await delay(20);
    await this.startAdmin(this.adminFiles);
  }
  async stopBot() {
    this.server.resources.dev_discord = 'stopping';
    await this.server.stopResource();
    this.server.resources.dev_discord = 'stopped';
  }
  startBot() {
    this.server.resources.dev_discord = 'started';
    this.server.start();
  }
  async restartBot() {
    await this.stopBot();
    this.startBot();
    await until(() => this.server.exported.get('getStatus') && this.server.call('getStatus').ready, 'dev_discord');
  }

  async join(src, name, discordId, { character = true } = {}) {
    this.server.join(src, name, discordId);
    const client = new Client(this, src);
    this.clients.set(src, client);
    if (this.admin) await client.start(this.adminFiles);
    if (character) { await delay(30); this.server.load(src); }
    return client;
  }
  leave(src) {
    this.server.leave(src);
    const c = this.clients.get(src);
    this.clients.delete(src);
    c?.lua?.close();
    c?.page.close();
  }
  async pass(minutes) {
    for (let left = minutes; left > 0; left -= 5) {
      this.server.advance(Math.min(5, left) * 60_000 - 6000);
      await delay(400);
      this.server.advance(6000);
      await delay(80);
    }
  }
  lookup(url, cb) {
    const found = /^https:\/\/proxycheck\.io\/v3\/([0-9a-f.:]+)\?key=([\w-]+)&tag=0&p=0&ver=24-June-2026$/.exec(url);
    assert.ok(found, 'an unexpected request');
    assert.equal(found[2], this.server.convars.dev_admin_vpn_key);
    this.vpn.requests.push(found[1]);
    const { status, wait, down } = this.vpn;
    if (down) return;
    const kind = this.vpn.answers[found[1]] ?? {};
    const body = status === 200 ? JSON.stringify({
      status: 'ok',
      [found[1]]: {
        network: { asn: 'AS1', type: kind.mobile ? 'Wireless' : kind.hosting ? 'Hosting' : 'Residential' },
        detections: { proxy: Boolean(kind.proxy), vpn: Boolean(kind.vpn), tor: false, hosting: Boolean(kind.hosting), scraper: false, compromised: false, anonymous: Boolean(kind.vpn || kind.proxy), confidence: kind.sure ?? null },
        operator: null,
      },
    }) : JSON.stringify({ status: 'denied', message: 'x' });
    const send = () => this.later(() => cb(status, body, {}));
    if (wait) nodeTimers.setTimeout(send, wait); else send();
  }
  deferral(number, what, text) {
    const c = [...this.connections.values()].find((x) => x.number === number);
    if (!c) return;
    if (what === 'done') {
      assert.ok(!c.finished, 'done was called twice');
      Object.assign(c, { finished: true, text: text ?? null, ms: Date.now() - c.from });
    } else {
      assert.ok(!c.finished, `${what} after done`);
      c.steps.push(what);
    }
  }
  async connect(person) {
    const number = ++this.number;
    const c = { number, person, steps: [], from: Date.now(), finished: false };
    for (const secret of [...(person.tokens ?? []), person.ip]) if (secret) this.secrets.add(secret);
    this.connections.set(String(65536 + number), c);
    this.admin.run(`__connect(${65536 + number}, ${lua(person.name)}, ${number})`);
    await until(() => c.finished, `the answer for ${person.name}`);
    assert.equal(c.steps[0], 'defer');
    this.connections.delete(String(65536 + number));
    return c;
  }
  async enter(src, person) {
    const c = await this.connect(person);
    assert.equal(c.text, null, `${person.name} should get in`);
    this.server.players.set(String(src), { name: person.name, identifiers: person.identifiers, tokens: person.tokens, ip: person.ip });
    this.server.fire('playerJoining', ['65535'], src);
    const client = new Client(this, src);
    this.clients.set(src, client);
    await client.start(this.adminFiles);
    this.server.load(src);
    return client;
  }
  async ask(fn, ...args) {
    const number = ++this.number;
    let done = null;
    this.answers.set(number, (values) => { done = values; });
    this.admin.run(`__ask(${number}, ${fn}${args.map((a) => `, ${lua(a)}`).join('')})`);
    await until(() => done, fn);
    return done;
  }
  async call(src, name, args = {}) {
    const [ok, text, reason] = await this.ask('Staff.call', src, name, args);
    return { ok, text, reason };
  }
  async read(src, topic, args) {
    const [ok, value, reason] = await this.ask('Staff.read', src, topic, args);
    return ok ? value : { failed: value, reason };
  }
  lua(code) {
    return this.admin.run(`return ${code}`);
  }
  async settle() {
    await delay(150);
    await until(() => !this.pending.length, 'the last work');
  }
  async prove() {
    for (let i = 1; i <= 5; i++) await this.connect(someone(`Neighbour ${i}`));
    await until(() => this.lua('Network.state') === 'proven', 'real addresses');
    this.vpn.requests.length = 0;
  }
  async live() {
    await this.prove();
    this.admin.run("CreateThread(function() Settings.set('testMode', false, 'test') Bans.version = Bans.version + 1 end)");
    await until(() => this.lua('Settings.values.testMode') === false, 'the end of test mode');
    await this.settle();
  }
  attempts() {
    return this.database.all('SELECT * FROM dev_admin_attempts ORDER BY id');
  }
  bans() {
    return this.database.all('SELECT * FROM dev_admin_punishments ORDER BY id');
  }
  discordLog(name) {
    const channel = this.discord.channel(this.guild, name);
    return [...this.guild.messages.values()].filter((m) => m.channel_id === channel.id).map((m) => JSON.stringify(m)).join('\n');
  }
  shifts() {
    return this.database.all('SELECT * FROM dev_discord_duty_sessions ORDER BY id');
  }
  history() {
    return this.database.all('SELECT * FROM dev_admin_actions ORDER BY id');
  }
  async report() {
    this.server.output.length = 0;
    this.admin.command('dev_admin_report', 0);
    await until(() => /dev_admin report[\s\S]*failed\n=/.test(this.server.text()), 'the report');
    return this.server.text();
  }
  async finish() {
    if (this.admin) this.stopAdmin();
    for (const c of this.clients.values()) {
      c.page.close();
      const e = this.game.ped(c.src);
      if (!e) continue;
      assert.equal(c.focused, false, 'the mouse is free after the resource stopped');
      assert.ok(e.flags.visible !== false && !e.flags.frozen && !e.flags.safe && e.flags.solid !== false && e.flags.alpha === undefined && !c.safe, `${c.src} is left as a normal player: ${JSON.stringify(e.flags)}`);
      assert.ok(!c.dark && c.watching === null && c.blips.size === 0 && c.time === null && c.weather === null, 'nothing of the tools is left');
    }
    nodeTimers.clearInterval(this.ticker);
    const known = new Set(['dev_admin_hash_secret', 'dev_admin_vpn_key'].map((name) => this.server.convars[name]).filter(Boolean));
    const everywhere = [this.server.text(), JSON.stringify(this.toClients), JSON.stringify([...(this.guild?.messages.values() ?? [])])];
    for (const { name } of this.database.all("SELECT name FROM sqlite_master WHERE type = 'table'")) everywhere.push(JSON.stringify(this.database.all(`SELECT * FROM ${name}`)));
    for (const secret of [...this.secrets, ...known]) assert.ok(!everywhere.some((t) => t.includes(secret)), 'an address, hardware ID or secret was stored or shown');
    for (const sql of this.database.statements) {
      if (!/dev_admin_|FROM (vehicles|characters)/.test(sql)) continue;
      assert.doesNotThrow(() => parser.astify(sql.replace(/\?/g, '1'), { database: 'MariaDB' }), sql);
      assert.ok(!/(DELETE FROM|UPDATE) dev_admin_actions/.test(sql), 'the history is append-only');
    }
    const text = JSON.stringify(this.toClients);
    assert.ok(!/license:|discord:\d/.test(text), 'an identifier was sent to a client');
    for (const id of Object.values(ID)) assert.ok(!text.includes(id), 'a Discord ID was sent to a client');
    if (this.server.resources.dev_discord !== 'started') { this.startBot(); await until(() => this.server.exported.get('getStatus') && this.server.call('getStatus').discord === 'online', 'the bot'); }
    await bot.finish(this);
  }
}

function structuredCloneData(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

export async function start(change, convars = {}) {
  const w = new World(await bot.ready());
  Object.assign(w.server.convars, { dev_admin_hash_secret: 'x7Kq2mVd9RzL4pWb8NcT6yHs3GfJ5aXe', dev_admin_vpn_key: '111111-222222-333333-444444', ...convars });
  await w.startAdmin(change);
  await until(() => /dev_admin report[\s\S]*failed\n=/.test(w.server.text()), 'the first report');
  return w;
}
