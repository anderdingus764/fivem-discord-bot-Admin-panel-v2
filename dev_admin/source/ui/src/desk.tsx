import {
  Clock, Ellipsis, Gavel, History, LogIn, LogOut, MessageSquareWarning, PackagePlus, PictureInPicture2, Pin, PinOff, ShieldCheck, Snowflake, StickyNote,
  TriangleAlert, UserX, Users, UserSearch, Wrench, X, type LucideIcon,
} from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { ApiError } from './api';
import { LENGTHS, REASONS, usePlayerActions, type PlayerAction, type Target } from './components/actions';
import { Blank, Bones, Button, Dialog, Failed, Field, IconButton, Menu, Plate, SearchBox, Segmented, Select, Status, useDebounced, useWindow } from './components/ui';
import { closeness, ago, count, day, garage, kilos, outranks, plural, rankName, span, time, until } from './format';
import { ClearDialog, GiveDialog, Picture, TakeDialog } from './components/items';
import { setPrefs, usePrefs } from './prefs';
import { useAlive, useApp, useLayer, useLive } from './state';
import type { LiveAction, Permission, PlayerRow, Profile, Slot } from './types';

export type Ask = 'message' | 'warn' | 'kick' | 'ban' | 'note' | 'give' | 'clear';
export interface Act extends PlayerAction { hotkey: string; tone: 'plain' | 'warn' | 'bad' }
interface Desk {
  players: PlayerRow[] | null;
  error: ApiError | null;
  retry(): void;
  openId: number | null;
  show(id: number | null, ask?: Ask, peek?: boolean): void;
  target: (Target & { warnings: number; ping: number; joinedAt: number; group: string }) | null;
  profile: Profile | null;
  failed: ApiError | null;
  recent: PlayerRow[];
  picked: ReadonlySet<number>;
  pick(ids: number[], on?: boolean): void;
  ask: Ask | null;
  setAsk(ask: Ask | null): void;
  acts: Act[];
  menu: { x: number; y: number; player: PlayerRow } | null;
  setMenu(menu: { x: number; y: number; player: PlayerRow } | null): void;
}
const Context = createContext<Desk | null>(null);
export const useDesk = () => useContext(Context)!;

export const GROUPS = [
  { title: 'Move', keys: ['teleport', 'bring', 'return', 'spectate'] },
  { title: 'Help', keys: ['message', 'heal', 'revive'] },
  { title: 'Moderate', keys: ['freeze', 'warn', 'kick', 'ban'] },
  { title: 'Manage', keys: ['note', 'give', 'pop'] },
] as const;
export const HOTKEYS: Record<string, string> = { teleport: '1', bring: '2', return: '3', spectate: '4', message: '5', heal: '6', revive: '7', freeze: '8', warn: '9', kick: '0', ban: 'B', note: 'N', give: 'G', pop: 'P' };
const toneOf = (key: string): Act['tone'] => (key === 'warn' ? 'warn' : key === 'kick' || key === 'ban' ? 'bad' : 'plain');

export function useActs(t: Target | null, open: (kind: Ask) => void): Act[] {
  const { can, session } = useApp();
  const list = usePlayerActions(t, open);
  if (!t) return [];
  const off = session.duty.on ? null : 'You are off duty. Clock on first.';
  const more: PlayerAction[] = [
    ...(can('players.notes') ? [{ key: 'note', label: 'Note', icon: StickyNote, blocked: off, busy: false, run: () => open('note') }] : []),
    ...(can('inventory.modify') ? [{ key: 'give', label: 'Give item', icon: PackagePlus, blocked: off ?? (t.leftAt ? `${t.name} is not on the server.` : null), busy: false, run: () => open('give') }] : []),
  ];
  return [...list, ...more].map((a) => ({ ...a, hotkey: HOTKEYS[a.key] ?? '', tone: toneOf(a.key) }));
}

const firstOf = (list: PlayerRow[], me: string) => list.find((p) => p.report !== null) ?? list.find((p) => urgent(p) && !p.rank) ?? list.find((p) => p.name !== me) ?? list[0];

let kept: number | null = null;

export function DeskProvider({ mode, cursor, pop, children }: { mode: 'panel' | 'pop'; cursor: boolean; pop: () => void; children: ReactNode }) {
  const { session, can, place, go } = useApp();
  const prefs = usePrefs();
  const list = useLive('players', null, undefined, can('players.view'));
  const [chosen, setChosen] = useState<number | null>(kept);
  const looked = useRef(false);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [ask, setAsk] = useState<Ask | null>(null);
  const [menu, setMenu] = useState<Desk['menu']>(null);
  const settled = useRef<number | null>(null);
  const players = list.value;
  const here = place.page === 'players';

  useEffect(() => {
    if (!players?.length) return;
    const stale = !looked.current && chosen !== null && !players.some((p) => p.id === chosen);
    looked.current = true;
    if (chosen !== null && !stale) return;
    const id = firstOf(players, session.name)!.id;
    settled.current = id;
    setChosen(id);
  }, [chosen, players, session.name]);
  useEffect(() => { kept = chosen; }, [chosen]);
  const openId = players?.length === 0 && chosen !== null && chosen > 0 ? null : chosen;
  const live = useLive('player', openId ?? 0, undefined, openId !== null && can('players.view') && (here || mode === 'pop'));

  const show = (id: number | null, next?: Ask, peek?: boolean) => {
    if (id !== openId || next || !peek) setAsk(next ?? null);
    setChosen(id);
    if (peek) return;
    const old = settled.current;
    if (id !== old && old !== null && old > 0) setPrefs({ recent: [old, ...prefs.recent.filter((r) => r !== old && r !== id)].slice(0, 5) });
    settled.current = id;
    if (!here && id !== null) go({ page: 'players' });
  };
  const row = players?.find((p) => p.id === openId) ?? null;
  const profile = live.value;
  const target = profile ?? row;
  const base = useActs(target, setAsk);
  const acts: Act[] = target ? [...base, { key: 'pop', label: 'Pop out', icon: PictureInPicture2, hotkey: 'P', tone: 'plain', busy: false, blocked: null, run: () => { setAsk(null); pop(); } }] : [];

  const allowed = !ask || ask === 'clear' ? can('inventory.clear') || !ask : acts.some((a) => a.key === ask);
  useEffect(() => { if (!allowed || !session.connected) setAsk(null); }, [allowed, session.connected]);
  useLayer(picked.size > 0 && here, () => setPicked(new Set()));
  useEffect(() => { if (players && [...picked].some((id) => !players.some((p) => p.id === id))) setPicked((old) => new Set([...old].filter((id) => players.some((p) => p.id === id)))); }, [players, picked]);

  const keys = useRef<(e: globalThis.KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (!cursor || (!here && mode !== 'pop')) return;
    const at = e.target as HTMLElement;
    if (at.matches?.('input, textarea, select') || e.ctrlKey || e.altKey || e.metaKey || at.closest?.('.sheet, .dialog, .menu, .palette, .preview-bar') || document.querySelector('.dialog, .menu, .palette')) return;
    const act = acts.find((a) => a.hotkey === e.key.toUpperCase());
    if (act && !(mode === 'pop' && act.key === 'pop')) { e.preventDefault(); if (!act.blocked && !act.busy) act.run(); }
  };
  useEffect(() => { const f = (e: globalThis.KeyboardEvent) => keys.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);

  const pick = (ids: number[], on?: boolean) => setPicked((old) => { const next = new Set(old); for (const id of ids) if (on ?? !next.has(id)) next.add(id); else next.delete(id); return next; });
  const recent = prefs.recent.filter((id) => id !== openId).map((id) => players?.find((p) => p.id === id)).filter((p): p is PlayerRow => Boolean(p));
  const desk: Desk = { players, error: list.error, retry: list.retry, openId, show, target, profile, failed: live.error, recent, picked, pick, ask, setAsk, acts, menu, setMenu };
  return <Context.Provider value={desk}>{children}</Context.Provider>;
}

export function Floating() {
  const { menu, setMenu, ask, setAsk, profile } = useDesk();
  return (
    <>
      {menu && <RowMenu key={menu.player.id} at={menu} player={menu.player} onClose={() => setMenu(null)} />}
      {ask === 'give' && profile && <GiveDialog p={profile} onClose={() => setAsk(null)} />}
      {ask === 'clear' && profile && <ClearDialog p={profile} onClose={() => setAsk(null)} />}
    </>
  );
}

function RowMenu({ at, player, onClose }: { at: { x: number; y: number }; player: PlayerRow; onClose: () => void }) {
  const { show, picked, pick } = useDesk();
  const acts = useActs(player, (kind) => show(player.id, kind));
  const items = GROUPS.flatMap((g) => acts.filter((a) => (g.keys as readonly string[]).includes(a.key)).map((a, i) => ({ label: a.label, icon: a.icon, danger: a.tone === 'bad', blocked: a.blocked, separate: i === 0, keys: a.hotkey, run: a.run })));
  return <Menu at={at} label={<><Plate id={player.id} /> {player.name}</>} onClose={onClose} items={[{ label: 'Open profile', icon: UserSearch, run: () => show(player.id) }, { label: picked.has(player.id) ? 'Remove from selection' : 'Select', icon: Users, run: () => pick([player.id]) }, ...items]} />;
}

export function Actions({ look }: { look: 'row' | 'hotbar' }) {
  const { acts, ask, target } = useDesk();
  const { pinned } = usePrefs();
  const [at, setAt] = useState<{ x: number; y: number; act: Act } | null>(null);
  if (!target) return null;
  return (
    <div className={`acts ${look}`} role="toolbar" aria-label={`Actions for ${target.name}`}>
      {GROUPS.map((g) => {
        const own = g.keys.map((k) => acts.find((a) => a.key === k)).filter((a): a is Act => Boolean(a));
        return own.length > 0 && (
          <div key={g.title} className="acts-group" role="group" aria-label={g.title}>
            <h3>{g.title}</h3>
            <div>{own.map((a) => (
              <button key={a.key} type="button" className={`act ${a.tone}`} aria-disabled={a.blocked || a.busy ? true : undefined} aria-busy={a.busy || undefined} aria-pressed={a.pressed || ask === a.key || undefined} data-tip={a.blocked ?? undefined} onContextMenu={(e) => { e.preventDefault(); if (a.key !== 'pop') setAt({ x: e.clientX, y: e.clientY, act: a }); }} onClick={() => { if (!a.blocked && !a.busy) a.run(); }}>
                <a.icon aria-hidden /><span>{a.key === 'spectate' && a.pressed ? 'Stop' : a.label}</span>{a.hotkey && <kbd aria-hidden>{a.hotkey}</kbd>}
              </button>))}</div>
          </div>
        );
      })}
      {at && <Menu at={at} label={at.act.label} onClose={() => setAt(null)} items={[pinned.includes(at.act.key)
        ? { label: 'Remove from the list', icon: PinOff, run: () => setPrefs({ pinned: pinned.filter((k) => k !== at.act.key) }) }
        : { label: 'Pin to the list', icon: Pin, blocked: pinned.length >= 4 ? 'Four actions fit. Remove one first.' : null, run: () => setPrefs({ pinned: [...pinned, at.act.key] }) }]} />}
    </div>
  );
}

export function Sheet() {
  const { ask, setAsk, target, profile } = useDesk();
  if (!target || !ask || ask === 'give' || ask === 'clear') return null;
  return <SheetForm key={`${target.id}-${ask}`} kind={ask} t={target} p={profile} onClose={() => setAsk(null)} />;
}
const TITLE = { message: 'Message', note: 'Note about', warn: 'Warn', kick: 'Kick', ban: 'Ban' } as const;

function SheetForm({ kind, t, p, onClose }: { kind: 'message' | 'note' | 'warn' | 'kick' | 'ban'; t: Target; p: Profile | null; onClose: () => void }) {
  const { run, busy, can, now } = useApp();
  const { acts } = useDesk();
  const [text, setText] = useState('');
  const [length, setLength] = useState(can('players.ban.temporary') ? '259200' : 'forever');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const before = useRef(document.activeElement as HTMLElement | null);
  const alive = useAlive();
  useLayer(true, onClose);
  useEffect(() => { box.current?.focus(); const old = before.current; return () => { if (old?.isConnected) old.focus(); }; }, []);

  const punish = kind === 'warn' || kind === 'kick' || kind === 'ban' ? kind : null;
  const forever = kind === 'ban' && length === 'forever';
  const word = `BAN ${Math.abs(t.id)}`;
  const blocked = acts.find((a) => a.key === kind)?.blocked ?? null;
  const short = text.trim().length < (kind === 'message' ? 2 : 3);
  const working = busy(`player.${kind}`, t.id);
  const wait = blocked ?? (short ? (punish ? 'Choose a reason first.' : 'Write something first.') : forever && typed.trim().toUpperCase() !== word ? `Type ${word} to confirm.` : null);
  const send = async () => {
    if (wait) return setError(wait);
    const body = text.trim();
    const answer = kind === 'message' ? await run('player.message', { id: t.id, text: body }, `Sending to ${t.name}`)
      : kind === 'note' ? await run('player.note', { id: t.id, text: body }, 'Saving the note')
        : kind === 'ban' ? await run('player.ban', { id: t.id, reason: body, seconds: forever ? null : Number(length) }, `Banning ${t.name}`)
          : await run(kind === 'warn' ? 'player.warn' : 'player.kick', { id: t.id, reason: body }, `${kind === 'warn' ? 'Warning' : 'Kicking'} ${t.name}`);
    if (!alive.current) return;
    if (answer === true) onClose(); else setError(answer);
  };
  const lengths = [...(can('players.ban.temporary') ? LENGTHS : []), ...(can('players.ban.permanent') ? [{ value: 'forever', label: 'Permanent' }] : [])];
  const reason = punish ? REASONS[punish].find((r) => text.startsWith(r)) : undefined;
  const same = reason && p ? p.punishments.filter((x) => x.reason.startsWith(reason.split(',')[0]!)) : [];
  const result = kind === 'warn' ? 'They see a full-screen warning and must confirm it.' : kind === 'kick' ? 'They are disconnected now and can rejoin right away.' : forever ? 'They are disconnected and can never rejoin, unless a Senior Admin lifts the ban.' : kind === 'ban' ? `They are disconnected and cannot rejoin until ${until(now + Number(length) * 1000)}.` : '';
  return (
    <section className={`sheet ${kind}`} aria-label={`${TITLE[kind]} ${t.name}`} onKeyDown={(e) => { if (e.key === 'Enter' && e.ctrlKey) void send(); }}>
      <header><h3>{TITLE[kind]} <Plate id={t.leftAt ? null : t.id} /> <span>{t.name}</span></h3><IconButton icon={X} label="Close" keys="Esc" onClick={onClose} /></header>
      {punish && <div className="chips">{REASONS[punish].map((r) => <button key={r} type="button" className="chip" aria-pressed={reason === r} onClick={() => { setText(r); setError(null); }}>{r}</button>)}</div>}
      <Field label={punish ? 'Reason, they see this text' : kind === 'note' ? 'Only staff can read this' : 'They see this with your name'} error={error}>
        {(id, by) => <textarea ref={box} id={id} aria-describedby={by} rows={2} maxLength={kind === 'note' ? 500 : 250} value={text} onChange={(e) => { setText(e.target.value); setError(null); }} />}
      </Field>
      {kind === 'ban' && <Segmented label="Length" value={length} options={lengths} onChange={setLength} />}
      {punish && <p className={`outcome ${forever ? 'bad' : ''}`}>{result}{can('players.warn') && reason && p && <strong>{same.length ? `Same reason before: ${plural(same.length, 'time')}, last ${ago(same[0]!.at, now)} by ${same[0]!.by}.` : 'First time for this reason.'}</strong>}</p>}
      <footer>
        {forever && <label className="confirm">Type {word}<input type="text" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => { setTyped(e.target.value); setError(null); }} /></label>}
        <span className="hint-keys"><kbd>Ctrl</kbd> <kbd>Enter</kbd></span>
        <Button kind="quiet" onClick={onClose}>Cancel</Button>
        <Button kind={kind === 'kick' || kind === 'ban' ? 'danger' : 'main'} className={kind === 'warn' ? 'amber' : ''} busy={working} blocked={wait} onClick={() => void send()}>{kind === 'message' ? 'Send message' : kind === 'note' ? 'Save note' : kind === 'ban' ? (forever ? 'Ban permanently' : `Ban for ${LENGTHS.find((l) => l.value === length)?.label}`) : TITLE[kind]}</Button>
      </footer>
    </section>
  );
}

interface Moment { id: string; at: number; kind: 'note' | 'report' | 'punishment' | 'staff' | 'session'; icon: LucideIcon; tone: 'plain' | 'warn' | 'bad' | 'accent'; title: string; text?: string | undefined; tag?: ReactNode }
export function useMoments(p: Profile | null): Moment[] {
  const { can } = useApp();
  return useMemo(() => {
    if (!p) return [];
    const out: Moment[] = [];
    if (can('players.notes')) for (const n of p.notes) out.push({ id: `n${n.id}`, at: n.at, kind: 'note', icon: StickyNote, tone: 'accent', title: `Note by ${n.by}`, text: n.text });
    if (can('players.warn')) for (const x of p.punishments) {
      const days = x.until ? Math.round((x.until - x.at) / 86_400_000) : 0;
      out.push({ id: `p${x.id}`, at: x.at, kind: 'punishment', icon: x.kind === 'warn' ? TriangleAlert : x.kind === 'kick' ? UserX : Gavel, tone: x.kind === 'warn' ? 'warn' : 'bad', title: `${{ warn: 'Warned', kick: 'Kicked', ban: 'Banned' }[x.kind]} by ${x.by}${x.kind === 'ban' ? (days ? ` for ${plural(days, 'day')}` : x.until ? '' : ' permanently') : ''}`, text: x.reason, tag: x.kind === 'ban' ? (x.state === 'active' ? <Status tone="bad">Active</Status> : <Status tone="plain">{x.state === 'revoked' ? 'Lifted' : 'Ended'}</Status>) : undefined });
    }
    if (can('reports.view')) for (const r of p.reports) out.push({ id: `r${r.id}`, at: r.createdAt, kind: 'report', icon: MessageSquareWarning, tone: r.status === 'resolved' ? 'plain' : 'warn', title: `${r.reporter.name === p.name ? 'Sent' : 'Named in'} report ${r.id}: ${r.category}`, text: r.description, tag: <Status tone={r.status === 'open' ? 'warn' : r.status === 'claimed' ? 'accent' : 'ok'}>{r.status === 'open' ? 'Not claimed' : r.status === 'claimed' ? `With ${r.claimedBy}` : 'Resolved'}</Status> });
    if (can('logs.view')) for (const a of p.activity) {
      if (a.kind === 'report' || p.punishments.some((x) => x.at === a.at)) continue;
      out.push({ id: `a${a.id}`, at: a.at, kind: a.kind, icon: a.kind === 'staff' ? Wrench : a.text.startsWith('Left') ? LogOut : LogIn, tone: 'plain', title: a.text, text: a.detail });
    }
    return out.sort((a, b) => b.at - a.at);
  }, [p, can]);
}
const dayName = (at: number, now: number) => { const d = new Date(at).toDateString(); return d === new Date(now).toDateString() ? 'Today' : d === new Date(now - 86_400_000).toDateString() ? 'Yesterday' : new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }); };

export function Story({ compact }: { compact?: boolean }) {
  const { profile: p } = useDesk();
  const { now } = useApp();
  const all = useMoments(p);
  const kind = usePrefs().story as 'all' | Moment['kind'];
  const setKind = (story: string) => setPrefs({ story });
  const n = (k: Moment['kind']) => all.filter((m) => m.kind === k).length;
  const kinds = ([{ value: 'all', label: 'Everything', count: all.length }, { value: 'punishment', label: 'Punishments', count: n('punishment') }, { value: 'report', label: 'Reports', count: n('report') }, { value: 'note', label: 'Notes', count: n('note') }, { value: 'staff', label: 'Staff', count: n('staff') }, { value: 'session', label: 'Joins', count: n('session') }] as { value: typeof kind; label: string; count: number }[]).filter((k) => k.value === 'all' || k.count);
  const shown = kinds.some((k) => k.value === kind) ? kind : 'all';
  const list = all.filter((m) => shown === 'all' || m.kind === shown);
  if (!p) return <section className="story" aria-label="Timeline"><StoryBones /></section>;
  return (
    <section className="story" aria-label="Timeline">
      <header className="part-head"><h2>Timeline</h2>{all.length > 0 && (compact ? <Select label="Show" value={shown} onChange={setKind} options={kinds.map((k) => ({ value: k.value, label: `${k.label} (${k.count})` }))} /> : <Segmented label="Show" value={shown} onChange={setKind} options={kinds} />)}</header>
      <div className="story-list" tabIndex={0}>
        {!list.length ? <Blank icon={History} title="Nothing has happened yet">Notes, reports and punishments of {p.name} appear here in order.</Blank> : (
          <ol>{list.map((m, i) => {
            const first = i === 0 || dayName(list[i - 1]!.at, now) !== dayName(m.at, now);
            return (
              <li key={m.id} className={`${m.kind} ${m.tone}`}>
                {first && <h3>{dayName(m.at, now)}</h3>}
                <div className="moment"><time className="num">{time(m.at)}</time><i aria-hidden><m.icon /></i><div><p className="what"><strong>{m.title}</strong>{m.tag}</p>{m.text && <p className="say">{m.text}</p>}</div></div>
              </li>
            );
          })}</ol>
        )}
      </div>
    </section>
  );
}
export const StoryBones = () => <div className="story-bones" role="status" aria-label="Loading">{[34, 52, 40, 61, 37, 48].map((w, i) => <div key={i}><i style={{ width: '2.25rem' }} /><i className="dot" /><span><i style={{ width: `${w}%` }} /><i style={{ width: `${w * 1.4}%` }} /></span></div>)}</div>;

const Meter = ({ value, tone }: { value: number; tone?: string }) => <span className={`meter ${tone ?? ''}`} aria-hidden><i style={{ width: `${Math.min(100, value)}%` }} /></span>;

export function Bag() {
  const { profile: p, setAsk, target } = useDesk();
  const { can, session } = useApp();
  const [taking, setTaking] = useState<Slot | null>(null);
  if (!can('inventory.view') || (target && target.id < 0)) return null;
  if (!p) return <section className="bag"><header className="part-head"><h2>Inventory</h2></header><div className="slots">{Array.from({ length: 12 }, (_, i) => <i key={i} className="slot bone-slot" />)}</div></section>;
  const { items, weight, maxWeight, slots } = p.inventory;
  const off = p.leftAt ? `${p.name} is not on the server.` : session.duty.on ? null : 'You are off duty. Clock on first.';
  const full = maxWeight ? (weight / maxWeight) * 100 : 0;
  return (
    <section className="bag" aria-label="Inventory">
      <header className="part-head"><h2>Inventory</h2><span className="load" data-tip={`${items.length} of ${slots} slots used`}><span className="num">{kilos(weight).replace(' kg', '')}<span className="dim"> of {kilos(maxWeight)}</span></span><Meter value={full} tone={full > 95 ? 'bad' : full > 80 ? 'warn' : ''} /></span>
        {can('inventory.clear') && <Button small kind="quiet" blocked={off ?? (items.length ? null : 'It is already empty.')} onClick={() => setAsk('clear')}>Clear all</Button>}</header>
      <ul className="slots">
        {items.map((i) => { const face = <><Picture src={i.image} label={i.label} /><b className="num">{count(i.count)}</b><strong>{i.label}</strong><small className="num">{i.weight ? kilos(i.weight * i.count) : 'No weight'}</small></>; const tip = [i.info, off ?? (can('inventory.modify') ? 'Click to take' : '')].filter(Boolean).join('. '); return <li key={i.slot} className="slot">{can('inventory.modify') ? <button type="button" aria-disabled={off ? true : undefined} data-tip={`${i.label}. ${tip}`} onClick={() => !off && setTaking(i)}>{face}</button> : <div data-tip={i.info ? `${i.label}. ${i.info}` : i.label}>{face}</div>}</li>; })}
      </ul>
      {!items.length && <p className="none">{p.character} carries nothing.</p>}
      {taking && <TakeDialog p={p} slot={taking} onClose={() => setTaking(null)} />}
    </section>
  );
}

export function Garage() {
  const { profile: p } = useDesk();
  const { can } = useApp();
  if (!can('vehicles.use') || !p) return null;
  return (
    <section className="garage" aria-label="Vehicles">
      <header className="part-head"><h2>Vehicles</h2><span className="n">{p.vehicles.length}</span></header>
      {!p.vehicles.length ? <p className="none">{p.character} owns no vehicle.</p> : <ul>{p.vehicles.map((v) => <li key={v.plate}><span className="plate wide">{v.plate}</span><strong>{v.model}</strong><span className="cut">{v.out ? v.place : v.place ? `Stored in ${garage(v.place)}` : 'Not spawned right now'}</span>{v.out && <Status tone="accent">Out</Status>}</li>)}</ul>}
    </section>
  );
}

export function Accounts() {
  const { profile: p } = useDesk();
  const { can } = useApp();
  if (!can('players.identifiers') || !p) return null;
  return (
    <section className="accounts" aria-label="Accounts">
      <header className="part-head"><h2>Accounts</h2><span className="dim" data-tip="The server sends only the last characters.">Shortened</span></header>
      <dl>{p.identifiers.map((x) => <div key={x.kind}><dt>{x.kind}</dt><dd className="num">{x.masked}</dd></div>)}</dl>
    </section>
  );
}

export function Vitals() {
  const { profile: p } = useDesk();
  return (
    <div className="vitals">
      <div><span>Health</span>{p ? <><Meter value={p.dead ? 0 : p.health} tone={p.dead || p.health < 35 ? 'bad' : ''} /><b className="num">{p.dead ? 'Down' : p.health}</b></> : <i className="bone" />}</div>
      <div><span>Armour</span>{p ? <><Meter value={p.armour} /><b className="num">{p.armour}</b></> : <i className="bone" />}</div>
    </div>
  );
}
export const pingTone = (ping: number) => (ping >= 180 ? 'bad' : ping >= 110 ? 'warn' : '');
export function useFacts() {
  const { target: t, profile: p } = useDesk();
  const { now } = useApp();
  if (!t) return null;
  const wait = <i className="bone" />;
  return {
    where: t.leftAt ? 'Not on the server' : p?.place ?? wait, driving: t.leftAt ? '–' : p ? p.driving ?? 'On foot' : wait, ping: t.leftAt ? '–' : `${t.ping} ms`, pingTone: t.leftAt ? '' : pingTone(t.ping),
    session: t.id < 0 ? '–' : span((t.leftAt ?? now) - t.joinedAt), played: p ? `${count(Math.round(p.playtime / 3_600_000))} h` : wait, firstSeen: p ? day(p.firstSeen) : wait, stateId: p?.stateId ?? wait,
    job: p ? p.groups.map((g) => `${g.name}, ${g.grade}`).join(' and ') || 'No group' : t.group || 'No group', warnings: t.warnings, warnTone: t.warnings >= 2 ? 'warn' : '',
  };
}
export const LeftStrip = () => { const { target: t } = useDesk(); const { now } = useApp(); return t?.leftAt ? <div className="gone" role="status"><LogOut aria-hidden /><p>{t.name} left the server {ago(t.leftAt, now)}. Live actions are off. You can still read, note, warn or ban.</p></div> : null; };

type Filter = 'all' | 'reported' | 'warned' | 'staff';
type Sort = 'id' | 'name' | 'ping' | 'joinedAt';
export const urgent = (p: PlayerRow) => p.report !== null || p.warnings >= 2 || p.ping >= 180;
export const why = (p: PlayerRow) => (p.report !== null ? `Report ${p.report}` : p.warnings >= 2 ? plural(p.warnings, 'warning') : p.ping >= 180 ? `${p.ping} ms` : '');

export function useRoster() {
  const { players } = useDesk();
  const [text, setText] = useState('');
  const query = useDebounced(text, 80).trim().toLowerCase();
  const prefs = usePrefs();
  const filter = prefs.filter as Filter, sort = prefs.sort as Sort;
  const setFilter = (v: Filter) => setPrefs({ filter: v }), setSort = (v: Sort) => setPrefs({ sort: v });
  const all = players ?? [];
  const rows = useMemo(() => all
    .filter((p) => (filter === 'all' || (filter === 'staff' ? p.rank : filter === 'warned' ? p.warnings > 0 : p.report !== null)) && (!query || String(p.id).startsWith(query) || closeness(p, query) > 0))
    .sort((a, b) => (query ? closeness(b, query) - closeness(a, query) : 0) || (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'ping' ? b.ping - a.ping : sort === 'joinedAt' ? a.joinedAt - b.joinedAt : 0) || a.id - b.id), [all, query, filter, sort]);
  const filters = [{ value: 'all' as Filter, label: 'All', n: all.length }, { value: 'reported' as Filter, label: 'Reported', n: all.filter((p) => p.report !== null).length }, { value: 'warned' as Filter, label: 'Warned', n: all.filter((p) => p.warnings > 0).length }, { value: 'staff' as Filter, label: 'Staff', n: all.filter((p) => p.rank).length }]
    .map((f) => ({ value: f.value, label: f.label, ...(players ? { count: f.n } : {}) }));
  const plain = filter === 'all' && !query && sort === 'id';
  return { text, setText, query, filter, setFilter, sort, setSort, rows, filters, plain, reset: () => { setText(''); setFilter('all'); } };
}
const SORTS: { value: Sort; label: string }[] = [{ value: 'id', label: 'By ID' }, { value: 'name', label: 'By name' }, { value: 'ping', label: 'Highest ping' }, { value: 'joinedAt', label: 'Longest here' }];

type Line = { head: string; n: number } | PlayerRow;
export function Roster() {
  const { players, error, retry, openId, show, recent, picked, pick, setMenu, setAsk } = useDesk();
  const { now } = useApp();
  const { roomy } = usePrefs();
  const r = useRoster();
  const lines = useMemo<Line[]>(() => {
    const first = r.plain ? r.rows.filter(urgent) : [];
    if (!first.length) return r.rows;
    const rest = r.rows.filter((p) => !urgent(p));
    return [{ head: 'Needs attention', n: first.length }, ...first, ...(rest.length ? [{ head: 'Everyone else', n: rest.length }, ...rest] : [])];
  }, [r.rows, r.plain]);
  const view = useWindow(lines.length, roomy ? 2.625 : 2.25);
  useLayoutEffect(() => { view.toTop(); }, [r.query, r.filter, r.sort]);
  const [hot, setHot] = useState<number | null>(null);
  const anchor = useRef<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const people = lines.map((l, i) => ('head' in l ? -1 : i)).filter((i) => i >= 0);

  const step = (from: number, by: number) => {
    const at = people.indexOf(from);
    const i = people[Math.max(0, Math.min(people.length - 1, at + by))];
    const p = i === undefined ? undefined : lines[i];
    if (i === undefined || !p || 'head' in p) return;
    flushSync(() => { view.reveal(i); show(p.id, undefined, true); });
    box.current?.querySelector<HTMLElement>(`[data-row="${i}"]`)?.focus({ preventScroll: true });
  };
  const click = (e: MouseEvent, p: PlayerRow) => {
    if (e.shiftKey && anchor.current !== null) {
      const ids = lines.filter((l): l is PlayerRow => !('head' in l)).map((x) => x.id);
      const [a, b] = [ids.indexOf(anchor.current), ids.indexOf(p.id)].sort((x, y) => x - y);
      pick(ids.slice(a, b! + 1), true);
    } else if (e.ctrlKey) pick([p.id]);
    else show(p.id);
    anchor.current = p.id;
  };
  const keys = (e: KeyboardEvent, i: number, p: PlayerRow) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(i, e.key === 'ArrowDown' ? 1 : -1); }
    if (e.key === ' ') { e.preventDefault(); pick([p.id]); }
    if (e.key === 'Enter') show(p.id);
  };
  const active = lines.findIndex((l) => !('head' in l) && l.id === openId);
  const stop = active >= view.from && active < view.to ? active : people.find((i) => i >= view.from) ?? -1;

  return (
    <div className={`roster ${picked.size ? 'picking' : ''}`}>
      <div className="roster-top" onKeyDown={(e) => { if (!(e.target as HTMLElement).matches('input')) return; if (e.key === 'ArrowDown') { e.preventDefault(); step(people[0] ?? 0, 0); } const top = r.rows[0]; if (e.key === 'Enter' && top) show(top.id); }}>
        <SearchBox value={r.text} onChange={r.setText} label="Search players" placeholder="Name, server ID or character" />{!r.text && <kbd className="slash" aria-hidden>/</kbd>}
        <Segmented label="Show" value={r.filter} onChange={r.setFilter} options={r.filters} />
        <Select label="Sort" value={r.sort} onChange={r.setSort} options={SORTS} />
        {recent.length > 0 && <div className="recent" aria-label="Recent players"><span>Recent</span>{recent.map((p) => <button key={p.id} type="button" data-tip={`Back to ${p.name}`} onClick={() => show(p.id)}><Plate id={p.id} /><span>{p.name}</span></button>)}</div>}
      </div>
      <div className="roster-list" ref={view.ref} role="table" aria-label="Players">
        <div ref={box}>
          {error ? <Failed error={error} retry={retry} /> : !players ? <div className="roster-bones" role="status" aria-label="Loading">{Array.from({ length: 14 }, (_, i) => <div key={i}><i className="p" /><i style={{ width: `${[38, 52, 30, 44, 58, 35, 47][i % 7]}%` }} /><i className="q" /></div>)}</div>
            : !players.length ? <Blank icon={Users} title="Nobody is on the server">Players appear here as soon as they join.</Blank>
              : !r.rows.length ? <Blank icon={UserSearch} title="No player fits" action={<Button onClick={r.reset}>Show everyone</Button>}>{r.query ? `Nobody is called “${r.text.trim()}” right now.` : 'Nobody fits this filter right now.'}</Blank>
                : <div style={{ height: lines.length * view.size, position: 'relative' }}>{lines.slice(view.from, view.to).map((l, k) => {
                  const i = view.from + k;
                  const style = { transform: `translateY(${i * view.size}px)`, height: view.size };
                  if ('head' in l) return <h3 key={l.head} className="roster-head" style={style}>{l.head}<span className="n">{l.n}</span></h3>;
                  const on = picked.has(l.id);
                  return (
                    <div key={l.id} role="row" data-row={i} tabIndex={i === stop ? 0 : -1} aria-selected={l.id === openId} className={`roster-row ${l.id === openId ? 'open' : ''} ${on ? 'picked' : ''}`} style={style}
                      onClick={(e) => click(e, l)} onKeyDown={(e) => keys(e, i, l)} onMouseEnter={() => setHot(l.id)} onMouseLeave={() => setHot(null)} onContextMenu={(e) => { e.preventDefault(); const b = e.currentTarget.getBoundingClientRect(); setMenu({ x: e.clientX || b.left + 40, y: e.clientY || b.bottom, player: l }); }}>
                      <button type="button" role="checkbox" aria-checked={on} aria-label={`Select ${l.name}`} className="tick" tabIndex={-1} onClick={(e) => { e.stopPropagation(); if (e.shiftKey) click(e, l); else { pick([l.id]); anchor.current = l.id; } }} />
                      <Plate id={l.id} />
                      <span className="r-name"><span className="cut">{l.name}</span>{l.rank && <ShieldCheck role="img" aria-label={rankName[l.rank]} data-tip={rankName[l.rank]} />}</span>
                      <span className="r-character cut">{l.character}</span>
                      <span className="r-marks">{l.report !== null && <em className="warn"><MessageSquareWarning aria-hidden />{l.report}</em>}{l.warnings > 0 && <em className={l.warnings >= 2 ? 'warn' : ''}><TriangleAlert aria-hidden />{l.warnings}</em>}{l.frozen && <em className="accent"><Snowflake aria-label="Frozen" /></em>}{l.isNew && <em>New</em>}</span>
                      <span className={`r-ping num ${pingTone(l.ping)}`}>{l.ping}<small> ms</small></span>
                      <span className="r-session num">{span(now - l.joinedAt)}</span>
                      {hot === l.id && <Quick p={l} more={(x, y) => { setAsk(null); setMenu({ x, y, player: l }); }} />}
                    </div>
                  );
                })}</div>}
        </div>
      </div>
      <Bulk />
    </div>
  );
}

function Quick({ p, more }: { p: PlayerRow; more: (x: number, y: number) => void }) {
  const { show } = useDesk();
  const { pinned } = usePrefs();
  const acts = useActs(p, (kind) => show(p.id, kind));
  return (
    <span className="quick" onClick={(e) => e.stopPropagation()}>
      {pinned.map((k) => acts.find((a) => a.key === k)).map((a) => a && <button key={a.key} type="button" tabIndex={-1} aria-label={`${a.label} ${p.name}`} data-tip={a.blocked ?? a.label} aria-disabled={a.blocked || a.busy ? true : undefined} onClick={() => { if (!a.blocked && !a.busy) a.run(); }}><a.icon aria-hidden /></button>)}
      <button type="button" tabIndex={-1} aria-label={`All actions for ${p.name}`} data-tip="All actions" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); more(b.left, b.bottom + 4); }}><Ellipsis aria-hidden /></button>
    </span>
  );
}

const BULK: { key: LiveAction | 'message'; label: string; done: string; permission: Permission; ranked?: boolean }[] = [
  { key: 'message', label: 'Message', done: 'got the message', permission: 'players.message' }, { key: 'bring', label: 'Bring', done: 'are next to you', permission: 'players.bring', ranked: true },
  { key: 'heal', label: 'Heal', done: 'have full health', permission: 'players.heal' }, { key: 'freeze', label: 'Freeze', done: 'are frozen', permission: 'players.freeze', ranked: true },
];
export function Bulk() {
  const { picked, players, pick } = useDesk();
  const { can, session, run } = useApp();
  const [doing, setDoing] = useState<(typeof BULK)[number] | null>(null);
  const [text, setText] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number; failed: string[]; ended: boolean } | null>(null);
  const chosen = (players ?? []).filter((p) => picked.has(p.id));
  useEffect(() => { if (!picked.size) { setDoing(null); setProgress(null); setText(''); } }, [picked.size]);
  if (!chosen.length) return null;
  const skip = (p: PlayerRow) => (p.name === session.name ? 'yourself' : doing?.ranked && !outranks(session.rank, p.rank) ? rankName[p.rank!] : null);
  const fits = chosen.filter((p) => !skip(p));
  const skipped = chosen.filter(skip);
  const off = session.duty.on ? null : 'You are off duty. Clock on first.';
  const go = async () => {
    const todo = [...fits];
    const state = { done: 0, total: todo.length, failed: [] as string[], ended: false };
    setProgress({ ...state });
    await Promise.all([0, 1, 2].map(async () => { for (let p; (p = todo.shift());) {
      const answer = doing!.key === 'message' ? await run('player.message', { id: p.id, text: text.trim() }, '', true) : await run('player.live', { id: p.id, action: doing!.key, ...(doing!.key === 'freeze' ? { on: true } : {}) }, '', true);
      if (answer === true) state.done++; else state.failed.push(`${p.name}: ${answer}`);
      setProgress({ ...state, failed: [...state.failed] });
    } }));
    setProgress({ ...state, ended: true });
  };
  const running = progress && !progress.ended;
  return (
    <section className="bulk" aria-label="Selected players">
      <header><strong>{plural(chosen.length, 'player')} selected</strong><IconButton icon={X} label="Clear the selection" keys="Esc" onClick={() => pick(chosen.map((p) => p.id), false)} /></header>
      {!doing ? <div className="row">{BULK.filter((b) => can(b.permission)).map((b) => <Button key={b.key} small blocked={off} onClick={() => setDoing(b)}>{b.label}</Button>)}</div> : progress?.ended ? (
        <><p role="status">{progress.done} of {plural(progress.total, 'player')} {doing.done}.</p>{progress.failed.map((f) => <p key={f} className="failed">{f}</p>)}<div className="row"><Button small onClick={() => pick(chosen.map((p) => p.id), false)}>Done</Button></div></>
      ) : (
        <><p><strong>{doing.label} {plural(fits.length, 'player')}:</strong> {fits.slice(0, 6).map((p) => p.name).join(', ')}{fits.length > 6 ? ` and ${fits.length - 6} more` : ''}.{skipped.length > 0 && <span className="dim"> Skipped: {skipped.map((p) => `${p.name} (${skip(p)})`).join(', ')}.</span>}</p>
          {doing.key === 'message' && <textarea rows={2} maxLength={300} aria-label="Message to all of them" placeholder="Message to all of them" value={text} onChange={(e) => setText(e.target.value)} />}
          <div className="row"><Button small kind="quiet" blocked={running ? 'Already running.' : null} onClick={() => setDoing(null)}>Back</Button><Button small kind="main" busy={Boolean(running)} blocked={!fits.length ? 'Nobody is left to act on.' : doing.key === 'message' && text.trim().length < 2 ? 'Write a message first.' : null} onClick={() => void go()}>{running ? `${progress.done} of ${progress.total}` : `${doing.label} ${plural(fits.length, 'player')}`}</Button></div></>
      )}
    </section>
  );
}

export function Duty({ more }: { more?: () => void }) {
  const { session, now, run, busy } = useApp();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const { duty } = session;
  if (!session.connected) return <span className="duty-chip">Duty not confirmed</span>;
  const pad = (n: number) => String(n).padStart(2, '0');
  const s = Math.max(0, Math.floor((now - (duty.startedAt ?? now)) / 1000));
  return (
    <>
      <button type="button" className={`duty-chip ${duty.on ? 'on' : ''}`} aria-haspopup="menu" aria-busy={busy('duty.set') || undefined} onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setAt({ x: b.left, y: b.bottom + 4 }); }}><i aria-hidden />{duty.on ? 'On duty' : 'Off duty'}{duty.on && <span className="num">{Math.floor(s / 3600)}:{pad(Math.floor(s / 60) % 60)}:{pad(s % 60)}</span>}</button>
      {at && <Menu at={at} label={null} onClose={() => setAt(null)} items={[{ label: duty.on ? 'Clock off' : 'Clock on', icon: duty.on ? LogOut : LogIn, run: () => void run('duty.set', { on: !duty.on }, duty.on ? 'Clocking off' : 'Clocking on') }, ...(more ? [{ label: 'My hours and access', icon: Clock, run: more }] : [])]} />}
    </>
  );
}

export function Mine({ onClose }: { onClose: () => void }) {
  const { session } = useApp();
  const { value: m, error, retry } = useLive('me', null);
  const spans = [['Last 7 days', 'week'], ['Last 30 days', 'month'], ['Since the start', 'total']] as const;
  return (
    <Dialog wide title="My hours and access" sub={rankName[session.rank]} onClose={onClose} footer={<Button data-autofocus onClick={onClose}>Close</Button>}>
      {error ? <Failed error={error} retry={retry} /> : !m ? <Bones rows={5} height={1.6} /> : <>
        {m.hours ? <dl className="pairs mine">{spans.map(([label, key]) => <div key={key}><dt>{label}</dt><dd className="num"><b>{span(m.hours![key].total)}</b>{m.hours![key].idle >= 60_000 && <small>{span(m.hours![key].idle)} idle</small>}</dd></div>)}</dl> : <p className="none">Your hours could not be read. They need a linked Discord account.</p>}
        <dl className="grants">{m.access.map((a) => <div key={a.group}><dt>{a.group}</dt><dd>{a.labels.join(', ')}</dd></div>)}</dl>
        {!m.access.length && <p className="none">Your role has no permissions yet. Ask an Owner.</p>}
      </>}
    </Dialog>
  );
}
