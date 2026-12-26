import type { Topics } from './api';
import type { OnScreen } from './host';

type Raw = Record<string, unknown>;
type Shapes = { [K in keyof Topics]: (value: unknown) => Topics[K]['value'] };

const isTable = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const table = (v: unknown): Raw => (isTable(v) ? v : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : isTable(v) ? Object.values(v) : []);
const absent = (v: unknown) => v === undefined || v === false;
const fill = (v: unknown, ...keys: string[]): Raw => {
  const out: Raw = { ...table(v) };
  for (const key of keys) if (absent(out[key])) out[key] = null;
  return out;
};
const each = (v: unknown, f: (x: unknown) => Raw): Raw[] => list(v).map(f);

const NOBODY = 'No character yet';
const player = (v: unknown): Raw => { const p = fill(v, 'rank', 'report'); return { ...p, character: p.character || NOBODY }; };
const report = (v: unknown): Raw => { const r = fill(v, 'claimedBy', 'closedAt'); return { ...r, reporter: fill(r.reporter, 'id') }; };
const entry = (v: unknown): Raw => fill(v, 'target', 'targetId', 'reason', 'rank', 'before', 'after');
const punishment = (v: unknown): Raw => fill(v, 'until', 'source');
const spot = (v: unknown): Raw => { const s = fill(v, 'entity'); return { ...s, entity: s.entity ? fill(s.entity, 'net', 'owner') : null }; };

export const shapes = {
  session: (v) => {
    const s = table(v), tools = table(s.tools);
    return { ...s, permissions: list(s.permissions), notices: list(s.notices), duty: fill(s.duty, 'startedAt'), limits: fill(s.limits, 'ban', 'revive', 'world', 'cars'), tools: { ...tools, on: list(tools.on), spectating: tools.spectating || null } };
  },
  dashboard: (v) => {
    const d = fill(v, 'oldestOpen', 'actions', 'staff');
    return { ...d, history: list(d.history), marks: list(d.marks), attention: each(d.attention, (a) => fill(a, 'since')), actions: d.actions && each(d.actions, entry), staff: d.staff && list(d.staff), reports: each(d.reports, report) };
  },
  players: (v) => each(v, player),
  player: (v) => {
    const given = table(v), bag = table(given.inventory);
    return {
      ...player(v), leftAt: given.leftAt || null, driving: given.driving || null, place: given.place || '–', groups: list(given.groups), identifiers: list(given.identifiers), vehicles: list(given.vehicles), notes: list(given.notes),
      reports: each(given.reports, report), punishments: each(given.punishments, punishment), activity: list(given.activity), inventory: { ...bag, items: each(bag.items, (i) => fill(i, 'image')) },
    };
  },
  reports: (v) => each(v, report),
  report: (v) => { const r = fill(report(v), 'resolution'); return { ...r, messages: each(r.messages, (m) => fill(m, 'at')), involved: list(r.involved) }; },
  items: (v) => each(v, (i) => fill(i, 'image')),
  punishments: (v) => each(v, (x) => fill(punishment(x), 'lifted')),
  people: (v) => each(v, (p) => fill(p)),
  cars: (v) => each(v, (c) => fill(c, 'driver', 'owner')),
  owner: (v) => each(v, (o) => fill(o, 'online', 'stored')),
  models: (v) => list(v),
  world: (v) => { const w = fill(v, 'changed'); return { ...w, near: list(w.near) }; },
  resources: (v) => each(v, (r) => { const x = fill(r, 'locked'); return { ...x, neededBy: list(x.neededBy) }; }),
  staff: (v) => each(v, (s) => fill(s, 'rank', 'since', 'actions', 'reports', 'lastSeen', 'logName')),
  logs: (v) => { const l = table(v); return { more: l.more === true, people: list(l.people), rows: each(l.rows, entry) }; },
  spot,
  me: (v) => { const m = fill(v, 'hours'); return { ...m, access: each(m.access, (a) => ({ ...table(a), labels: list(table(a).labels) })) }; },
} satisfies Record<keyof Topics, (v: unknown) => unknown> as unknown as Shapes;

export function shapeScreen(change: unknown): Partial<OnScreen> {
  const out: Raw = { ...table(change) };
  if ('tools' in out) out.tools = list(out.tools);
  if ('watching' in out) out.watching = isTable(out.watching) ? fill(out.watching, 'vehicle') : null;
  if ('spot' in out) out.spot = isTable(out.spot) ? spot(out.spot) : null;
  if ('warned' in out) out.warned = isTable(out.warned) ? out.warned : null;
  return out as Partial<OnScreen>;
}
