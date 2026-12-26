import { readFileSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import nodeTimers from 'node:timers';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { Agent, Dispatcher } from 'undici';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (file) => readFileSync(root + file, 'utf8');
const LOCALS = ['setTimeout', 'setInterval', 'setImmediate', 'clearTimeout', 'clearInterval', 'clearImmediate', 'console'];
const bundle = new vm.Script(`(function (${LOCALS.join(', ')}) {${read('dist/server.js')}\n})`, { filename: 'server.js' });
const realNow = Date.now.bind(Date);

export class FakeServer {
  constructor({ discord, database, convars = {}, cfg = true, resources = {} }) {
    this.discord = discord;
    this.database = database;
    this.players = new Map();
    this.output = [];
    this.netEvents = [];
    this.localEvents = [];
    this.offset = 0;
    this.main = 0;
    this.offThread = [];
    this.convars = { version: 'FXServer-master SERVER v1.0.0.38435 linux', sv_maxclients: '48', dev_discord_token: discord?.token ?? '', dev_discord_guild: '700000000000000001', ...convars };
    this.resources = { oxmysql: 'started', ox_lib: 'started', ox_core: 'started', ox_inventory: 'started', 'vMenu.Enhanced': 'started', ...resources };
    this.principals = new Map();
    this.aces = [];
    this.vmenuRefreshes = [];
    this.characters = new Map();
    this.groups = [];
    this.jobs = new Map();
    this.wrongCalls = [];
    this.files = {};
    this.neighbours = [];
    this.invoking = null;
    if (cfg) {
      this.exec('add_ace resource.dev_discord command.add_principal allow');
      this.exec('add_ace resource.dev_discord command.remove_principal allow');
      for (const line of read('config/permissions.cfg').split(/\r?\n/)) if (line.trim() && !line.startsWith('#')) this.exec(line.trim());
    }
    this.installGlobals();
  }

  exec(line) {
    const [command, a, b, c] = line.split(/\s+/);
    if (command === 'add_ace') this.aces.push({ principal: a, object: b, allow: c === 'allow' });
    else if (command === 'add_principal') (this.principals.get(a) ?? this.principals.set(a, new Set()).get(a)).add(b);
    else if (command === 'remove_principal') this.principals.get(a)?.delete(b);
    else throw new Error(`unknown command ${line}`);
  }
  check(start, object) {
    const seen = new Set();
    const walk = (p) => { if (!seen.has(p)) { seen.add(p); for (const parent of this.principals.get(p) ?? []) walk(parent); } };
    [...start, 'builtin.everyone'].forEach(walk);
    const parts = object.split('.');
    for (let i = parts.length; i > 0; i--) {
      const key = parts.slice(0, i).join('.');
      const hits = this.aces.filter((x) => x.object === key && seen.has(x.principal));
      if (hits.length) return hits.every((x) => x.allow);
    }
    return false;
  }
  playerPrincipals(id) {
    const p = this.players.get(String(id));
    return p ? [`player.${id}`, ...p.identifiers.map((x) => `identifier.${x}`)] : [];
  }
  can(id, ace) {
    return this.check(this.playerPrincipals(id), ace);
  }
  groupsOf(id) {
    return [...(this.principals.get(`player.${id}`) ?? [])];
  }

  installGlobals() {
    const self = this;
    const g = globalThis;
    const native = (name, fn) => {
      g[name] = (...args) => {
        if (!self.main) { const e = new Error(`${name} was called off the main thread`); self.offThread.push(e.stack); throw e; }
        return fn(...args);
      };
    };
    native('GetCurrentResourceName', () => 'dev_discord');
    native('GetConvar', (n, d) => self.convars[n] ?? d);
    native('GetConvarInt', (n, d) => Number(self.convars[n] ?? d));
    native('GetResourceState', (n) => self.resources[n] ?? 'missing');
    native('GetResourceMetadata', () => '1.0.0');
    native('GetInvokingResource', () => self.invoking);
    native('LoadResourceFile', (_r, f) => { if (f in self.files) return self.files[f]; try { return read(f); } catch { return null; } });
    native('GetGameTimer', () => Date.now() - self.bootedAt);
    native('DoesPlayerExist', (id) => { if (typeof id !== 'string') throw new Error('player IDs must be strings'); return self.players.has(id); });
    native('GetPlayerName', (id) => self.players.get(id)?.name ?? null);
    native('GetPlayerPing', () => 42);
    native('GetPlayerIdentifierByType', (id, type) => self.players.get(id)?.identifiers.find((x) => x.startsWith(`${type}:`)) ?? null);
    native('GetNumPlayerIndices', () => self.players.size);
    native('GetPlayerFromIndex', (i) => [...self.players.keys()][i]);
    native('IsPlayerAceAllowed', (id, ace) => self.can(id, ace));
    native('IsPrincipalAceAllowed', (p, ace) => self.check([p], ace));
    native('ExecuteCommand', (line) => {
      const name = line.split(' ')[0];
      if (!self.check(['resource.dev_discord'], `command.${name}`)) { self.output.push(`Access denied for command ${name}.`); return; }
      self.exec(line);
    });
    native('RegisterCommand', (name, fn, restricted) => self.commands.set(name, { fn, restricted }));
    native('emitNet', (name, target, ...args) => {
      self.netEvents.push({ name, target, args: structuredClone(args) });
      for (const n of self.neighbours) n.net?.(name, target, structuredClone(args));
    });
    native('emit', (name, ...args) => {
      self.localEvents.push({ name, args: structuredClone(args) });
      if (name === 'vMenu.Enhanced:Permissions:Refresh') self.vmenuRefreshes.push(args[0]);
      for (const n of self.neighbours) n.local?.(name, structuredClone(args));
    });
    g.on = (name, fn) => self.listen(name, fn, false);
    g.onNet = (name, fn) => self.listen(name, fn, true);

    const resourceExports = {
      oxmysql: Object.fromEntries(['query', 'update', 'insert'].map((method) => [method, (sql, params, cb, resource, isPromise) => {
        if (!self.main) throw new Error('export called off the main thread');
        if (resource !== 'dev_discord' || isPromise !== true) throw new Error('unexpected oxmysql call');
        nodeTimers.setImmediate(() => {
          let result, error;
          try { result = self.database.run(method, sql, params); } catch (e) { error = e.message; }
          cb(result ?? null, error);
        });
      }])),
      ox_core: { GetPlayer: (id) => (self.players.has(String(id)) ? { source: id, charId: self.characters.get(Number(id)) } : undefined), CallPlayer: (id, method, key) => {
        if (!self.characters.get(Number(id))) return void self.wrongCalls.push(id);
        return method !== 'get' ? undefined : key === 'name' ? 'Alex Stone' : key === 'activeGroup' ? self.jobs.get(Number(id)) : undefined;
      } },
    };
    g.GlobalState = { get groups() { if (!self.main) throw new Error('GlobalState was read off the main thread'); return [...self.groups]; } };
    g.exports = new Proxy(function () {}, { get: (_t, k) => resourceExports[k], apply: (_t, _s, [name, fn]) => void self.exported.set(name, fn) });
    const real = createRequire(import.meta.url);
    this.required = new Set();
    g.require = (id) => {
      this.required.add(id);
      if (!isBuiltin(id)) throw Object.assign(new Error(`Cannot find module '${id}'`), { code: 'MODULE_NOT_FOUND' });
      return real(id);
    };
    const print = (...a) => self.output.push(a.join(' '));
    g.console = { ...self.realConsole ?? (FakeServer.realConsole ??= console), log: print, warn: print, error: print, info: print };

    self.timers = new Map();
    let id = 0;
    const make = (cb, ms, repeat, args) => {
      if (typeof cb !== 'function') throw new TypeError('Callback must be a function');
      const t = { id: ++id, unref() { return this; }, ref() { return this; }, hasRef: () => true, refresh() { const x = self.timers.get(this.id); if (x) x.last = Date.now(); return this; }, [Symbol.toPrimitive]() { return this.id; } };
      self.timers.set(t.id, { cb, args, ms: ms > 1 ? ms : 0, repeat, last: Date.now() });
      if (!(ms > 1)) self.soon();
      return t;
    };
    const clear = (t) => { if (t) self.timers.delete(t.id); };
    g.setTimeout = (cb, ms, ...a) => make(cb, ms, false, a);
    g.setInterval = (cb, ms, ...a) => make(cb, ms, true, a);
    g.setImmediate = (cb, ...a) => make(cb, 0, false, a);
    g.clearTimeout = g.clearInterval = g.clearImmediate = clear;
    Date.now = () => realNow() + self.offset;

    const symbol = Symbol.for('undici.globalDispatcher.1');
    const agent = new Agent({ keepAliveTimeout: 100 });
    this.agent = agent;
    const port = () => this.discord.port;
    class Redirect extends Dispatcher {
      dispatch(options, handler) {
        const origin = String(options.origin);
        if (origin !== 'https://discord.com') throw new Error(`unexpected request to ${origin}`);
        return agent.dispatch({ ...options, origin: `http://127.0.0.1:${port()}` }, handler);
      }
    }
    globalThis[symbol] = new Redirect();
  }

  onMain(fn) {
    this.main++;
    try { return fn(); } finally { this.main--; }
  }
  listen(name, fn, net) {
    const list = this.events.get(name) ?? [];
    list.push({ fn, net });
    this.events.set(name, list);
  }
  fire(name, args = [], from) {
    this.onMain(() => {
      for (const { fn, net } of this.events.get(name) ?? []) {
        if (from !== undefined && !net && !name.startsWith('player')) { this.output.push(`Event ${name} was not safe for net`); continue; }
        globalThis.source = from ?? '';
        fn(...args);
        globalThis.source = null;
      }
    });
  }
  tick() {
    const now = Date.now();
    this.onMain(() => {
      for (const [id, t] of [...this.timers]) {
        if (!this.timers.has(id) || (t.ms && now - t.last <= t.ms)) continue;
        if (t.repeat) t.last = now; else this.timers.delete(id);
        try { t.cb(...t.args); } catch (e) { this.output.push(`SCRIPT ERROR ${e.stack}`); }
      }
    });
  }

  soon() {
    if (this.early || !this.ticker) return;
    this.early = nodeTimers.setImmediate(() => {
      this.early = null;
      if (!this.ticker) return;
      this.tick();
      for (const t of this.timers.values()) if (t.ms <= 1 && !t.repeat) return this.soon();
    });
  }

  start(config = this.config, community = this.community) {
    this.config = config;
    this.community = community;
    this.events = new Map();
    this.commands = new Map();
    this.exported = new Map();
    this.bootedAt ??= Date.now();
    this.began = this.output.length;
    this.ticker = nodeTimers.setInterval(() => this.tick(), 5);
    delete globalThis.DevDiscordConfig;
    delete globalThis.DevDiscordCommunity;
    this.onMain(() => {
      vm.runInThisContext(config ?? read('config/config.js'));
      vm.runInThisContext(community ?? read('config/community.js'));
      const life = (this.life = { alive: true });
      const own = (name) => (...a) => (life.alive ? globalThis[name](...a) : undefined);
      const log = (...a) => life.alive && globalThis.console.log(...a);
      bundle.runInThisContext()(...LOCALS.map((name) => (name === 'console' ? { log, warn: log, error: log, info: log } : own(name))));
    });
  }
  async stopResource() {
    this.fire('onResourceStop', ['dev_discord']);
    await delay(60);
    this.life.alive = false;
    nodeTimers.clearInterval(this.ticker);
    this.ticker = null;
    this.timers.clear();
  }
  async restart() {
    await this.stopResource();
    this.start();
  }
  async crash({ whole = false } = {}) {
    this.life.alive = false;
    nodeTimers.clearInterval(this.ticker);
    this.ticker = null;
    this.timers.clear();
    this.crashes = (this.crashes ?? 0) + 1;
    this.discord.token = this.convars.dev_discord_token = `${this.discord.token}${this.crashes}`;
    for (const ws of this.discord.wss.clients) ws.terminate();
    if (whole) {
      for (const id of this.players.keys()) this.principals.delete(`player.${id}`);
      this.players.clear();
      this.characters.clear();
      this.jobs.clear();
      this.bootedAt = undefined;
    }
    await delay(30);
  }

  join(id, name, discordId, extra = []) {
    this.players.set(String(id), { name, identifiers: [`license:${String(id).padStart(40, 'a')}`, ...(discordId ? [`discord:${discordId}`] : []), ...extra] });
    this.fire('playerJoining', ['65535'], id);
  }
  load(id, charId = 100 + Number(id)) {
    this.characters.set(Number(id), charId);
    this.fire('ox:playerLoaded', [Number(id), Number(id), charId]);
  }
  leave(id) {
    this.fire('playerDropped', ['Exiting'], id);
    this.players.delete(String(id));
    this.characters.delete(Number(id));
    this.jobs.delete(Number(id));
  }
  job(id, group) {
    const before = this.jobs.get(Number(id));
    if (group) {
      this.jobs.set(Number(id), group);
      this.fire('ox:setActiveGroup', [Number(id), group, before]);
    } else {
      this.jobs.delete(Number(id));
      this.fire('ox:setGroup', [Number(id), before, null]);
    }
  }
  call(name, ...args) {
    return this.callAs('dev_admin', name, ...args);
  }
  callAs(resource, name, ...args) {
    const before = this.invoking;
    this.invoking = resource;
    try { return this.onMain(() => this.exported.get(name)(...args)); } finally { this.invoking = before; }
  }
  ask(name, ...args) {
    return new Promise((resolve) => this.call(name, ...args, resolve));
  }
  advance(ms) {
    this.offset += ms;
  }
  text() {
    return this.output.join('\n').replace(/\^\d/g, '');
  }
  sent(id, name) {
    return this.netEvents.filter((e) => String(e.target) === String(id) && e.name === name);
  }
}

export async function until(check, what, ms = 12_000) {
  const end = realNow() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (realNow() > end) throw new Error(`timed out waiting for ${what}`);
    await delay(15);
  }
}
export { delay };
