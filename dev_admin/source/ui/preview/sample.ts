import images from 'virtual:item-images';
import { ApiError, type Api, type Calls, type Topics } from '../src/api';
import { RANKS } from '../src/format';
import type { LogFilter } from '../src/api';
import type { Attention, Dashboard, Item, LogEntry, LogRow, Mark, NearCar, Note, Notice, Permission, PlayerRow, Profile, Punishment, PunishmentRow, Rank, Report, ReportRow, Res, Session, Slot, Spot, ToolState, Vehicle, World } from '../src/types';
import { CARS, CREW, RESOURCES } from './stock';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const opened = Date.now();

const GRANTS: Record<Rank, Permission[]> = {
  helper: ['open', 'dashboard.view', 'players.view', 'players.message', 'players.teleport', 'players.bring', 'players.return', 'players.notes', 'reports.view', 'reports.handle'],
  moderator: ['players.spectate', 'players.freeze', 'players.heal', 'players.revive', 'players.identifiers', 'players.warn', 'players.kick', 'staff.noclip', 'staff.invisible', 'staff.names', 'staff.blips', 'logs.view'],
  admin: ['players.ban.temporary', 'staff.godmode', 'staff.coordinates', 'staff.inspect', 'inventory.view', 'inventory.modify', 'vehicles.use', 'world.use', 'world.announce'],
  senior_admin: ['players.ban.permanent', 'players.unban', 'inventory.clear', 'world.cleanup', 'logs.export', 'staff.view'],
  owner: ['resources.view', 'resources.control', 'settings.manage'],
};
export const permissionsOf = (rank: Rank) => RANKS.slice(0, RANKS.indexOf(rank) + 1).flatMap((r) => GRANTS[r]);

export type Mode = 'live' | 'loading' | 'empty' | 'error' | 'noaccess' | 'disconnected';
export type Crowd = '41' | '200' | 'long' | '1';

let seed = 7;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;

const TAGS = ['nightshift', 'Tarmac', 'okcomputer', 'Juno', 'badgerpaw', 'SaltLake', 'vex', 'pixelmoth', 'Oleander', 'HalfPastTen', 'corvid', 'Mirko', 'slowdive', 'Ferrous', 'tinroof', 'Anouk', 'gravelroad', 'Zephyr', 'lowtide', 'Marlowe', 'quietriot', 'Senna', 'driftwood', 'Papaya', 'Kestrel', 'nosignal', 'Bramble', 'Ilya', 'twostroke', 'Cedar', 'Moss', 'redline', 'Pascal', 'saffron', 'Hollis', 'overcast', 'Noor', 'Dune', 'Wren', 'coldbrew', 'Atlas', 'Sable', 'Rook', 'yardsale', 'Indigo', 'Fable'];
const FIRST = ['Marcus', 'Elena', 'Dwayne', 'Priya', 'Tomás', 'Ruth', 'Kofi', 'Ingrid', 'Luis', 'Hana', 'Victor', 'Amara', 'Jonah', 'Mei', 'Rafael', 'Nadia', 'Curtis', 'Yara', 'Desmond', 'Clara', 'Omar', 'Lucía', 'Trevor', 'Aisha', 'Felix', 'Bianca', 'Hugo', 'Tess', 'Reggie', 'Sofia'];
const LAST = ['Vance', 'Okafor', 'Delgado', 'Moreau', 'Lindqvist', 'Park', 'Reyes', 'Holloway', 'Nakamura', 'Petrov', 'Castellano', 'Boone', 'Achebe', 'Whitlock', 'Ferreira', 'Kaur', 'Marsh', 'Dubois', 'Salazar', 'Finch', 'Haddad', 'Brandt', 'Quintero', 'Shaw'];
const GROUPS = ['', '', '', 'Police', 'Police', 'EMS', "Benny's Motorworks", 'Burger Shot', 'Weazel News'];
const PLACES = ['Vespucci Blvd, Mission Row', 'Innocence Blvd, Strawberry', 'Alta St, Pillbox Hill', 'Route 68, Harmony', 'Del Perro Fwy, Morningwood', 'Grove St, Davis', 'Paleto Blvd, Paleto Bay', 'Mirror Park Blvd, Mirror Park', 'Popular St, La Mesa', 'Bay City Ave, Vespucci Beach'];
const MODELS = ['Karin Sultan', 'Vapid Dominator', 'Bravado Buffalo', 'Übermacht Sentinel', 'Declasse Vigero', 'Maibatsu Sanchez', 'Albany Emperor', 'Vapid Bobcat XL'];
const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ';
const plate = () => `${1 + Math.floor(random() * 8)}${pick([...letters])}${pick([...letters])}${pick([...letters])}${100 + Math.floor(random() * 899)}`;

const STAFF: { name: string; character: string; rank: Rank; since: number; idle: boolean }[] = [
  { name: 'Halden', character: 'Eli Halden', rank: 'senior_admin', since: opened - 4 * HOUR - 12 * MIN, idle: false },
  { name: 'Mirabel', character: 'Mira Bell', rank: 'admin', since: opened - 2 * HOUR - 51 * MIN, idle: false },
  { name: 'Oskar T', character: 'Oskar Tamm', rank: 'moderator', since: opened - 1 * HOUR - 38 * MIN, idle: false },
  { name: 'Peppercorn', character: 'June Pepper', rank: 'helper', since: opened - 26 * MIN, idle: true },
];

const weights: Record<string, [string, number]> = {
  water: ['Water', 500], burger: ['Burger', 220], sprunk: ['Sprunk', 350], bandage: ['Bandage', 115], medikit: ['Medikit', 500], phone: ['Phone', 190], radio: ['Radio', 1000], lockpick: ['Lockpick', 160], armour: ['Bulletproof Vest', 3000], money: ['Money', 0], black_money: ['Dirty Money', 0], parachute: ['Parachute', 8000], scrapmetal: ['Scrap Metal', 80], card_id: ['Identification', 0], carkey: ['Car Key', 10], WEAPON_PISTOL: ['Pistol', 1130], WEAPON_FLASHLIGHT: ['Flashlight', 125], 'ammo-9': ['9mm', 7], fries: ['Fries', 120], donut: ['Donut', 90],
};
const ITEMS: Item[] = Object.entries(weights).map(([name, [label, weight]]) => ({ name, label, weight, image: images[name] ?? null })).sort((a, b) => a.label.localeCompare(b.label));
const slot = (n: number, item: string, count: number, info?: string): Slot => ({ slot: n, item, label: weights[item]![0], weight: weights[item]![1], count, image: images[item] ?? null, ...(info ? { info } : {}) });

interface Settings { rank: Rank; mode: Mode; crowd: Crowd; failNext: boolean; vmenu: boolean }
const BY_VMENU = 'vMenu controls the time and weather on this server. Turn its time and weather sync off in vmenu.cfg to use these controls.';
const kindOf = (action: string): LogFilter['kind'] => (/warned|kicked|banned|lifted/.test(action) ? 'punishments' : /gave|took|cleared/.test(action) ? 'items' : /claimed|resolved|reopened/.test(action) ? 'reports' : /weather|time|announced|cleaned|started|stopped|restarted|spawned|deleted|repaired|turned|exported/.test(action) ? 'server' : 'players');
const MINE: { group: string; labels: [Permission, string][] }[] = [
  { group: 'Panel', labels: [['open', 'Open the panel'], ['dashboard.view', 'See the dashboard']] },
  { group: 'Players', labels: [['players.view', 'See players and profiles'], ['players.teleport', 'Go to a player'], ['players.bring', 'Bring a player'], ['players.spectate', 'Spectate'], ['players.freeze', 'Freeze'], ['players.heal', 'Heal'], ['players.revive', 'Revive'], ['players.message', 'Message'], ['players.warn', 'Warn'], ['players.kick', 'Kick'], ['players.ban.temporary', 'Ban for a time'], ['players.ban.permanent', 'Ban permanently'], ['players.unban', 'Lift bans'], ['players.notes', 'Write notes']] },
  { group: 'Reports', labels: [['reports.view', 'Read reports'], ['reports.handle', 'Claim and answer reports']] },
  { group: 'Inventory', labels: [['inventory.view', 'See inventories'], ['inventory.modify', 'Give and take items'], ['inventory.clear', 'Clear inventories']] },
  { group: 'Server', labels: [['world.use', 'Change time and weather'], ['world.announce', 'Announce'], ['world.cleanup', 'Clean up'], ['vehicles.use', 'Use vehicle tools'], ['resources.view', 'See resources'], ['resources.control', 'Start and stop resources'], ['staff.view', 'See staff hours'], ['logs.view', 'Read the log'], ['logs.export', 'Export the log']] },
];
type Sub = { topic: keyof Topics; args: unknown; value: (v: never) => void; failed: (e: ApiError) => void; ready: boolean; timer: number };

export class Sample implements Api {
  settings: Settings = { rank: 'senior_admin', mode: 'live', crowd: '41', failNext: false, vmenu: false };
  onScreen: () => void = () => {};
  tools: ToolState = { on: [], speed: 2, spectating: null };
  private log: LogRow[] = [];
  private cars: NearCar[] = [];
  private resources: Res[] = [];
  private lifted = new Map<Punishment, PunishmentRow['lifted']>();
  private world: World = { hour: 14, minute: 20, paused: false, weather: 'CLEAR', changed: null, near: [] };
  onSettings: () => void = () => {};
  private subs = new Set<Sub>();
  private players: PlayerRow[] = [];
  private details = new Map<number, Omit<Profile, keyof PlayerRow | 'reports'>>();
  private reports: Report[] = [];
  private get actions(): LogRow[] { return this.log.filter((x) => x.result === 'done' && kindOf(x.action) !== 'server').slice(0, 30); }
  private notices: Notice[] = [];
  private duty = { on: true, startedAt: opened - 2 * HOUR - 14 * MIN - 9000 as number | null, idle: false, paused: false };
  private startedAt = opened - 7 * HOUR - 42 * MIN;
  private history: Dashboard['history'] = [];
  private next = 1000;

  constructor() {
    this.fill();
    setInterval(() => {
      if (!this.subs.size) return;
      for (const p of this.players) if (Math.random() < 0.3) p.ping = Math.max(18, Math.min(240, Math.round(p.ping + (Math.random() - 0.5) * 8)));
      if (!this.world.paused) { this.world.minute += 1; if (this.world.minute > 59) { this.world.minute = 0; this.world.hour = (this.world.hour + 1) % 24; } }
      this.emit();
      this.onScreen();
    }, 2500);
  }

  set(change: Partial<Settings>): void {
    const before = this.settings;
    this.settings = { ...before, ...change };
    if (change.crowd && change.crowd !== before.crowd) this.fill();
    if (change.mode && change.mode !== before.mode) for (const s of this.subs) { clearTimeout(s.timer); this.begin(s); }
    this.onSettings();
    this.emit();
  }
  leave(id: number | null): void {
    const p = this.players.find((x) => x.id === id) ?? this.players.find((x) => !x.rank);
    if (!p) return;
    this.detail(p).leftAt = Date.now();
    if (this.tools.spectating?.id === p.id) this.tools = { ...this.tools, spectating: null };
    this.onScreen();
    this.players = this.players.filter((x) => x !== p);
    this.gone.set(p.id, p);
    for (const r of this.reports) { if (r.reporter.id === p.id) r.reporter = { ...r.reporter, id: null }; for (const x of r.involved) if (x.id === p.id) x.online = false; }
    this.emit();
  }
  person(id: number) { const p = this.players.find((x) => x.id === id); if (!p) return null; const d = this.detail(p); return { id: p.id, name: p.name, character: p.character, health: d.health, armour: d.armour, ping: p.ping, place: d.place, vehicle: d.driving }; }
  others(): number[] { return this.players.filter((p) => p.name !== 'Sample Staff').map((p) => p.id); }
  newReport(): Report {
    const id = Math.max(...this.reports.map((r) => r.id), 214) + 1;
    const p = this.players.find((x) => !x.rank && !x.report) ?? this.players[0]!;
    p.report = id;
    this.reports.push(this.report(id, 'Rule break', 'open', p, 'Someone just drove through the hospital lobby on a Sanchez, twice. I have it on video.', 0, []));
    this.notices.unshift({ id: `r${id}`, at: Date.now(), title: `New report ${id}`, text: `${p.name}: Rule break`, tone: 'warn', report: id });
    this.emit();
    return this.reports.at(-1)!;
  }

  watch<K extends keyof Topics>(topic: K, args: Topics[K]['args'], value: (v: Topics[K]['value']) => void, failed: (e: ApiError) => void): () => void {
    const sub: Sub = { topic, args, value: value as Sub['value'], failed, ready: false, timer: 0 };
    this.subs.add(sub);
    this.begin(sub);
    return () => { clearTimeout(sub.timer); this.subs.delete(sub); };
  }
  private begin(s: Sub): void {
    s.ready = false;
    if (s.topic === 'session') { s.ready = true; this.send(s); return; }
    if (this.settings.mode === 'loading') { return; }
    s.timer = window.setTimeout(() => { s.ready = true; this.send(s); }, 260);
  }
  private emit(): void { for (const s of [...this.subs]) if (s.ready) this.send(s); }
  private send(s: Sub): void {
    if (s.topic !== 'session' && this.settings.mode === 'error') return s.failed(new ApiError('failed', 'The server took longer than 10 seconds to answer. Nothing was changed.'));
    try { s.value(this.read(s.topic, s.args) as never); } catch (e) { s.failed(e as ApiError); }
  }

  async call<K extends keyof Calls>(name: K, args: Calls[K]): Promise<string> {
    await new Promise((r) => setTimeout(r, 420 + Math.random() * 380));
    if (this.settings.failNext) { this.set({ failNext: false }); throw new ApiError('failed', 'The server refused this. Nothing was changed.'); }
    const text = this.perform(name, args as never);
    this.emit();
    return text;
  }

  private read(topic: keyof Topics, args: unknown): unknown {
    const { mode, rank } = this.settings;
    const empty = mode === 'empty';
    const now = Date.now();
    const can = (p: Permission) => permissionsOf(rank).includes(p);
    const open = this.reports.filter((r) => r.status !== 'resolved');
    if (topic === 'session') return {
      connected: mode !== 'disconnected', message: 'dev_discord is not running, so nobody can check your role. Everything comes back by itself when it is running again.',
      name: 'Sample Staff', rank, permissions: mode === 'noaccess' ? ['open'] : permissionsOf(rank), duty: { ...this.duty },
      server: { name: 'Dev server', online: empty ? 0 : this.players.length, slots: this.settings.crowd === '200' ? 200 : 48, startedAt: empty ? now - 40_000 : this.startedAt },
      openReports: empty ? 0 : open.length, notices: empty ? [] : [...this.notices],
      limits: { ban: null, revive: null, world: this.settings.vmenu ? BY_VMENU : null, cars: null }, tools: { ...this.tools, on: [...this.tools.on] },
    } satisfies Session;
    if (topic === 'players') return empty ? [] : this.players.map((p) => ({ ...p }));
    if (topic === 'me') return { hours: empty ? null : { week: { total: 12.7 * HOUR, idle: 1.1 * HOUR }, month: { total: 47 * HOUR, idle: 4.2 * HOUR }, total: { total: 163 * HOUR, idle: 12 * HOUR } }, access: MINE.map((g) => ({ group: g.group, labels: g.labels.filter(([p]) => can(p)).map(([, label]) => label) })).filter((g) => g.labels.length) };
    if (topic === 'items') return ITEMS;
    if (topic === 'models') return CARS;
    if (topic === 'cars') return empty ? [] : this.cars.map((c) => ({ ...c }));
    if (topic === 'spot') return this.spot();
    if (topic === 'resources') return this.resources.map((r) => ({ ...r }));
    if (topic === 'world') return { ...this.world, near: [25, 50, 100, 200].map((radius) => ({ radius, cars: empty ? 0 : Math.max(0, Math.round(radius / 14) - this.cleaned.cars), peds: empty ? 0 : Math.max(0, Math.round(radius / 9) - this.cleaned.peds), props: empty ? 0 : Math.max(0, Math.round(radius / 32) - this.cleaned.props) })) };
    if (topic === 'staff') { const f = (args as number) === 30 ? 3.7 : 1; return empty ? [] : [...CREW, { name: 'Sample Staff', rank, on: this.duty.on, active: 11.6, away: 1.1, shifts: 4, actions: 47, reports: 8, seen: 0 }].map((c) => { const now_ = STAFF.find((s) => s.name === c.name); return { name: c.name, rank: c.rank, on: c.on, idle: Boolean(now_?.idle), since: c.on ? now_?.since ?? this.duty.startedAt : null, active: c.active * f * HOUR, away: c.away * f * HOUR, shifts: Math.round(c.shifts * f), actions: Math.round(c.actions * f), reports: Math.round(c.reports * f), lastSeen: now - c.seen }; }); }
    if (topic === 'logs') { const f = JSON.parse(args as string) as LogFilter; const q = f.text.toLowerCase(); const all = empty ? [] : this.log.filter((x) => (!f.days || x.at > now - f.days * DAY) && (!f.by || x.by === f.by) && (f.kind === 'all' || (f.kind === 'refused' ? x.result !== 'done' : kindOf(x.action) === f.kind)) && (!q || `${x.by} ${x.action} ${x.target ?? ''} ${x.reason ?? ''}`.toLowerCase().includes(q))); return { rows: all.slice(0, f.rows), more: all.length > f.rows, people: [...new Set(this.log.map((x) => x.by))].sort() }; }
    if (topic === 'punishments') { const q = (args as string).toLowerCase(); return empty ? [] : this.cases().map((x) => x.row).filter((x) => !q || `${x.player.name} ${x.by} ${x.reason}`.toLowerCase().includes(q)); }
    if (topic === 'people') { const q = (args as string).toLowerCase(); return empty ? [] : [...this.gone.values()].filter((p) => !q || `${p.name} ${p.character}`.toLowerCase().includes(q)).map((p) => { const d = this.detail(p); return { id: p.id, name: p.name, character: p.character, lastSeen: d.leftAt ?? now, warnings: p.warnings, bans: d.punishments.filter((x) => x.kind === 'ban').length }; }).sort((a, b) => b.lastSeen - a.lastSeen); }
    if (topic === 'owner') { const q = (args as string).toLowerCase(); return empty ? [] : [...this.players, ...this.gone.values()].flatMap((p) => { const d = this.detail(p); return d.vehicles.filter((v) => v.plate.toLowerCase().includes(q) || p.character.toLowerCase().includes(q)).map((v) => ({ plate: v.plate, model: v.model, owner: p.character, stateId: d.stateId, online: p.id > 0 && !d.leftAt ? p.id : null, stored: v.out ? null : v.place })); }).slice(0, 40); }
    if (topic === 'reports') return empty ? [] : this.reports.map((r) => this.row(r));
    if (topic === 'report') {
      const r = this.reports.find((x) => x.id === args);
      if (!r || empty) throw new ApiError('gone', 'That report does not exist.');
      return { ...r, messages: [...r.messages], involved: r.involved.map((x) => ({ ...x })) };
    }
    if (topic === 'player') {
      const p = this.players.find((x) => x.id === args) ?? this.gone.get(args as number);
      if (!p) throw new ApiError('gone', 'This player is not on the server.');
      const d = this.detail(p);
      const blank = empty ? { notes: [], punishments: [], activity: [], vehicles: [], groups: [], inventory: { ...d.inventory, weight: 0, items: [] }, warnings: 0 } : {};
      return { ...p, ...d, notes: [...d.notes], reports: empty ? [] : this.reports.filter((r) => r.reporter.name === p.name || r.involved.some((x) => x.id === p.id)).map((r) => this.row(r)), ...blank };
    }
    const waiting = open.filter((r) => r.status === 'open').sort((a, b) => a.createdAt - b.createdAt);
    const attention: Attention[] = [
      ...waiting.map((r): Attention => ({ id: `r${r.id}`, tone: now - r.createdAt > 10 * MIN ? 'bad' : 'warn', title: `Report ${r.id} is not claimed`, detail: `${r.category} from ${r.reporter.name}`, since: r.createdAt, report: r.id, player: r.reporter.id ?? undefined, claimable: true })),
      ...this.players.filter((p) => p.warnings >= 2).slice(0, 3).map((p): Attention => ({ id: `p${p.id}`, tone: 'warn', title: `${p.name} has ${p.warnings} warnings`, detail: 'All in the last 7 days, and online now', since: null, player: p.id })),
      ...this.players.filter((p) => p.ping > 180).slice(0, 1).map((p): Attention => ({ id: `l${p.id}`, tone: 'plain', title: `${p.name} has a bad connection`, detail: `Ping above 180 ms`, since: null, player: p.id })),
    ];
    const marks: Mark[] = [
      ...this.reports.map((r): Mark => ({ at: r.createdAt, kind: 'report', text: `Report ${r.id}: ${r.category}`, report: r.id })),
      ...[9.6, 6.4, 5.9, 3.2, 1.7, 0.9, 0.4, 0.15].map((h, i): Mark => ({ at: opened - h * HOUR, kind: 'punishment', text: ['Warning', 'Kick', 'Warning', 'Ban, 3 days', 'Warning', 'Kick', 'Kick', 'Warning'][i]! })),
      { at: this.startedAt, kind: 'restart', text: 'Restart' },
    ];
    return {
      onDuty: empty ? 0 : STAFF.length + (this.duty.on ? 1 : 0), oldestOpen: empty ? null : waiting[0]?.createdAt ?? null,
      history: empty ? [{ at: now - 40_000, players: 0 }] : [...this.history, { at: now, players: this.players.length }], marks: empty ? [] : marks, attention: empty ? [] : attention,
      actions: can('logs.view') ? (empty ? [] : [...this.actions]) : null,
      staff: can('staff.view') ? (empty ? [] : [...(this.duty.on ? [{ name: 'Sample Staff', rank, since: this.duty.startedAt!, idle: false }] : []), ...STAFF].sort((a, b) => a.since - b.since)) : null,
      reports: empty ? [] : waiting.map((r) => this.row(r)),
    } satisfies Dashboard;
  }
  private row({ messages: _m, involved: _i, resolution: _r, ...row }: Report): ReportRow { return { ...row }; }

  private perform(name: keyof Calls, a: never): string {
    const args = a as { id: number; text: string; reason: string; seconds: number | null; on: boolean; action: string; item: string; count: number; slot: number };
    if (name === 'duty.set') { this.duty = args.on ? { on: true, startedAt: Date.now(), idle: false, paused: false } : { on: false, startedAt: null, idle: false, paused: true }; if (!args.on) this.tools = { ...this.tools, on: [], spectating: null }; this.onScreen(); return args.on ? "You're on duty." : 'You are off duty. All staff tools are off.'; }
    const other = this.elsewhere(name, a);
    if (other) return other;
    if (name.startsWith('report.')) {
      const r = this.reports.find((x) => x.id === args.id);
      if (!r) throw new ApiError('gone', 'That report does not exist.');
      const say = (text: string) => r.messages.push({ id: this.next++, at: Date.now(), from: 'system', name: '', text });
      if (name === 'report.claim') { if (r.status !== 'open') throw new ApiError('failed', 'This report is already claimed or closed.'); Object.assign(r, { status: 'claimed', claimedBy: 'Sample Staff', claimedByMe: true }); say('Sample Staff claimed this report'); this.write('claimed', `report ${r.id}`, null, r.category, 'plain'); return `Report ${r.id} is yours.`; }
      if (name === 'report.reopen') { Object.assign(r, { status: 'open', claimedBy: null, claimedByMe: false, closedAt: null, resolution: null }); say('Sample Staff reopened this report'); return `Report ${r.id} is open again.`; }
      if (name === 'report.resolve') { Object.assign(r, { status: 'resolved', resolution: args.text, closedAt: Date.now(), claimedByMe: true, claimedBy: r.claimedBy ?? 'Sample Staff' }); for (const p of this.players) if (p.report === r.id) p.report = null; this.write('resolved', `report ${r.id}`, null, args.text, 'ok'); return `Report ${r.id} is resolved.`; }
      r.messages.push({ id: this.next++, at: Date.now(), from: 'staff', name: 'Sample Staff', text: args.text });
      if (r.reporter.id !== null) setTimeout(() => { r.messages.push({ id: this.next++, at: Date.now(), from: 'player', name: r.reporter.name, text: pick(['Okay, thank you.', 'I am still here if you need me.', 'Yes, that is right.', 'Got it, I will wait.']) }); this.emit(); }, 3500);
      return 'Sent.';
    }
    const p = this.players.find((x) => x.id === args.id);
    const past = this.gone.get(args.id);
    const who = p ?? past;
    if (!who) throw new ApiError('gone', 'This player is not on the server.');
    const d = this.detail(who);
    if (!p && !['player.warn', 'player.ban', 'player.note'].includes(name)) throw new ApiError('gone', `${who.name} has left the server. Nothing was changed.`);
    const punish = (kind: Punishment['kind'], until: number | null) => { d.punishments.unshift({ id: this.next++, at: Date.now(), kind, by: 'Sample Staff', reason: args.reason, until, state: kind === 'ban' ? 'active' : 'done' }); };
    switch (name) {
      case 'player.message': this.write('sent a message to', who.name, who.id, null, 'plain'); return `${who.name} got your message.`;
      case 'player.note': this.write('wrote a note about', who.name, who.id, null, 'plain'); d.notes.unshift({ id: this.next++, at: Date.now(), by: 'Sample Staff', text: args.text }); return 'Note saved.';
      case 'player.warn': punish('warn', null); who.warnings++; this.write('warned', who.name, who.id, args.reason, 'warn'); return `${who.name} was warned.`;
      case 'player.kick': punish('kick', null); this.write('kicked', who.name, null, args.reason, 'bad'); this.leave(who.id); return `${who.name} was kicked.`;
      case 'player.ban': punish('ban', args.seconds ? Date.now() + args.seconds * 1000 : null); this.write(args.seconds ? 'banned' : 'permanently banned', who.name, null, args.reason, 'bad'); if (p) this.leave(who.id); return `${who.name} was banned${args.seconds ? '' : ' permanently'}.`;
      case 'inventory.give': {
        const i = ITEMS.find((x) => x.name === args.item)!;
        const have = d.inventory.items.find((x) => x.item === i.name && !x.info);
        if (have) have.count += args.count; else d.inventory.items.push({ slot: this.next++, item: i.name, label: i.label, weight: i.weight, count: args.count, image: i.image });
        this.weigh(d); this.write('gave', `${args.count} ${i.label} to ${who.name}`, who.id, args.reason, 'plain'); return `${who.name} got ${args.count} ${i.label}.`;
      }
      case 'inventory.take': {
        const s = d.inventory.items.find((x) => x.slot === args.slot);
        if (!s || s.count < args.count) throw new ApiError('failed', `${who.name} no longer has that many.`);
        s.count -= args.count; if (!s.count) d.inventory.items = d.inventory.items.filter((x) => x !== s);
        this.weigh(d); this.write('took', `${args.count} ${s.label} from ${who.name}`, who.id, args.reason, 'warn'); return `Took ${args.count} ${s.label} from ${who.name}.`;
      }
      case 'inventory.clear': d.inventory.items = []; this.weigh(d); this.write('cleared the inventory of', who.name, who.id, args.reason, 'bad'); return `The inventory of ${who.name} is empty.`;
    }
    switch (args.action) {
      case 'teleport': return `You are next to ${who.name}.`;
      case 'bring': d.canReturn = true; this.write('brought', who.name, who.id, null, 'plain'); return `${who.name} is next to you. Use Return to send them back.`;
      case 'return': d.canReturn = false; this.write('returned', who.name, who.id, null, 'plain'); return `${who.name} is back where they were.`;
      case 'spectate': for (const x of this.details.values()) x.spectating = false; d.spectating = args.on; this.tools = { ...this.tools, spectating: args.on ? { id: who.id, name: who.name } : null }; this.onScreen(); if (args.on) this.write('spectated', who.name, who.id, null, 'plain'); return args.on ? `You are spectating ${who.name}.` : 'You are back where you were.';
      case 'freeze': who.frozen = args.on; this.write(args.on ? 'froze' : 'unfroze', who.name, who.id, null, args.on ? 'warn' : 'plain'); return args.on ? `${who.name} is frozen and has been told why.` : `${who.name} can move again.`;
      case 'heal': d.health = 100; this.write('healed', who.name, who.id, null, 'plain'); return `${who.name} has full health.`;
      default: d.dead = false; d.health = 100; this.write('revived', who.name, who.id, null, 'plain'); return `${who.name} was revived.`;
    }
  }
  private write(action: string, target: string | null, targetId: number | null, reason: string | null, tone: LogEntry['tone'], by = 'Sample Staff', at = Date.now(), more: string[] = []): void {
    this.log.unshift({ id: this.next++, at, by, action, target, targetId, reason, tone, rank: by === 'Sample Staff' ? this.settings.rank : CREW.find((c) => c.name === by)?.rank ?? null, result: 'done', before: more[0] ?? null, after: more[1] ?? null });
    if (targetId !== null) this.details.get(targetId)?.activity.unshift(...this.staffActivity(this.log[0]!));
  }
  private staffActivity(x: LogEntry): Profile['activity'] {
    if (['warned', 'claimed', 'resolved', 'wrote a note about', 'lifted the ban of'].includes(x.action)) return [];
    const text = x.action === 'sent a message to' ? `${x.by} sent them a message` : x.action === 'cleared the inventory of' ? `${x.by} cleared their inventory` : x.target && / (to|from) /.test(x.target) ? `${x.by} ${x.action} ${x.target.replace(/ (to|from) .*/, '')}` : `${x.by} ${x.action} them`;
    return [{ id: 9000 + x.id, at: x.at, kind: 'staff', text, ...(x.reason ? { detail: x.reason } : {}) }];
  }
  private cleaned = { cars: 0, peds: 0, props: 0 };
  spot(): Spot {
    const t = Date.now() / 4000;
    return { x: 215.42 + Math.sin(t) * 0.3, y: -810.11 + Math.cos(t) * 0.2, z: 30.73, heading: 157.31, entity: { kind: 'Vehicle', model: 'sultan', net: 4183, distance: 4.2, owner: this.players[8]?.name ?? null } };
  }
  private cases(): { row: PunishmentRow; own: Punishment }[] {
    return [...this.players, ...this.gone.values()].flatMap((p, i) => { const d = this.detail(p); return d.punishments.map((own) => ({ own, row: { ...own, id: (i + 1) * 100_000 + own.id, player: { id: p.id, name: p.name, online: !d.leftAt }, lifted: this.lifted.get(own) ?? null } })); }).sort((a, b) => b.row.at - a.row.at);
  }
  private people(): void {
    seed = 4242;
    const used = new Set(this.players.map((p) => p.name));
    const long = this.settings.crowd === 'long';
    const names = ['glasshouse', 'northbound', 'paperplane', ...Array.from({ length: this.settings.crowd === '1' ? 3 : 60 }, () => { let n = pick(TAGS); while (used.has(n)) n = `${pick(TAGS)}${Math.floor(random() * 99)}`; used.add(n); return long ? `${n}_xX_the_very_last_cowboy_of_Paleto_Bay` : n; })];
    const why = ['Random deathmatch, repeated', 'Harassment', 'Combat logging', 'Exploiting a bug', 'Cheating', 'Vehicle deathmatch', 'Breaking character', 'Not responding to staff'];
    names.forEach((name, i) => {
      const left = [24, 54, 192][i] !== undefined ? [24, 54, 192][i]! * MIN : Math.floor((0.02 + random() * random()) * 40 * DAY);
      const p: PlayerRow = { id: -(i + 1), name, character: `${pick(FIRST)} ${pick(LAST)}`, group: '', ping: 0, joinedAt: opened - left - 2 * HOUR, rank: null, isNew: false, report: null, warnings: random() < 0.3 ? 1 + Math.floor(random() * 2) : 0, frozen: false };
      this.gone.set(p.id, p);
      const d = this.detail(p);
      d.leftAt = opened - left; d.driving = null;
      const add = (kind: Punishment['kind'], by: string, reason: string, days: number | null, state: Punishment['state'], at = opened - left) => { const x: Punishment = { id: this.next++, at, kind, by, reason, until: days ? at + days * DAY : null, state }; d.punishments.unshift(x); return x; };
      if (i === 0) add('kick', 'Oskar T', 'Not responding to staff', null, 'done');
      else if (i === 1) add('kick', 'Halden', 'Inappropriate name', null, 'done');
      else if (i === 2) add('ban', 'Halden', 'Combat logging', 3, 'active');
      else if (random() < 0.45) {
        const roll = random(), by = pick(['Halden', 'Mirabel', 'Bram V']);
        if (roll < 0.3) add('kick', pick(['Oskar T', 'Ravensworth']), pick(why), null, 'done');
        else { const days = pick([1, 3, 7, 30, null]); const over = days !== null && left > days * DAY; const x = add('ban', by, pick(why), days, over ? 'ended' : 'active'); if (random() < 0.18 && !over) { x.state = 'revoked'; this.lifted.set(x, { by: 'Halden', at: x.at + Math.min(left / 2, DAY), reason: 'Appeal accepted, it was a misunderstanding' }); } }
      }
      for (const x of d.punishments) if (left > 200 * MIN || i > 2) this.older(x.by, { warn: 'warned', kick: 'kicked', ban: x.until ? 'banned' : 'permanently banned' }[x.kind], name, x.reason, x.at, p.id, x.kind === 'warn' ? 'warn' : 'bad');
    });
    const online = this.players.filter((p) => !p.rank);
    if (this.settings.crowd !== '1') for (let i = 0; i < 420; i++) {
      const at = opened - 200 * MIN - Math.floor(random() * 30 * DAY), by = pick(['Halden', 'Mirabel', 'Mirabel', 'Oskar T', 'Oskar T', 'Peppercorn', 'Ravensworth', 'Tilda', 'Bram V']), who = random() < 0.4 && online.length ? pick(online) : [...this.gone.values()][Math.floor(random() * this.gone.size)]!;
      const [action, reason, before, after, solo] = pick([['brought', null], ['returned', null], ['healed', null], ['froze', null, 'Free to move', 'Frozen'], ['spectated', null], ['sent a message to', null], ['wrote a note about', null], ['gave', 'Lost to a bug', '0 Phone', '1 Phone'], ['took', 'Found in a bug', '4 Lockpick', '1 Lockpick'], ['claimed', 'Rule break', null, null, `report ${120 + (i % 90)}`], ['resolved', 'Talked to both players', null, null, `report ${120 + (i % 90)}`], ['set the weather to', null, 'Clouds', 'Clear', 'Clear'], ['set the time to', null, '03:12', '09:00', '09:00'], ['announced', 'Restart in ten minutes', null, null, ''], ['restarted', null, null, null, 'dev_garage'], ['deleted', null, 'Sultan, out in the world', 'Removed', 'the Sultan 4KVX218'], ['warned', 'Vehicle deathmatch'], ['tried to ban', 'You can only act on lower ranks', null, null, 'Halden']] as [string, string | null, (string | null)?, (string | null)?, string?][]);
      const target = solo ?? (action === 'gave' ? `1 Phone to ${who.name}` : action === 'took' ? `3 Lockpick from ${who.name}` : who.name);
      this.older(by, action, target || null, reason, at, solo === undefined ? who.id : null, action === 'warned' ? 'warn' : action === 'resolved' ? 'ok' : 'plain', before ?? null, after ?? null, action.startsWith('tried') ? 'refused' : 'done');
    }
    this.log.sort((a, b) => b.at - a.at);
    const drivers = [null, online[4]?.name ?? null, null, null, online[9]?.name ?? null, null, null];
    this.cars = this.settings.crowd === '1' ? [] : drivers.map((driver, i) => ({ net: 4100 + i * 17, model: MODELS[i]!, plate: plate(), distance: [3, 9, 14, 22, 31, 40, 55][i]!, driver, owner: i % 3 === 2 ? null : online[i + 3]?.character ?? null, body: [100, 82, 41, 96, 100, 63, 12][i]!, engine: [100, 90, 58, 97, 100, 74, 8][i]! }));
  }
  private older(by: string, action: string, target: string | null, reason: string | null, at: number, targetId: number | null, tone: LogEntry['tone'], before: string | null = null, after: string | null = null, result: LogRow['result'] = 'done'): void {
    this.log.push({ id: this.next++, at, by, action, target, targetId, reason, tone, rank: CREW.find((c) => c.name === by)?.rank ?? null, result, before, after });
  }
  private elsewhere(name: keyof Calls, given: never): string | null {
    const a = given as { id: number; reason: string; model: string; action: string; hour: number; minute: number; paused: boolean; weather: World['weather']; text: string; radius: number; cars: boolean; peds: boolean; props: boolean; name: string; tool: ToolState['on'][number]; on: boolean; speed: number };
    const now = Date.now();
    switch (name) {
      case 'punishment.lift': {
        const x = this.cases().find((c) => c.row.id === a.id);
        if (!x || x.own.state !== 'active') throw new ApiError('failed', 'This ban is no longer active.');
        x.own.state = 'revoked'; this.lifted.set(x.own, { by: 'Sample Staff', at: now, reason: a.reason });
        this.write('lifted the ban of', x.row.player.name, x.row.player.id, a.reason, 'ok', undefined, undefined, ['Banned', 'Can join']); return `${x.row.player.name} can join again.`;
      }
      case 'car.spawn': { const m = CARS.find((c) => c.name === a.model)!; this.cars.unshift({ net: this.next++, model: m.label, plate: plate(), distance: 2, driver: null, owner: null, body: 100, engine: 100 }); this.write('spawned', `the ${m.label}`, null, null, 'plain'); return `The ${m.label} is in front of you.`; }
      case 'car.do': {
        const c = this.cars.find((x) => x.net === a.id);
        if (!c) throw new ApiError('gone', 'That vehicle is no longer here.');
        if (a.action === 'delete') { this.cars = this.cars.filter((x) => x !== c); this.write('deleted', `the ${c.model} ${c.plate}`, null, null, 'plain'); return `The ${c.model} is gone.`; }
        if (a.action === 'repair') { c.body = 100; c.engine = 100; this.write('repaired', `the ${c.model} ${c.plate}`, null, null, 'plain'); return `The ${c.model} is repaired.`; }
        this.write('turned over', `the ${c.model} ${c.plate}`, null, null, 'plain'); return `The ${c.model} is on its wheels.`;
      }
      case 'world.time': case 'world.weather': {
        if (this.settings.vmenu) throw new ApiError('failed', BY_VMENU);
        const two = (n: number) => String(n).padStart(2, '0');
        const old = name === 'world.time' ? `${two(this.world.hour)}:${two(this.world.minute)}` : this.world.weather;
        this.world = { ...this.world, ...(name === 'world.time' ? { hour: a.hour, minute: a.minute, paused: a.paused } : { weather: a.weather }), changed: { by: 'Sample Staff', at: now } };
        const fresh = name === 'world.time' ? `${two(a.hour)}:${two(a.minute)}` : a.weather;
        this.write(name === 'world.time' ? 'set the time to' : 'set the weather to', fresh, null, null, 'plain', undefined, undefined, [old, fresh]); return name === 'world.time' ? `It is ${fresh} for everybody.` : 'The weather is changing for everybody.';
      }
      case 'world.announce': this.write('announced', null, null, a.text, 'plain'); return 'Everybody can see it.';
      case 'world.cleanup': { const n = Math.round(a.radius / 14); if (a.cars) this.cleaned.cars += n; if (a.peds) this.cleaned.peds += Math.round(a.radius / 9); if (a.props) this.cleaned.props += Math.round(a.radius / 32); this.write('cleaned up', `${a.radius} m around them`, null, null, 'plain'); return 'The area is clean.'; }
      case 'resource.do': { const x = this.resources.find((r) => r.name === a.name)!; if (x.locked) throw new ApiError('failed', x.locked); x.state = a.action === 'stop' ? 'stopped' : 'started'; for (const r of this.resources) if (x.neededBy.includes(r.name)) r.state = x.state; const did = { start: 'started', stop: 'stopped', restart: 'restarted' }[a.action]!; this.write(did, x.name, null, null, a.action === 'stop' ? 'warn' : 'plain'); return `${x.name} was ${did}.`; }
      case 'logs.export': this.write('exported', 'the log', null, null, 'plain'); return 'The file is ready.';
      case 'tool.set': this.tools = { ...this.tools, on: a.on ? [...new Set([...this.tools.on, a.tool])] : this.tools.on.filter((t) => t !== a.tool) }; this.onScreen(); return a.on ? 'It is on.' : 'It is off.';
      case 'tool.speed': this.tools = { ...this.tools, speed: a.speed }; this.onScreen(); return 'Changed.';
      default: return null;
    }
  }
  private weigh(d: { inventory: Profile['inventory'] }): void { d.inventory.weight = d.inventory.items.reduce((n, i) => n + i.weight * i.count, 0); }

  private gone = new Map<number, PlayerRow>();
  private fill(): void {
    seed = 7;
    const { crowd } = this.settings;
    const size = crowd === 'long' ? 41 : Number(crowd);
    this.details.clear(); this.gone.clear(); this.log = []; this.lifted.clear(); this.next = 1000; this.cleaned = { cars: 0, peds: 0, props: 0 }; this.resources = RESOURCES.map((x) => ({ ...x })); this.tools = { on: [], speed: 2, spectating: null };
    const used = new Set<string>();
    this.players = Array.from({ length: size }, (_, i): PlayerRow => {
      const s = i === 0 ? { name: 'Sample Staff', character: 'Robin Sample', rank: this.settings.rank, since: opened - 2 * HOUR - 14 * MIN } : STAFF[i - 1];
      let name = s?.name ?? pick(TAGS);
      while (used.has(name)) name = `${pick(TAGS)}${Math.floor(random() * 99)}`;
      used.add(name);
      let character = s?.character ?? `${pick(FIRST)} ${pick(LAST)}`;
      if (crowd === 'long' && !s) { name = `${name}_xX_the_very_last_cowboy_of_Paleto_Bay_${i}`; character = `${pick(FIRST)} Maximiliana van ${pick(LAST)}-${pick(LAST)} the Third`; }
      const id = i * 3 + 2 + Math.floor(random() * 3);
      return { id, name, character, group: s ? '' : pick(GROUPS), ping: Math.round(24 + random() * random() * 190), joinedAt: s ? s.since : opened - Math.floor((0.05 + random() * 0.95) * 6.8 * HOUR), rank: s?.rank ?? null, isNew: !s && random() < 0.12, report: null, warnings: !s && random() < 0.16 ? 1 + Math.floor(random() * 3) : 0, frozen: false };
    }).sort((a, b) => a.id - b.id);
    const plain = this.players.filter((p) => !p.rank);
    const [a, b, c, d, e, f] = [0, 7, 15, 22, 28, 33].map((i) => plain[i] ?? plain[0] ?? this.players[0]!) as [PlayerRow, PlayerRow, PlayerRow, PlayerRow, PlayerRow, PlayerRow];
    b.warnings = 3; if (size > 1) { b.isNew = false; c.ping = 204; }
    const say = (at: number, from: 'staff' | 'player' | 'system', name: string, text: string) => ({ id: this.next++, at: opened - at * MIN, from, name, text });
    this.reports = size < 2 ? [] : [
      this.report(214, 'Rule break', 'open', a, `${b.name} rammed me off the Del Perro Freeway three times and then shot me without saying a word. I was on my way to the garage and had no chance to answer.`, 14, [b]),
      this.report(215, 'Cheating', 'open', c, 'A player near the Paleto bank does not lose any health. Four of us were shooting.', 6, [d, e]),
      this.report(216, 'Bug', 'claimed', f, 'My car fell through the floor of the garage in Mission Row, and now the garage says it is still out.', 23, [], { claimedBy: 'Sample Staff', claimedByMe: true, messages: [say(21, 'system', '', 'Sample Staff claimed this report'), say(20, 'staff', 'Sample Staff', 'Hi, I am looking at it now. Which car is it, and do you remember the plate?'), say(18, 'player', f.name, 'The black Sultan. I think the plate starts with 4KV.'), say(17, 'staff', 'Sample Staff', 'Found it. It is under the map near the garage. I will put it back in storage, one moment.')] }),
      this.report(213, 'Harassment', 'claimed', e, 'Someone follows me around since this morning and keeps insulting me over voice chat.', 31, [a], { claimedBy: 'Mirabel', messages: [say(29, 'system', '', 'Mirabel claimed this report'), say(28, 'staff', 'Mirabel', 'I am with you now. Please stay where you are.')] }),
      this.report(212, 'Other', 'resolved', d, 'Can I get my character name changed? I made a typo.', 96, [], { claimedBy: 'Halden', closedAt: opened - 88 * MIN, resolution: 'Name corrected. Rejoin to see it.' }),
      this.report(211, 'Rule break', 'resolved', c, 'Group of people camping the hospital.', 178, [], { claimedBy: 'Oskar T', closedAt: opened - 161 * MIN, resolution: 'Two players warned, the area is clear again.' }),
      this.report(210, 'Bug', 'resolved', a, 'The vending machine at Legion Square takes money and gives nothing.', 305, [], { claimedBy: 'Peppercorn', closedAt: opened - 290 * MIN, resolution: 'Known problem, passed on to the developers. Money returned.' }),
    ];
    for (const r of this.reports) if (r.status !== 'resolved') { const p = this.players.find((x) => x.name === r.reporter.name); if (p) p.report = r.id; }
    if (size > 1) {
      const log: [number, string, string, PlayerRow | string, string | null, LogEntry['tone']][] = [[3, 'Mirabel', 'brought', e, null, 'plain'], [9, 'Oskar T', 'warned', b, 'Vehicle deathmatch', 'warn'], [17, 'Halden', 'healed', d, null, 'plain'], [24, 'Oskar T', 'kicked', 'glasshouse', 'Not responding to staff', 'bad'], [41, 'Mirabel', 'gave', c, '1 Phone, lost to a bug', 'plain'], [54, 'Halden', 'kicked', 'northbound', 'Inappropriate name', 'bad'], [88, 'Halden', 'resolved', 'report 212', null, 'ok'], [102, 'Peppercorn', 'sent a message to', f, null, 'plain'], [103, 'Mirabel', 'warned', b, 'Random deathmatch', 'warn'], [161, 'Oskar T', 'resolved', 'report 211', null, 'ok'], [192, 'Halden', 'banned', 'paperplane', 'Combat logging, 3 days', 'bad']];
      for (const [m, by, action, target, reason, tone] of log.reverse()) this.write(action, typeof target === 'string' ? target : target.name, typeof target === 'string' ? null : target.id, reason, tone, by, opened - m * MIN);
    }
    this.notices = size < 2 ? [] : [
      { id: 'n1', at: opened - 6 * MIN, title: 'New report 215', text: `${c.name}: Cheating`, tone: 'warn', report: 215 },
      { id: 'n2', at: opened - 14 * MIN, title: 'New report 214', text: `${a.name}: Rule break`, tone: 'warn', report: 214 },
      { id: 'n3', at: opened - 134 * MIN, title: "You're on duty", text: 'Clocked on when your character loaded.', tone: 'ok' },
    ];
    this.people();
    this.history = [];
    for (let t = opened - 12 * HOUR; t < opened - 5 * MIN; t += 10 * MIN) {
      const h = (t - (opened - 12 * HOUR)) / HOUR;
      const since = (t - this.startedAt) / HOUR;
      const curve = since < 0 ? 0.42 + 0.1 * Math.sin(h * 1.3) : Math.min(0.97, 0.12 + since * 0.2) + 0.12 * Math.exp(-(((since - 6) / 0.8) ** 2));
      this.history.push({ at: t, players: Math.max(since > -0.08 && since < 0.08 ? 0 : 1, Math.round(Math.min(size * curve + random() * size * 0.05, size === 200 ? 200 : 48))) });
    }
  }
  private report(id: number, category: string, status: Report['status'], from: PlayerRow, description: string, minutes: number, involved: PlayerRow[], more: Partial<Report> = {}): Report {
    return { id, category, status, reporter: { id: from.id, name: from.name }, description, claimedBy: null, claimedByMe: false, createdAt: Date.now() - minutes * MIN, closedAt: null, resolution: null, messages: [], involved: involved.map((p) => ({ id: p.id, name: p.name, character: p.character, online: true, warnings: p.warnings })), ...more };
  }
  private detail(p: PlayerRow) {
    const known = this.details.get(p.id);
    if (known) return known;
    seed = Math.abs(p.id) * 7919 + (p.id < 0 ? 77 : 11);
    const police = p.group === 'Police';
    const items = [slot(1, 'phone', 1), slot(2, 'money', 180 + Math.floor(random() * 9000)), slot(3, 'water', 1 + Math.floor(random() * 5)), slot(4, 'burger', 1 + Math.floor(random() * 4)), slot(5, 'card_id', 1, p.character), slot(6, 'carkey', 1, plate()), ...(random() < 0.6 || police ? [slot(7, 'WEAPON_PISTOL', 1, `Serial ${100000 + Math.floor(random() * 899999)}`), slot(8, 'ammo-9', 24 + Math.floor(random() * 60))] : []), ...(random() < 0.5 ? [slot(9, 'lockpick', 2)] : []), ...(random() < 0.6 ? [slot(10, 'bandage', 5)] : []), ...(random() < 0.4 ? [slot(11, 'radio', 1)] : []), ...(random() < 0.3 ? [slot(12, 'black_money', 2400)] : []), ...(police ? [slot(13, 'armour', 1), slot(14, 'WEAPON_FLASHLIGHT', 1)] : [])];
    const vehicles: Vehicle[] = p.rank ? [] : Array.from({ length: 1 + Math.floor(random() * 3) }, (_, i) => ({ plate: plate(), model: pick(MODELS), place: i ? 'Mission Row garage' : pick(PLACES), out: i === 0 && random() < 0.7 }));
    const logged = this.actions.filter((x) => x.action === 'warned' && x.targetId === p.id).map((x): Punishment => ({ id: x.id, at: x.at, kind: 'warn', by: x.by, reason: x.reason ?? '', until: null, state: 'done' }));
    const older = Array.from({ length: Math.max(0, p.warnings - logged.length) }, (_, i): Punishment => ({ id: i, at: opened - ([0.5, 2.6, 4.9][i]! + random() * 1.8) * DAY, kind: 'warn', by: pick(['Oskar T', 'Mirabel', 'Halden']), reason: pick(['Disrespect', 'Vehicle deathmatch', 'Random deathmatch', 'Breaking character', 'Blocking the hospital entrance', 'Advertising in chat', 'Combat logging']), until: null, state: 'done' }));
    const punishments: Punishment[] = [...logged, ...older];
    const second = [...punishments].sort((x, y) => x.at - y.at)[1];
    if (p.warnings >= 3) punishments.push({ id: 90, at: opened - 21 * DAY, kind: 'ban', by: 'Halden', reason: 'Random deathmatch, repeated', until: opened - 18 * DAY, state: 'ended' });
    const notes: Note[] = second ? [{ id: 1, at: second.at + 4 * MIN, by: second.by, text: 'Talked to them after the second warning. Says a younger brother was playing. Next time it is a ban.' }, { id: 2, at: opened - 9 * DAY, by: 'Halden', text: 'Friendly on voice, but often drives into people at Legion Square.' }] : random() < 0.25 ? [{ id: 1, at: opened - 3 * DAY, by: 'Peppercorn', text: 'New to roleplay. I explained the rules, be patient with them.' }] : [];
    const d: Omit<Profile, keyof PlayerRow | 'reports'> = {
      leftAt: null, stateId: `${pick([...letters])}${pick([...letters])}${1000 + Math.floor(random() * 8999)}`, firstSeen: p.isNew ? p.joinedAt : opened - Math.floor(5 + random() * 200) * DAY, playtime: p.isNew ? opened - p.joinedAt : Math.floor(10 + random() * 400) * HOUR,
      health: 40 + Math.floor(random() * 61), armour: police ? 100 : random() < 0.3 ? 50 : 0, dead: false, place: pick(PLACES), driving: random() < 0.5 && vehicles[0] ? `${vehicles[0].model}, ${vehicles[0].plate}` : null, spectating: false, canReturn: false,
      groups: p.group ? [{ name: p.group, grade: pick(['Trainee', 'Officer', 'Senior', 'Lead']) }] : [], identifiers: [{ kind: 'Discord', masked: `••••••${1000 + Math.floor(random() * 8999)}` }, { kind: 'FiveM', masked: `••••${100 + Math.floor(random() * 899)}` }, { kind: 'License', masked: `••••••••${Math.floor(random() * 65535).toString(16).padStart(4, '0')}` }],
      inventory: { weight: 0, maxWeight: 30_000, slots: 50, items }, vehicles, notes, punishments,
      activity: [...punishments.map((x, i) => ({ id: 500 + i, at: x.at, kind: 'staff' as const, text: `${x.by} ${x.kind === 'ban' ? 'banned' : 'warned'} them`, detail: x.reason })), ...this.actions.filter((x) => x.targetId === p.id).flatMap((x) => this.staffActivity(x)), { id: 1, at: p.joinedAt, kind: 'session' as const, text: 'Joined the server' }, { id: 2, at: opened - 27 * HOUR, kind: 'session' as const, text: 'Left the server', detail: 'After 3 h 12 min' }, { id: 3, at: opened - 30.2 * HOUR, kind: 'session' as const, text: 'Joined the server' }, ...this.reports.filter((r) => r.reporter.name === p.name).map((r) => ({ id: 700 + r.id, at: r.createdAt, kind: 'report' as const, text: `Sent report ${r.id}`, detail: r.category }))].filter((x) => !p.isNew || x.at >= p.joinedAt).sort((x, y) => y.at - x.at),
    };
    this.weigh(d);
    this.details.set(p.id, d);
    return d;
  }
}
