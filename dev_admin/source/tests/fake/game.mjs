import assert from 'node:assert/strict';

export function joaat(text) {
  let hash = 0;
  for (const c of Buffer.from(text.toLowerCase())) {
    hash = (hash + c) >>> 0;
    hash = (hash + (hash << 10)) >>> 0;
    hash = (hash ^ (hash >>> 6)) >>> 0;
  }
  hash = (hash + (hash << 3)) >>> 0;
  hash = (hash ^ (hash >>> 11)) >>> 0;
  return (hash + (hash << 15)) >>> 0;
}
const many = (...values) => Object.assign(values, { many: true });
const flat = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const copy = (v) => JSON.parse(JSON.stringify(v));

const VEHICLES = {
  sultan: { name: 'Sultan', make: 'Karin', class: 1, type: 'automobile', category: 'land' },
  buzzard: { name: 'Buzzard', make: 'Nagasaki', class: 15, type: 'heli', category: 'air' },
  bati: { name: 'Bati 801', make: 'Pegassi', class: 8, type: 'bike', category: 'land' },
  armytrailer: { name: 'Army Trailer', class: 11, type: 'trailer', category: 'trailer' },
};
const ITEMS = {
  water: { name: 'water', label: 'Water', weight: 500 },
  bandage: { name: 'bandage', label: 'Bandage', weight: 115, client: { image: 'burger_chicken.png' } },
  money: { name: 'money', label: 'Money', weight: 0 },
  WEAPON_PISTOL: { name: 'WEAPON_PISTOL', label: 'Pistol', weight: 1130 },
};

export class Game {
  constructor(world) {
    Object.assign(this, { world, entities: new Map(), peds: new Map(), buckets: new Map(), kvp: new Map(), files: {}, state: {}, dead: new Set(), bags: new Map(), owned: new Map(), next: 1000, ground: 30, beats: 0, holds: new Set(), groups: new Map(), pings: new Map(), stuck: new Set(), heals: true, writes: true });
    this.meta = { dev_discord: { dependency: ['oxmysql'] }, dev_admin: {}, ox_core: { dependency: ['oxmysql', 'ox_lib'] }, ox_inventory: { dependency: ['ox_core'] }, 'vMenu.Enhanced': {}, monitor: {} };
    for (const sql of ['CREATE TABLE characters (charId INTEGER PRIMARY KEY, stateId TEXT, fullName TEXT)', 'CREATE TABLE vehicles (id INTEGER PRIMARY KEY, plate TEXT, vin TEXT, owner INTEGER, model TEXT, stored TEXT)']) world.database.db.exec(sql);
    this.server = this.serverNatives();
    this.ox_core = this.core();
    this.ox_inventory = this.inventory();
  }

  add(type, model, at, more = {}) {
    const id = this.next++;
    const now = { x: at.x, y: at.y, z: at.z, h: at.h ?? 0, health: type === 1 ? 200 : 1000, armour: 0, engine: 1000, body: 1000 };
    const e = { id, net: id - 990, type, model, hash: joaat(model), now, sent: { ...now }, bucket: at.bucket ?? 0, owner: 0, seats: {}, plate: '', flags: {}, attached: 0, ...more };
    this.entities.set(id, e);
    return e;
  }
  of(id) {
    return this.entities.get(id);
  }
  ped(src) {
    return this.of(this.peds.get(Number(src)));
  }
  where(src) {
    const e = this.ped(src);
    return { ...e.now, bucket: this.buckets.get(Number(src)) ?? 0 };
  }
  spawn(src, at) {
    const id = Number(src);
    if (this.peds.has(id)) return this.ped(id);
    const e = this.add(1, 'mp_m_freemode_01', at ?? { x: 100 * id, y: 50, z: 30, h: 90 }, { player: id, owner: id });
    this.peds.set(id, e.id);
    this.buckets.set(id, this.buckets.get(id) ?? 0);
    if (!this.bags.has(id)) this.bags.set(id, { slots: 50, maxWeight: 30000, items: { 1: { slot: 1, name: 'water', label: 'Water', count: 3, weight: 1500, metadata: {} } } });
    return e;
  }
  remove(src) {
    const id = Number(src);
    const e = this.ped(id);
    if (e) { this.leaveCar(e); this.entities.delete(e.id); }
    for (const map of [this.peds, this.buckets, this.bags, this.groups]) map.delete(id);
    this.dead.delete(id);
  }
  car(model, at, more) {
    return this.add(2, model, at, { plate: 'DEV 001', ...more });
  }
  sit(src, car, seat = -1) {
    const e = this.ped(src);
    car.seats[seat] = e.id;
    e.inside = car.id;
    Object.assign(e.now, { x: car.now.x, y: car.now.y, z: car.now.z });
  }
  drop(id) {
    for (const ped of Object.values(this.of(id)?.seats ?? {})) if (this.of(ped)) this.of(ped).inside = 0;
    this.entities.delete(id);
  }
  leaveCar(ped) {
    const car = this.of(ped.inside);
    if (car) for (const seat of Object.keys(car.seats)) if (car.seats[seat] === ped.id) delete car.seats[seat];
    ped.inside = 0;
  }
  sync() {
    if (++this.beats % 6) return;
    for (const e of this.entities.values()) {
      if (e.inside) { const car = this.of(e.inside); if (car) Object.assign(e.now, { x: car.now.x, y: car.now.y, z: car.now.z }); }
      e.sent = { ...e.now };
    }
  }
  sayState(key) {
    const { world } = this;
    world.later(() => { for (const c of world.clients.values()) c.lua?.run(`__state(${JSON.stringify(key)})`); });
  }

  serverNatives() {
    const { world } = this;
    const seen = (id, what, other = 0) => this.of(id)?.sent[what] ?? other;
    const all = (type) => [...this.entities.values()].filter((e) => e.type === type).map((e) => e.id);
    const deps = (n, key) => (key === 'dependency' ? this.meta[n]?.dependency ?? [] : []);
    return {
      GetPlayerPed: (id) => this.peds.get(Number(id)) ?? 0,
      DoesEntityExist: (id) => this.entities.has(id),
      GetEntityCoords: (id) => ({ x: seen(id, 'x'), y: seen(id, 'y'), z: seen(id, 'z') }),
      GetEntityHeading: (id) => seen(id, 'h'),
      GetEntityHealth: (id) => seen(id, 'health'),
      GetEntityMaxHealth: () => 200,
      GetPedArmour: (id) => seen(id, 'armour'),
      GetEntityModel: (id) => this.of(id)?.hash ?? 0,
      GetEntityType: (id) => this.of(id)?.type ?? 0,
      GetEntityRoutingBucket: (id) => { const e = this.of(id); return e?.player ? this.buckets.get(e.player) ?? 0 : e?.bucket ?? 0; },
      SetEntityRoutingBucket: (id, bucket) => { this.of(id).bucket = bucket; },
      GetPlayerRoutingBucket: (id) => this.buckets.get(Number(id)) ?? 0,
      SetPlayerRoutingBucket: (id, bucket) => { assert.ok(Number.isInteger(bucket)); this.buckets.set(Number(id), bucket); },
      GetEntityAttachedTo: (id) => this.of(id)?.attached ?? 0,
      GetAllVehicles: () => all(2),
      GetAllPeds: () => all(1),
      GetAllObjects: () => all(3),
      IsPedAPlayer: (id) => Boolean(this.of(id)?.player),
      GetVehiclePedIsIn: (id) => this.of(id)?.inside || 0,
      GetPedInVehicleSeat: (id, seat) => this.of(id)?.seats[seat] ?? 0,
      GetVehicleType: (id) => VEHICLES[this.of(id)?.model]?.type ?? 'automobile',
      GetVehicleNumberPlateText: (id) => (this.of(id)?.plate ?? '').padEnd(8, ' '),
      GetVehicleBodyHealth: (id) => seen(id, 'body'),
      GetVehicleEngineHealth: (id) => seen(id, 'engine'),
      DeleteEntity: (id) => { if (!this.stuck.has(id)) this.drop(id); },
      NetworkGetNetworkIdFromEntity: (id) => this.of(id)?.net ?? 0,
      NetworkGetEntityFromNetworkId: (net) => [...this.entities.values()].find((e) => e.net === net)?.id ?? 0,
      NetworkGetEntityOwner: (id) => this.of(id)?.owner || -1,
      GetPlayerPing: (id) => this.pings.get(Number(id)) ?? 42,
      GetPlayerTimeOnline: (id) => { const c = world.clients.get(Number(id)); return c ? Math.floor((Date.now() - c.joinedAt) / 1000) : 0; },
      GetConvarInt: (name, standard) => Number(world.server.convars[name] ?? standard),
      SetResourceKvp: (key, value) => void this.kvp.set(key, value),
      GetResourceKvpString: (key) => this.kvp.get(key) ?? null,
      DeleteResourceKvp: (key) => void this.kvp.delete(key),
      SaveResourceFile: (resource, name, text, length) => {
        assert.equal(resource, 'dev_admin');
        assert.match(name, /^exports\/[\w-]+\.csv$/);
        if (!this.writes) return false;
        assert.equal(Buffer.byteLength(text), length);
        this.files[name] = text;
        return true;
      },
      GetResourceMetadata: (n, key, i = 0) => (key === 'dependency' || key === 'dependencie' ? deps(n, key)[i] ?? null : key === 'description' ? this.meta[n]?.description ?? null : n === 'dev_discord' ? '1.2.0' : '1.0.0'),
      GetNumResourceMetadata: (n, key) => deps(n, key).length,
      StartResource: (n) => { world.later(() => { if (this.broken === n) return; world.server.resources[n] = 'started'; world.server.fire('onResourceStart', [n]); }); return true; },
      StopResource: (n) => { world.later(() => { world.server.fire('onResourceStop', [n]); world.server.resources[n] = 'stopped'; }); return true; },
      TriggerLatentClientEvent: (name, target, rate, ...args) => { assert.ok(rate >= 100_000); return world.natives.TriggerClientEvent(name, target, ...args); },
      stateGet: (key) => this.state[key] ?? null,
      stateSet: (key, value) => { if (value === null) delete this.state[key]; else this.state[key] = value; this.sayState(key); },
      playerState: (src, key) => (key === 'isDead' ? this.dead.has(Number(src)) : null),
    };
  }

  core() {
    const { world } = this;
    const live = (src) => (world.server.characters.has(Number(src)) ? { source: Number(src), charId: world.server.characters.get(Number(src)), stateId: `AB${1000 + Number(src)}` } : undefined);
    const vehicle = (e) => (e?.vin ? { entity: e.id, vin: e.vin, plate: e.plate, netId: e.net, id: e.dbId, owner: e.charId, model: e.model } : undefined);
    const byVin = (vin) => [...this.entities.values()].find((e) => e.vin === vin);
    return {
      GetPlayer: live,
      CallPlayer: (src, method, key) => {
        assert.ok(live(src));
        if (method === 'getGroups') return { ...(this.groups.get(Number(src)) ?? {}) };
        assert.equal(method, 'get');
        return { name: `Alex ${world.server.players.get(String(src)).name.replace(/\W/g, '')}`, activeGroup: Object.keys(this.groups.get(Number(src)) ?? {})[0] }[key];
      },
      GetVehicleData: () => copy(VEHICLES),
      GetVehicleFromNetId: (net) => vehicle([...this.entities.values()].find((e) => e.net === net)),
      CallVehicle: (vin, method, ...args) => {
        const e = byVin(vin);
        assert.ok(e, 'CallVehicle needs a vehicle that exists');
        if (this.stuck.has(e.id)) return;
        if (method === 'setStored') { const [stored, despawn] = args; world.database.db.prepare('UPDATE vehicles SET stored = ? WHERE id = ?').run(stored, e.dbId); if (despawn) this.drop(e.id); } else { assert.equal(method, 'remove'); this.drop(e.id); }
      },
      CreateVehicle: (data, at, heading) => {
        assert.ok(VEHICLES[data.model] && [at.x, at.y, at.z, heading].every(Number.isFinite));
        if (this.noCars) throw new Error('no room');
        return vehicle(this.car(data.model, { ...at, h: heading }, { vin: `VIN${this.next}`, plate: `DEV ${this.next % 1000}` }));
      },
    };
  }

  inventory() {
    const bag = (src) => this.bags.get(Number(src));
    const held = (b) => Object.values(b.items).reduce((n, i) => n + i.weight, 0);
    const amount = (src, name) => Object.values(bag(src)?.items ?? {}).filter((i) => i.name === name).reduce((n, i) => n + i.count, 0);
    return {
      Items: () => copy(ITEMS),
      GetInventory: (src) => { const b = bag(src); return b && { ...copy(b), weight: held(b), items: Object.values(copy(b.items)) }; },
      GetItemCount: amount,
      CanCarryItem: (src, name, count) => held(bag(src)) + ITEMS[name].weight * count <= bag(src).maxWeight,
      AddItem: (src, name, count) => {
        const b = bag(src);
        const old = Object.values(b.items).find((i) => i.name === name);
        const slot = old?.slot ?? Array.from({ length: b.slots }, (_, i) => i + 1).find((i) => !b.items[i]);
        if (!slot) return false;
        b.items[slot] = { slot, name, label: ITEMS[name].label, count: (old?.count ?? 0) + count, weight: ((old?.count ?? 0) + count) * ITEMS[name].weight, metadata: old?.metadata ?? {} };
        return true;
      },
      GetSlot: (src, slot) => bag(src).items[slot],
      RemoveItem: (src, name, count, _meta, slot) => {
        const i = bag(src).items[slot];
        if (!i || i.name !== name || i.count < count) return false;
        i.weight -= (i.weight / i.count) * count;
        i.count -= count;
        if (!i.count) delete bag(src).items[slot];
        return true;
      },
      ClearInventory: (src) => { for (const slot of Object.keys(bag(src).items)) if (!bag(src).items[slot].metadata.locked) delete bag(src).items[slot]; },
    };
  }

  clientNatives(c) {
    const { world } = this;
    const nothing = () => undefined;
    const me = () => this.ped(c.src);
    const now = (id) => this.of(id)?.now ?? { x: 0, y: 0, z: 0, h: 0, health: 0 };
    const flag = (name) => (id, on) => { const e = this.of(id); if (e) e.flags[name] = on; };
    const inScope = (src) => { const a = me(), b = this.ped(src); return Boolean(a && b) && flat(a.now, b.now) < 424 && (this.buckets.get(c.src) ?? 0) === (this.buckets.get(src) ?? 0); };
    const serverId = (player) => (player === 128 ? c.src : player);
    const label = new Map([['dev_admin_open', 'F6'], ['dev_admin_pop', 'F7'], ['dev_admin_claim', 'F9']].map(([name, key]) => [joaat(name), key]));
    const quiet = ['SetDrawOrigin', 'ClearDrawOrigin', 'SetTextFont', 'SetTextScale', 'SetTextColour', 'SetTextOutline', 'SetTextCentre', 'BeginTextCommandDisplayText', 'EndTextCommandDisplayText', 'SetBlipSprite', 'SetBlipScale', 'SetBlipAsShortRange', 'BeginTextCommandSetBlipName', 'EndTextCommandSetBlipName', 'RequestCollisionAtCoord', 'SetGameplayCamRelativeHeading', 'SetEntityVelocity', 'SetVehicleOnGroundProperly', 'ClearPedBloodDamage', 'SetVehicleDeformationFixed', 'SetVehiclePetrolTankHealth', 'EnableControlAction', 'SetLocalPlayerVisibleLocally', 'SetWeatherTypeOvertimePersist'];
    return {
      ...Object.fromEntries(quiet.map((name) => [name, nothing])),
      AddTextComponentSubstringPlayerName: (text) => { c.written.add(text); },
      PlayerPedId: () => me()?.id ?? 0,
      GetActivePlayers: () => [128, ...[...this.peds.keys()].filter((src) => src !== c.src && inScope(src))],
      GetPlayerPed: (player) => (serverId(player) === c.src || inScope(serverId(player)) ? this.peds.get(serverId(player)) ?? 0 : 0),
      GetPlayerServerId: serverId,
      GetPlayerFromServerId: (src) => (src === c.src ? 128 : inScope(src) ? src : -1),
      GetPlayerName: (player) => world.server.players.get(String(serverId(player)))?.name ?? '**Invalid**',
      DoesEntityExist: (id) => this.entities.has(id),
      GetEntityCoords: (id) => { const { x, y, z } = now(id); return { x, y, z }; },
      GetEntityHeading: (id) => now(id).h,
      SetEntityHeading: (id, h) => { now(id).h = h; },
      SetEntityRotation: (id, x, y) => { this.of(id).flags.upright = x === 0 && y === 0; },
      SetEntityCoordsNoOffset: (id, x, y, z) => {
        assert.ok([x, y, z].every(Number.isFinite), 'a position must be numbers');
        const e = this.of(id);
        if (!e) return;
        assert.ok(!e.inside, 'a person inside a vehicle was moved without getting out first');
        Object.assign(e.now, { x, y, z });
      },
      GetGroundZFor_3dCoord: (_x, _y, from) => many(from > this.ground, from > this.ground ? this.ground : 0),
      GetWaterHeightNoWaves: () => many(false, 0),
      HasCollisionLoadedAroundEntity: () => true,
      FreezeEntityPosition: flag('frozen'),
      SetEntityVisible: flag('visible'),
      SetEntityCollision: flag('solid'),
      SetEntityInvincible: flag('safe'),
      SetPlayerInvincible: (_player, on) => { c.safe = on; },
      SetEntityAlpha: flag('alpha'),
      ResetEntityAlpha: (id) => { delete this.of(id)?.flags.alpha; },
      IsPedInAnyVehicle: (id) => Boolean(this.of(id)?.inside),
      GetVehiclePedIsIn: (id) => this.of(id)?.inside || 0,
      GetPedInVehicleSeat: (id, seat) => this.of(id)?.seats[seat] ?? 0,
      IsVehicleSeatFree: (id, seat) => !this.of(id)?.seats[seat],
      GetVehicleMaxNumberOfPassengers: () => 3,
      SetPedIntoVehicle: (_ped, id, seat) => this.sit(c.src, this.of(id), seat),
      ClearPedTasksImmediately: (id) => this.leaveCar(this.of(id)),
      NetworkResurrectLocalPlayer: (x, y, z, h, ms) => { assert.ok([x, y, z, h].every(Number.isFinite) && Number.isInteger(ms)); this.dead.delete(c.src); me().now.health = 200; },
      IsEntityDead: () => this.dead.has(c.src),
      GetEntityMaxHealth: () => 200,
      SetEntityHealth: (id, health) => { if (this.heals) now(id).health = health; },
      DoScreenFadeOut: () => { c.dark = true; },
      DoScreenFadeIn: () => { c.dark = false; },
      IsScreenFadedOut: () => c.dark,
      NetworkSetInSpectatorMode: (on, ped) => { c.watching = on ? this.of(ped)?.player ?? null : null; },
      NetworkIsInSpectatorMode: () => c.watching !== null,
      DisableAllControlActions: () => { c.blocked = world.clock(); },
      IsDisabledControlJustPressed: (_p, control) => c.taps.delete(control),
      GetFrameTime: () => 0.05,
      GetGameplayCamCoord: () => { const { x, y, z } = now(me().id); return { x, y, z: z + 1 }; },
      GetGameplayCamRot: () => ({ x: c.pitch, y: 0, z: 0 }),
      StartExpensiveSynchronousShapeTestLosProbe: () => 7,
      GetShapeTestResult: () => many(2, this.of(c.lookingAt) ? 1 : 0, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, this.of(c.lookingAt) ? c.lookingAt : 0),
      GetEntityType: (id) => this.of(id)?.type ?? 0,
      GetEntityModel: (id) => (this.of(id)?.hash ?? 0) | 0,
      GetEntityArchetypeName: (id) => this.of(id)?.model ?? '',
      NetworkGetEntityIsNetworked: () => true,
      NetworkGetEntityOwner: (id) => { const owner = this.of(id)?.owner; return !owner ? -1 : owner === c.src ? 128 : owner; },
      NetworkGetNetworkIdFromEntity: (id) => this.of(id)?.net ?? 0,
      NetworkGetEntityFromNetworkId: (net) => [...this.entities.values()].find((e) => e.net === net)?.id ?? 0,
      NetworkDoesNetworkIdExist: (net) => [...this.entities.values()].some((e) => e.net === net),
      NetworkHasControlOfEntity: (id) => this.of(id)?.owner === c.src,
      NetworkRequestControlOfEntity: (id) => { const e = this.of(id); if (!this.holds.has(id)) e.owner = c.src; },
      SetVehicleFixed: (id) => { now(id).body = 1000; },
      SetVehicleEngineHealth: (id, v) => { now(id).engine = v; },
      SetVehicleBodyHealth: (id, v) => { now(id).body = v; },
      SetVehicleUndriveable: nothing,
      AddBlipForEntity: (id) => { c.blips.set(++this.next, id); return this.next; },
      DoesBlipExist: (id) => c.blips.has(id),
      RemoveBlip: (id) => { c.blips.delete(id); },
      SetNuiFocus: (keys, mouse) => { assert.equal(keys, mouse); c.focused = keys; },
      SendNUIMessage: (message) => { world.later(() => c.page?.receive(copy(message))); },
      NetworkOverrideClockTime: (h, m) => { assert.ok(h >= 0 && h < 24 && m >= 0 && m < 60); c.time = [h, m]; },
      NetworkClearClockTimeOverride: () => { c.time = null; },
      SetWeatherTypeNowPersist: (name) => { c.weather = name; },
      SetOverrideWeather: (name) => { c.weather = name; },
      ClearOverrideWeather: () => { c.weather = null; },
      ClearWeatherTypePersist: () => { c.weather = null; },
      GetClockHours: () => 13,
      GetClockMinutes: () => 37,
      GetPrevWeatherTypeHashName: () => joaat('CLOUDS') | 0,
      GetStreetNameAtCoord: () => many(111, 0),
      GetStreetNameFromHashKey: () => 'Vespucci Blvd',
      GetNameOfZone: () => 'VCANA',
      GetLabelText: (text) => (text === 'VCANA' ? 'Vespucci Canals' : 'NULL'),
      GetControlInstructionalButton: (_pad, hash) => c.keyLabel ?? `t_${label.get((hash & 0x7fffffff) >>> 0) ?? label.get(hash >>> 0) ?? 'F6'}`,
      stateGet: (key) => this.state[key] ?? null,
    };
  }
}

export class Page {
  constructor(client) {
    Object.assign(this, { client, number: 0, mode: 'closed', cursor: false, place: null, screen: {}, alerts: [], keys: null, watches: new Map(), calls: new Map(), seen: [], silent: false });
    this.beat = setInterval(() => { if (this.cursor && !this.silent) this.post('alive', {}); }, 200);
  }
  post(name, body) {
    this.client.lua?.nui(name, body);
  }
  receive(m) {
    if (this.silent) return;
    this.seen.push(m);
    if (m.type === 'open') { this.place = m.place ?? null; this.move('panel', true); }
    else if (m.type === 'close') { this.mode = 'closed'; this.cursor = false; this.post('move', { mode: 'closed', cursor: false }); }
    else if (m.type === 'cursor') { this.cursor = m.on; }
    else if (m.type === 'keys') this.keys = m.keys;
    else if (m.type === 'screen') Object.assign(this.screen, m.screen);
    else if (m.type === 'alert') { this.alerts = [...this.alerts.filter((a) => a.id !== m.alert.id), m.alert]; } else if (m.type === 'unalert') this.alerts = this.alerts.filter((a) => a.id !== m.id);
    else if (m.type === 'answer') { this.calls.get(m.id)?.(m); this.calls.delete(m.id); }
    else if (m.type === 'data') { const w = this.watches.get(m.id); if (w) { Object.assign(w, { value: m.value, lost: null }); w.updates++; } }
    else if (m.type === 'lost') { const w = this.watches.get(m.id); if (w) w.lost = { reason: m.reason, message: m.message }; }
    else assert.fail(`the page does not know ${m.type}`);
  }
  move(mode, cursor) {
    Object.assign(this, { mode, cursor });
    this.post('move', { mode, cursor });
  }
  watch(topic, args = null) {
    const id = ++this.number;
    const w = { id, topic, value: null, lost: null, updates: 0, stop: () => { this.watches.delete(id); this.post('unwatch', { id }); } };
    this.watches.set(id, w);
    this.post('watch', { id, topic, args });
    return w;
  }
  call(name, args = {}) {
    const id = ++this.number;
    return new Promise((done) => { this.calls.set(id, done); this.post('call', { id, name, args }); });
  }
  close() {
    clearInterval(this.beat);
  }
}
