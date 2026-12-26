import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocketServer } from 'ws';

const EPOCH = 1420070400000n;
let counter = 0n;
export const snowflake = (at = Date.now()) => (((BigInt(at) - EPOCH) << 22n) | (counter++ & 0x3fffffn)).toString();

const P = { admin: 1n << 3n, manageChannels: 1n << 4n, view: 1n << 10n, send: 1n << 11n, embed: 1n << 14n, attach: 1n << 15n, history: 1n << 16n, mention: 1n << 17n, connect: 1n << 20n, manageRoles: 1n << 28n, publicThreads: 1n << 35n, privateThreads: 1n << 36n, threadSend: 1n << 38n };
export const PERMS = P;
const NEEDED = P.view | P.send | P.embed | P.attach | P.history | P.connect | P.manageChannels | P.manageRoles;
const INVITED = NEEDED | P.mention | P.publicThreads | P.threadSend;
export const LEAST = NEEDED;
const FILE_LIMIT = 10 * 1024 * 1024;

function readMultipart(raw, boundary) {
  const parts = [];
  const mark = Buffer.from(`--${boundary}`);
  let at = raw.indexOf(mark);
  while (at >= 0) {
    const next = raw.indexOf(mark, at + mark.length);
    if (next < 0) break;
    const part = raw.subarray(at + mark.length + 2, next - 2);
    const split = part.indexOf('\r\n\r\n');
    parts.push({ head: part.subarray(0, split).toString('utf8'), data: Buffer.from(part.subarray(split + 4)) });
    at = next;
  }
  const json = parts.find((p) => /name="payload_json"/.test(p.head));
  const body = json ? JSON.parse(json.data.toString('utf8')) : {};
  body.__files = parts.flatMap((p) => {
    const m = /name="files\[(\d+)\]"; filename="([^"]+)"/.exec(p.head);
    return m ? [{ index: m[1], name: m[2], data: p.data, text: p.data.toString('utf8') }] : [];
  });
  return body;
}

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class FakeDiscord {
  constructor(options = {}) {
    this.token = options.token ?? 'MTAwMDAwMDAwMDAwMDAwMDAwMA.GfakeX.abcdefghijklmnopqrstuvwxyz0123456789AB';
    this.membersIntent = options.membersIntent ?? true;
    this.appId = '900000000000000001';
    this.ownerId = '500000000000000001';
    this.guilds = new Map();
    this.sessions = new Set();
    this.identifies = 0;
    this.maxSessions = 0;
    this.requests = [];
    this.responses = new Map();
    this.down = false;
    this.failAfter = null;
    this.creations = 0;
    this.dms = [];
    this.left = [];
    this.pings = [];
    this.rolePings = [];
    this.userPings = [];
    this.commands = [];
  }

  async start() {
    this.server = http.createServer((req, res) => void this.onHttp(req, res));
    this.wss = new WebSocketServer({ server: this.server });
    this.wss.on('connection', (ws) => this.onSocket(ws));
    await new Promise((r) => this.server.listen(0, '127.0.0.1', r));
    this.port = this.server.address().port;
    return this;
  }

  async stop() {
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
    this.server.closeAllConnections();
    await new Promise((r) => this.server.close(r));
  }

  addGuild({ id = '700000000000000001', name = 'Test Discord', invited = true, botPosition, botPermissions = INVITED, features = [], sharedPositions = false } = {}) {
    const g = { id, name, ownerId: this.ownerId, roles: new Map(), channels: new Map(), threads: new Map(), messages: new Map(), members: new Map(), invited: false, botPermissions, features, sharedPositions };
    const everyone = P.view | P.send | P.embed | P.attach | P.history | P.connect | P.publicThreads | P.privateThreads | P.threadSend;
    g.roles.set(id, { id, name: '@everyone', permissions: everyone.toString(), position: 0, color: 0, colors: { primary_color: 0 }, hoist: false, managed: false, mentionable: false, flags: 0 });
    this.guilds.set(id, g);
    this.addMember(g, this.ownerId, 'the_owner');
    if (invited) this.invite(g, botPosition);
    return g;
  }

  invite(g, position) {
    g.invited = true;
    const role = { id: snowflake(), name: 'Dev Control', permissions: g.botPermissions.toString(), position: 1, color: 0, colors: { primary_color: 0 }, hoist: false, managed: true, mentionable: false, flags: 0, tags: { bot_id: this.appId } };
    this.insertRole(g, role, position ?? 1);
    g.botRole = role.id;
    g.members.set(this.appId, this.memberObject(this.appId, 'Dev Control', [role.id], true));
    this.dispatch('GUILD_CREATE', this.guildPayload(g));
  }

  insertRole(g, role, position) {
    if (!g.sharedPositions) for (const r of g.roles.values()) if (r.position >= position) r.position++;
    role.position = position;
    g.roles.set(role.id, role);
  }

  memberObject(id, username, roles = [], bot = false) {
    return { user: { id, username, global_name: null, discriminator: '0', avatar: null, bot }, roles, joined_at: new Date().toISOString(), deaf: false, mute: false, flags: 0, nick: null, avatar: null, permissions: '0' };
  }

  addMember(g, id, username, roles = []) {
    g.members.set(id, this.memberObject(id, username, roles));
    this.dispatch('GUILD_MEMBER_ADD', { ...g.members.get(id), guild_id: g.id });
  }

  removeMember(g, id) {
    const m = g.members.get(id);
    g.members.delete(id);
    this.dispatch('GUILD_MEMBER_REMOVE', { guild_id: g.id, user: m.user });
  }

  setRoles(g, id, roles) {
    const m = g.members.get(id);
    m.roles = roles;
    this.dispatch('GUILD_MEMBER_UPDATE', { guild_id: g.id, ...m });
  }

  role(g, name) {
    return [...g.roles.values()].find((r) => r.name === name);
  }
  static plain(name) {
    return name.split('┃').at(-1);
  }
  channel(g, name) {
    return [...g.channels.values()].find((c) => FakeDiscord.plain(c.name) === name);
  }
  messagesIn(g, name) {
    const c = this.channel(g, name);
    return [...g.messages.values()].filter((m) => m.channel_id === c?.id);
  }
  canIn(g, channel, memberRoles, bit, memberId = 'x') {
    let base = BigInt(g.roles.get(g.id).permissions);
    for (const r of memberRoles) base |= BigInt(g.roles.get(r)?.permissions ?? 0);
    const find = (id) => channel.permission_overwrites.find((o) => o.id === id);
    const e = find(g.id);
    if (e) base = (base & ~BigInt(e.deny)) | BigInt(e.allow);
    let allow = 0n, deny = 0n;
    for (const r of memberRoles) { const o = find(r); if (o) { allow |= BigInt(o.allow); deny |= BigInt(o.deny); } }
    base = (base & ~deny) | allow;
    const m = find(memberId);
    if (m) base = (base & ~BigInt(m.deny)) | BigInt(m.allow);
    return (base & P.view) !== 0n && (base & bit) !== 0n;
  }

  deleteRole(g, id) {
    g.roles.delete(id);
    for (const m of g.members.values()) m.roles = m.roles.filter((r) => r !== id);
    for (const c of g.channels.values()) c.permission_overwrites = c.permission_overwrites.filter((o) => o.id !== id);
    this.dispatch('GUILD_ROLE_DELETE', { guild_id: g.id, role_id: id });
  }
  deleteChannel(g, id) {
    const c = g.channels.get(id);
    g.channels.delete(id);
    for (const [mid, m] of g.messages) if (m.channel_id === id) g.messages.delete(mid);
    this.dispatch('CHANNEL_DELETE', c);
  }

  guildPayload(g) {
    return {
      id: g.id, name: g.name, owner_id: g.ownerId, icon: null, features: g.features, emojis: [], stickers: [], roles: [...g.roles.values()], channels: [...g.channels.values()],
      members: [g.members.get(this.appId)].filter(Boolean), member_count: g.members.size, threads: [], voice_states: [], presences: [], stage_instances: [], guild_scheduled_events: [], soundboard_sounds: [],
      large: false, unavailable: false, joined_at: new Date().toISOString(), preferred_locale: 'en-US', premium_tier: 0, nsfw_level: 0, verification_level: 1, default_message_notifications: 1,
      explicit_content_filter: 0, mfa_level: 0, system_channel_flags: 0, afk_timeout: 300, afk_channel_id: null, premium_progress_bar_enabled: false, max_members: 500000,
    };
  }

  onSocket(ws) {
    if (this.down) return ws.terminate();
    const send = (op, d, t = null) => ws.readyState === 1 && ws.send(JSON.stringify({ op, d, t, s: t ? ++ws.seq : null }));
    ws.seq = 0;
    ws.push = send;
    send(10, { heartbeat_interval: 250 });
    ws.on('message', (raw) => {
      const { op, d } = JSON.parse(raw);
      if (op === 1) return !this.silent && send(11, null);
      if (op === 2) {
        this.identifies++;
        if (d.token !== this.token) return ws.close(4004);
        if (!this.membersIntent) return ws.close(4014);
        ws.intents = d.intents;
        this.sessions.add(ws);
        this.maxSessions = Math.max(this.maxSessions, this.sessions.size);
        const joined = [...this.guilds.values()].filter((g) => g.invited);
        send(0, { v: 10, user: { id: this.appId, username: 'Dev Control', discriminator: '0', avatar: null, bot: true, flags: 0 }, guilds: joined.map((g) => ({ id: g.id, unavailable: true })), session_id: `s${this.identifies}`, resume_gateway_url: `ws://127.0.0.1:${this.port}`, application: { id: this.appId, flags: 1 << 15 }, shard: [0, 1] }, 'READY');
        for (const g of joined) send(0, this.guildPayload(g), 'GUILD_CREATE');
        return undefined;
      }
      if (op === 6) return send(9, false);
      if (op === 8) {
        const g = this.guilds.get(d.guild_id);
        const ids = d.user_ids ? [d.user_ids].flat() : null;
        const members = [...g.members.values()].filter((m) => !ids || ids.includes(m.user.id));
        const missing = (ids ?? []).filter((id) => !g.members.has(id));
        return send(0, { guild_id: g.id, members, chunk_index: 0, chunk_count: 1, not_found: missing, nonce: d.nonce }, 'GUILD_MEMBERS_CHUNK');
      }
      return undefined;
    });
    ws.on('close', () => this.sessions.delete(ws));
  }

  dispatch(t, d) {
    for (const ws of this.sessions) ws.push(0, d, t);
  }

  goDown() {
    this.down = true;
    for (const ws of this.wss.clients) ws.terminate();
  }
  comeBack() {
    this.down = false;
  }

  async onHttp(req, res) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (this.down) return req.socket.destroy();
    const url = new URL(req.url, 'http://x');
    const path = decodeURIComponent(url.pathname).replace(/^\/api\/v10/, '');
    let body = Buffer.concat(chunks);
    const type = req.headers['content-type'] ?? '';
    if (type.includes('multipart')) {
      body = readMultipart(body, /boundary=("?)([^";]+)\1/.exec(type)[2]);
      const [first] = body.__files;
      if (first) body.__file = first;
    } else body = body.length ? JSON.parse(body.toString()) : undefined;
    const auth = req.headers.authorization;
    this.requests.push({ method: req.method, path, body, auth });
    try {
      if (!path.startsWith('/interactions/') && !path.startsWith('/webhooks/') && auth !== `Bot ${this.token}`) throw new ApiError(401, 0, '401: Unauthorized');
      const out = await this.route(req.method, path, body, url.searchParams);
      res.writeHead(out === undefined ? 204 : 200, out === undefined ? {} : { 'content-type': 'application/json' });
      res.end(out === undefined ? undefined : JSON.stringify(out));
    } catch (e) {
      if (!(e instanceof ApiError)) { console.error('fake discord bug', req.method, path, e); }
      if (e.code === 'drop') return req.socket.destroy();
      res.writeHead(e.status ?? 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: e.code ?? 0, message: e.message }));
    }
    return undefined;
  }

  async route(method, path, body, query) {
    const is = (m, re) => (method === m ? re.exec(path) : null);
    let m;
    if (is('GET', /^\/applications\/@me$/)) return { id: this.appId, name: 'Dev Control', flags: this.membersIntent ? 1 << 15 : 0 };
    if (is('GET', /^\/gateway\/bot$/)) return { url: `ws://127.0.0.1:${this.port}`, shards: 1, session_start_limit: { total: 1000, remaining: 999, reset_after: 0, max_concurrency: 1 } };
    if ((m = is('DELETE', /^\/users\/@me\/guilds\/(\d+)$/))) { this.left.push(m[1]); this.guilds.get(m[1]).invited = false; this.dispatch('GUILD_DELETE', { id: m[1] }); return undefined; }
    if (is('POST', /^\/users\/@me\/channels$/)) return { id: `8${body.recipient_id.slice(1)}`, type: 1, recipients: [{ id: body.recipient_id, username: 'x', discriminator: '0', avatar: null }] };
    if ((m = is('PUT', /^\/applications\/(\d+)\/guilds\/(\d+)\/commands$/))) { this.commands = body; this.commandPuts = (this.commandPuts ?? 0) + 1; return body.map((c, i) => ({ ...c, id: `60000000000000000${i}`, application_id: m[1], guild_id: m[2], version: '1', type: 1, options: c.options ?? [] })); }
    if ((m = is('POST', /^\/interactions\/(\d+)\/([\w-]+)\/callback$/))) return this.onCallback(m[1], body);
    if ((m = is('PATCH', /^\/webhooks\/\d+\/([\w-]+)\/messages\/@original$/))) { this.checkMessage(body); return this.onEdit(m[1], body); }

    if ((m = /^\/guilds\/(\d+)(\/.*)?$/.exec(path))) {
      const g = this.guilds.get(m[1]);
      if (!g?.invited) throw new ApiError(403, 50001, 'Missing Access');
      return this.guildRoute(method, g, m[2] ?? '', body);
    }
    if ((m = /^\/channels\/(\d+)(\/.*)?$/.exec(path))) return this.channelRoute(method, m[1], m[2] ?? '', body, query);
    throw new ApiError(404, 0, `No fake route for ${method} ${path}`);
  }

  creating() {
    if (this.failAfter !== null && this.creations >= this.failAfter) this.failed = true;
    if (this.failAfter !== null && this.creations >= this.failAfter) throw new ApiError(500, 'drop', 'connection lost');
    this.creations++;
  }
  created() {
    if (this.loseAnswerAt !== this.creations) return;
    if (this.loseAnswerOnly) throw new ApiError(502, 0, 'bad gateway');
    { this.down = true; throw new ApiError(500, 'drop', 'answer lost'); }
  }

  botTop(g) {
    return Math.max(...g.members.get(this.appId).roles.map((r) => g.roles.get(r)?.position ?? 0));
  }
  need(g, bit) {
    let bits = 0n;
    for (const r of [g.id, ...g.members.get(this.appId).roles]) bits |= BigInt(g.roles.get(r).permissions);
    if (!(bits & bit)) throw new ApiError(403, 50013, 'Missing Permissions');
    return bits;
  }
  checkOverwrites(g, list) {
    const bits = this.need(g, P.manageChannels);
    for (const o of list ?? []) {
      if (((BigInt(o.allow) | BigInt(o.deny)) & ~bits) !== 0n) throw new ApiError(403, 50013, 'Missing Permissions');
      if (o.type === 0 && !g.roles.has(o.id)) throw new ApiError(400, 10011, 'Unknown Role');
    }
  }

  guildRoute(method, g, rest, body) {
    let m;
    if (rest === '/roles' && method === 'GET') return [...g.roles.values()];
    if (rest === '/roles' && method === 'POST') {
      const bits = this.need(g, P.manageRoles);
      if (BigInt(body.permissions ?? 0) & ~bits) throw new ApiError(403, 50013, 'Missing Permissions');
      if (g.roles.size >= 250) throw new ApiError(400, 30005, 'Maximum number of server roles reached (250)');
      this.checkLook(g, body);
      this.creating();
      const role = { id: snowflake(), name: body.name, permissions: body.permissions ?? '0', position: 1, color: body.colors?.primary_color ?? 0, colors: body.colors, unicode_emoji: body.unicode_emoji ?? null, hoist: !!body.hoist, managed: false, mentionable: !!body.mentionable, flags: 0 };
      this.insertRole(g, role, 1);
      this.dispatch('GUILD_ROLE_CREATE', { guild_id: g.id, role });
      this.created();
      return role;
    }
    if (rest === '/roles' && method === 'PATCH') {
      this.need(g, P.manageRoles);
      const top = this.botTop(g);
      for (const { id, position } of body) if (g.roles.get(id).position >= top || position >= top) throw new ApiError(403, 50013, 'Missing Permissions');
      for (const { id, position } of body) g.roles.get(id).position = position;
      const positions = [...g.roles.values()].map((r) => r.position);
      if (new Set(positions).size !== positions.length) this.tiedRoles = true;
      for (const { id } of body) this.dispatch('GUILD_ROLE_UPDATE', { guild_id: g.id, role: g.roles.get(id) });
      return [...g.roles.values()];
    }
    if ((m = /^\/roles\/(\d+)$/.exec(rest)) && method === 'PATCH') {
      const role = g.roles.get(m[1]);
      if (!role) throw new ApiError(404, 10011, 'Unknown Role');
      this.need(g, P.manageRoles);
      if (role.position >= this.botTop(g)) throw new ApiError(403, 50013, 'Missing Permissions');
      this.checkLook(g, body);
      Object.assign(role, body);
      this.dispatch('GUILD_ROLE_UPDATE', { guild_id: g.id, role });
      return role;
    }
    if (rest === '/channels' && method === 'PATCH') {
      this.need(g, P.manageChannels);
      if (this.refuseOrder) throw new ApiError(403, 50013, 'Missing Permissions');
      for (const { id, position } of body) { const c = g.channels.get(id); if (!c) throw new ApiError(400, 50035, 'unknown channel'); c.position = position; }
      for (const { id } of body) this.dispatch('CHANNEL_UPDATE', g.channels.get(id));
      return undefined;
    }
    if (rest === '/channels' && method === 'GET') return [...g.channels.values()];
    if (rest === '/channels' && method === 'POST') {
      this.checkOverwrites(g, body.permission_overwrites);
      this.checkChannel(body);
      if (g.channels.size >= 500) throw new ApiError(400, 30013, 'Maximum number of server channels reached (500)');
      this.creating();
      const c = { id: snowflake(), guild_id: g.id, name: body.name, type: body.type ?? 0, parent_id: body.parent_id ?? null, topic: body.topic ?? null, position: g.channels.size, nsfw: false, rate_limit_per_user: body.rate_limit_per_user ?? 0, user_limit: body.user_limit ?? 0, permission_overwrites: body.permission_overwrites ?? [], born: structuredClone(body.permission_overwrites ?? []) };
      if (c.parent_id && [...g.channels.values()].filter((x) => x.parent_id === c.parent_id).length >= 50) throw new ApiError(400, 50035, 'Maximum number of channels in category reached');
      g.channels.set(c.id, c);
      this.dispatch('CHANNEL_CREATE', c);
      this.created();
      return c;
    }
    if ((m = /^\/members\/(\d+)$/.exec(rest))) {
      const member = g.members.get(m[1]);
      if (!member) throw new ApiError(404, 10007, 'Unknown Member');
      if (method === 'GET') return member;
      if (method === 'PATCH') {
        this.need(g, P.manageRoles);
        if (this.refuseRolesOf === m[1]) throw new ApiError(403, 50013, 'Missing Permissions');
        body.roles = [...new Set(body.roles)].filter((r) => r !== g.id);
        const changed = [...body.roles.filter((r) => !member.roles.includes(r)), ...member.roles.filter((r) => !body.roles.includes(r))];
        this.checkAssign(g, changed);
        this.setRoles(g, m[1], body.roles);
        return member;
      }
    }
    if ((m = /^\/members\/(\d+)\/roles\/(\d+)$/.exec(rest))) {
      const member = g.members.get(m[1]);
      if (!member) throw new ApiError(404, 10007, 'Unknown Member');
      this.need(g, P.manageRoles);
      this.checkAssign(g, [m[2]]);
      this.setRoles(g, m[1], method === 'PUT' ? [...new Set([...member.roles, m[2]])] : member.roles.filter((r) => r !== m[2]));
      return undefined;
    }
    throw new ApiError(404, 0, `No fake guild route ${method} ${rest}`);
  }

  checkLook(g, body) {
    if (body.colors?.secondary_color != null && !g.features.includes('ENHANCED_ROLE_COLORS')) throw new ApiError(400, 50035, 'no gradient colors here');
    if (body.unicode_emoji != null && (!g.features.includes('ROLE_ICONS') || this.refuseIcons)) throw new ApiError(400, 50035, 'no role icons here');
  }
  checkChannel(body) {
    const bad = (why) => { throw new ApiError(400, 50035, `Invalid Form Body: ${why}`); };
    if (body.name !== undefined && (body.name.length < 1 || body.name.length > 100)) bad('channel name');
    if ((body.type ?? 0) === 0 && body.name && /[A-Z\s]/.test(body.name)) bad('text channel names have no capitals or spaces');
    if ((body.topic?.length ?? 0) > 1024) bad('topic');
    if ((body.rate_limit_per_user ?? 0) < 0 || (body.rate_limit_per_user ?? 0) > 21600) bad('slowmode');
    if ((body.user_limit ?? 0) < 0 || (body.user_limit ?? 0) > 99) bad('user limit');
  }

  checkAssign(g, roles) {
    for (const id of roles) {
      const role = g.roles.get(id);
      if (!role) throw new ApiError(404, 10011, 'Unknown Role');
      if (role.managed || role.position >= this.botTop(g)) throw new ApiError(403, 50013, 'Missing Permissions');
    }
  }

  channelRoute(method, id, rest, body, query) {
    if (id.startsWith('8')) { this.checkMessage(body); this.dms.push({ to: `5${id.slice(1)}`, ...body }); return this.message(id, body); }
    const g = [...this.guilds.values()].find((x) => x.channels.has(id) || x.threads.has(id));
    if (!g) throw new ApiError(404, 10003, 'Unknown Channel');
    const thread = g.threads.get(id);
    const c = thread ? g.channels.get(thread.parent_id) : g.channels.get(id);
    if (!c) throw new ApiError(404, 10003, 'Unknown Channel');
    const me = g.members.get(this.appId);
    const allowed = (bit) => this.canIn(g, c, me.roles, bit, this.appId);
    if (!allowed(P.view)) throw new ApiError(403, 50001, 'Missing Access');
    let m;
    if (thread && rest === '') {
      if (method === 'GET') return thread;
      if (method === 'PATCH') { Object.assign(thread.thread_metadata, body.archived === undefined ? {} : { archived: body.archived }); return thread; }
    }
    if ((m = /^(?:\/messages\/(\d+))?\/threads$/.exec(rest)) && method === 'POST') {
      if (!allowed(P.publicThreads)) throw new ApiError(403, 50013, 'Missing Permissions');
      if (!body.name || body.name.length > 100) throw new ApiError(400, 50035, 'thread name');
      if (!m[1] && body.type !== 11) throw new ApiError(400, 50035, 'only public threads are expected');
      if (m[1] && [...g.threads.values()].some((t) => t.id === m[1])) throw new ApiError(400, 160004, 'A thread has already been created for this message');
      if (m[1] && !g.messages.has(m[1])) throw new ApiError(404, 10008, 'Unknown Message');
      this.creating();
      const t = { id: m[1] ?? snowflake(), guild_id: g.id, parent_id: c.id, owner_id: this.appId, name: body.name, type: 11, last_message_id: null, message_count: 0, member_count: 1, rate_limit_per_user: 0, total_message_sent: 0, flags: 0, thread_metadata: { archived: false, auto_archive_duration: body.auto_archive_duration ?? 4320, archive_timestamp: new Date().toISOString(), locked: false, create_timestamp: new Date().toISOString() } };
      g.threads.set(t.id, t);
      this.dispatch('THREAD_CREATE', { ...t, newly_created: true });
      this.created();
      return t;
    }
    if (rest === '') {
      if (method === 'GET') return c;
      if (method === 'PATCH') { this.checkChannel({ ...body, type: c.type }); if (this.refuseEdit === c.id) throw new ApiError(403, 50013, 'Missing Permissions'); if (body.permission_overwrites) this.checkOverwrites(g, body.permission_overwrites); Object.assign(c, body); this.dispatch('CHANNEL_UPDATE', c); return c; }
    }
    if ((m = /^\/permissions\/(\d+)$/.exec(rest))) {
      this.need(g, P.manageChannels);
      c.permission_overwrites = c.permission_overwrites.filter((o) => o.id !== m[1]);
      if (method === 'PUT') { const o = { id: m[1], type: body.type, allow: body.allow, deny: body.deny }; this.checkOverwrites(g, [o]); c.permission_overwrites.push(o); }
      this.dispatch('CHANNEL_UPDATE', c);
      return undefined;
    }
    if (rest === '/messages' && method === 'POST') {
      if (!allowed(thread ? P.threadSend : P.send)) throw new ApiError(403, 50013, 'Missing Permissions');
      if (body.__files?.length && !allowed(P.attach)) throw new ApiError(403, 50013, 'Missing Permissions');
      if (thread) thread.thread_metadata.archived = false;
      this.checkMessage(body);
      if (!body.content && !body.embeds?.length && !body.components?.length && !body.__files?.length && !body.poll) throw new ApiError(400, 50006, 'Cannot send an empty message');
      this.countPings(g, body);
      if (body.nonce && body.enforce_nonce) { const same = [...g.messages.values()].find((x) => x.nonce === body.nonce && x.channel_id === id); if (same) return same; }
      this.creating();
      const msg = this.message(id, body);
      g.messages.set(msg.id, msg);
      this.created();
      return msg;
    }
    if (rest === '/messages' && method === 'GET') return [...g.messages.values()].filter((x) => x.channel_id === id).reverse().slice(0, Number(query.get('limit') ?? 50));
    if ((m = /^\/messages\/(\d+)$/.exec(rest))) {
      const msg = g.messages.get(m[1]);
      if (!msg) throw new ApiError(404, 10008, 'Unknown Message');
      if (method === 'DELETE') { g.messages.delete(m[1]); return undefined; }
      if (method === 'PATCH') {
        this.checkMessage(body);
        const files = this.attach(body, msg);
        Object.assign(msg, { content: body.content ?? msg.content, embeds: body.embeds ?? msg.embeds, components: body.components ?? msg.components, attachments: files.map((f) => f.info), files, file: files[0], edits: msg.edits + 1 });
      }
      return msg;
    }
    throw new ApiError(404, 0, `No fake channel route ${method} ${rest}`);
  }

  attach(body, before) {
    const kept = before && !body.attachments && !body.__files ? before.files ?? [] : (before?.files ?? []).filter((f) => body.attachments?.some((a) => String(a.id) === f.info.id));
    const added = (body.__files ?? []).map((f) => ({ ...f, info: { id: snowflake(), filename: f.name, size: f.data.length, url: `https://cdn.discordapp.com/attachments/${f.name}`, proxy_url: `https://media.discordapp.net/attachments/${f.name}` } }));
    return [...kept, ...added];
  }
  countPings(g, body) {
    for (const id of body.allowed_mentions?.roles ?? []) {
      const role = g.roles.get(id);
      if (role && /Pings$/.test(role.name) && body.content?.includes(`<@&${id}>`)) this.rolePings.push(role.name);
      else this.pings.push(`role ${role?.name ?? id}`);
    }
    for (const id of body.allowed_mentions?.users ?? []) this.userPings.push(id);
  }

  message(channelId, body) {
    const files = this.attach(body);
    return { id: snowflake(), channel_id: channelId, author: { id: this.appId, username: 'Dev Control', discriminator: '0', avatar: null, bot: true }, content: body.content ?? '', embeds: body.embeds ?? [], components: body.components ?? [], attachments: files.map((f) => f.info), files, mentions: [], mention_roles: [], mention_everyone: false, pinned: false, tts: false, timestamp: new Date().toISOString(), edited_timestamp: null, type: 0, nonce: body.nonce, file: files[0], poll: body.poll, edits: 0 };
  }

  checkMessage(body) {
    const bad = (why) => { throw new ApiError(400, 50035, `Invalid Form Body: ${why}`); };
    if (!body) return;
    let total = 0;
    if ((body.embeds?.length ?? 0) > 10) bad('too many embeds');
    for (const e of body.embeds ?? []) {
      if ((e.title?.length ?? 0) > 256) bad('embed title');
      if ((e.description?.length ?? 0) > 4096) bad('embed description');
      if ((e.fields?.length ?? 0) > 25) bad('embed fields');
      for (const f of e.fields ?? []) if (!f.name || !f.value || f.name.length > 256 || f.value.length > 1024) bad('embed field');
      total += (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.footer?.text.length ?? 0) + (e.fields ?? []).reduce((n, f) => n + f.name.length + f.value.length, 0);
    }
    if (total > 6000) bad('embeds are too large together');
    for (const row of body.components ?? []) {
      if (row.components.length < 1 || row.components.length > 5) bad('row size');
      for (const c of row.components) {
        if (c.style === 5 ? !/^https:\/\/\S+$/.test(c.url ?? '') || c.custom_id : !c.custom_id || c.custom_id.length > 100) bad('button target');
        if ((c.label?.length ?? 0) > 80) bad('button label');
        if ((c.options?.length ?? 0) > 25) bad('menu options');
      }
    }
    if ((body.nonce?.length ?? 0) > 25) bad('nonce');
    if ((body.content?.length ?? 0) > 2000) bad('content');
    if ((body.components?.length ?? 0) > 5) bad('too many rows');
    if ((body.__files?.length ?? 0) > 10) throw new ApiError(400, 30015, 'Maximum number of attachments in a message reached (10)');
    if (body.__files?.some((f) => f.data.length > FILE_LIMIT)) throw new ApiError(413, 40005, 'Request entity too large');
    for (const e of body.embeds ?? []) {
      const name = /^attachment:\/\/(.+)$/.exec(e.image?.url ?? '')?.[1];
      if (name && !body.__files?.some((f) => f.name === name)) bad(`the picture ${name} is not attached`);
    }
    if (body.poll) {
      const { question, answers, duration } = body.poll;
      if (!question?.text || question.text.length > 300) bad('poll question');
      if (!answers?.length || answers.length > 10 || answers.some((a) => !a.poll_media?.text || a.poll_media.text.length > 55)) bad('poll answers');
      if (!(duration >= 1 && duration <= 768)) bad('poll duration');
    }
    const mentions = body.allowed_mentions;
    if (body.content && !mentions) this.pings.push(body.content);
    if (mentions?.parse?.length) this.pings.push(`parse ${mentions.parse}`);
  }

  checkModal(d) {
    if (!d.title || d.title.length > 45) throw new ApiError(400, 50035, 'modal title');
    if (d.components.length < 1 || d.components.length > 5) throw new ApiError(400, 50035, 'modal rows');
    for (const row of d.components) for (const c of row.components) if (c.label.length > 45) throw new ApiError(400, 50035, 'label length');
  }

  onCallback(id, body) {
    const r = this.responses.get(id);
    if (!r) throw new ApiError(404, 10062, 'Unknown interaction');
    if (r.answered) throw new ApiError(400, 40060, 'Interaction has already been acknowledged.');
    r.answered = true;
    if (body.type === 9) { this.checkModal(body.data); r.modal = body.data; r.finish(); }
    else if (body.type === 5) { r.ephemeral = body.data?.flags === 64; }
    else if (body.type === 6) { }
    else if (body.type === 8) { if (body.data.choices.length > 25 || body.data.choices.some((c) => !c.name || c.name.length > 100 || String(c.value).length > 100)) throw new ApiError(400, 50035, 'choices'); r.choices = body.data.choices; r.finish(); }
    else { this.checkMessage(body.data); Object.assign(r, { ephemeral: body.data?.flags === 64, last: body.data }); r.finish(); }
    return undefined;
  }
  onEdit(token, body) {
    const r = [...this.responses.values()].find((x) => x.token === token);
    r.last = body;
    r.history.push(body);
    r.finish();
    return this.message('1', body);
  }

  async interact(g, userId, payload, channelName) {
    const id = snowflake();
    const token = `tok-${id}`;
    const member = g.members.get(userId) ?? this.memberObject(userId, 'gone');
    const channel = channelName ? this.channel(g, channelName) : [...g.channels.values()].find((c) => c.type === 0);
    const r = { token, answered: false, history: [], last: null };
    const done = new Promise((resolve) => (r.finish = resolve));
    this.responses.set(id, r);
    this.dispatch('INTERACTION_CREATE', { id, application_id: this.appId, token, version: 1, guild_id: g.id, guild: { id: g.id, locale: 'en-US', features: [] }, channel_id: channel?.id, channel: channel && { ...channel }, member: { ...member }, locale: 'en-US', guild_locale: 'en-US', app_permissions: '0', entitlements: [], authorizing_integration_owners: {}, context: 0, attachment_size_limit: 1e7, ...payload });
    await Promise.race([done, delay(25_000).then(() => { throw new Error(`no answer to ${JSON.stringify(payload.data)}`); })]);
    await delay(30);
    r.text = [r.last?.embeds?.[0]?.title, r.last?.embeds?.[0]?.description].filter(Boolean).join('\n');
    return r;
  }

  command(g, userId, name, sub, options = {}, channel, focused) {
    const users = {}, members = {};
    const opts = Object.entries(options).map(([key, value]) => {
      if (key === focused) return { name: key, type: 3, value, focused: true };
      if (typeof value === 'boolean') return { name: key, type: 5, value };
      if (key === 'user') {
        const m = g.members.get(value) ?? this.memberObject(value, 'stranger');
        users[value] = m.user;
        if (g.members.has(value)) members[value] = { ...m, user: undefined };
        return { name: key, type: 6, value };
      }
      return { name: key, type: 3, value };
    });
    const inner = sub ? [{ name: sub, type: 1, options: opts }] : opts;
    return this.interact(g, userId, { type: focused ? 4 : 2, data: { id: '1', name, type: 1, options: inner, resolved: { users, members } } }, channel);
  }
  async suggest(g, userId, name, sub, options, focused) {
    return (await this.command(g, userId, name, sub, options, undefined, focused)).choices.map((c) => c.name);
  }
  button(g, userId, customId, channel, message) {
    return this.interact(g, userId, { type: 3, data: { custom_id: customId, component_type: 2 }, message: message ?? this.message('1', {}) }, channel);
  }
  select(g, userId, customId, values, channel) {
    return this.interact(g, userId, { type: 3, data: { custom_id: customId, component_type: 3, values }, message: this.message('1', {}) }, channel);
  }
  modal(g, userId, customId, fields, channel) {
    const components = Object.entries(fields).map(([custom_id, value], i) => ({ type: 1, id: i, components: [{ type: 4, id: i + 10, custom_id, value }] }));
    return this.interact(g, userId, { type: 5, data: { custom_id: customId, components } }, channel);
  }
}
