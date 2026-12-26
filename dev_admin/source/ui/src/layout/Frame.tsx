import {
  Bell, Boxes, Car, Clock, CloudSun, Gavel, LayoutDashboard, LogOut, MessageSquareWarning, Package, Power, ScrollText, Search, Settings, ShieldCheck, Unplug, Users, Wrench, X, type LucideIcon,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Blank, Button, IconButton, Keys, Plate, Toasts, Tooltips } from '../components/ui';
import { Duty, Floating, HOTKEYS, Mine, useActs, useDesk } from '../desk';
import { ago, closeness, outranks, plural, rankName } from '../format';
import { useApp, useLayer, type PageId } from '../state';
import { usePrefs } from '../prefs';
import type { Permission, PlayerRow } from '../types';

interface PageInfo { id: PageId; label: string; icon: LucideIcon; needs: Permission[]; words: string }
export const NAV: { title: string; pages: PageInfo[] }[] = [
  { title: 'Watch', pages: [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, needs: ['dashboard.view'], words: 'home overview attention' },
    { id: 'reports', label: 'Reports', icon: MessageSquareWarning, needs: ['reports.view'], words: 'tickets help queue' },
    { id: 'players', label: 'Players', icon: Users, needs: ['players.view'], words: 'people profile' },
  ] },
  { title: 'Moderate', pages: [
    { id: 'punishments', label: 'Punishments', icon: Gavel, needs: ['players.warn', 'players.unban'], words: 'bans warnings kicks unban lift offline' },
    { id: 'inventory', label: 'Inventory', icon: Package, needs: ['inventory.view'], words: 'items give take' },
    { id: 'vehicles', label: 'Vehicles', icon: Car, needs: ['vehicles.use'], words: 'cars spawn repair flip delete owner plate' },
  ] },
  { title: 'Server', pages: [
    { id: 'world', label: 'World', icon: CloudSun, needs: ['world.use', 'world.announce', 'world.cleanup'], words: 'time weather announcement cleanup' },
    { id: 'staff', label: 'Staff', icon: ShieldCheck, needs: ['staff.view'], words: 'duty hours activity' },
    { id: 'logs', label: 'Logs', icon: ScrollText, needs: ['logs.view'], words: 'history export actions' },
    { id: 'resources', label: 'Resources', icon: Boxes, needs: ['resources.view'], words: 'start stop restart scripts' },
  ] },
  { title: 'You', pages: [
    { id: 'tools', label: 'My tools', icon: Wrench, needs: ['staff.noclip', 'staff.invisible', 'staff.godmode', 'staff.names', 'staff.blips', 'staff.coordinates', 'staff.inspect'], words: 'noclip invisible god mode names blips coordinates inspector' },
    { id: 'settings', label: 'Settings', icon: Settings, needs: ['open'], words: 'accent size keys sounds' },
  ] },
];
export const PAGES = NAV.flatMap((g) => g.pages);
export const pageInfo = (id: PageId) => PAGES.find((p) => p.id === id)!;

export function Frame({ children }: { children: ReactNode }) {
  const { session, place, go, can } = useApp();
  const { size, solid, roomy } = usePrefs();
  const [finding, setFinding] = useState(false);
  const [mine, setMine] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const measure = () => setTight(box.current!.clientWidth / parseFloat(getComputedStyle(document.documentElement).fontSize) < 106);
    const watch = new ResizeObserver(measure);
    watch.observe(box.current!);
    measure();
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).matches?.('input, textarea, select');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (session.connected) setFinding((v) => !v); }
      if (e.key === '/' && !typing && !document.querySelector('.dialog, .palette') && session.connected) { e.preventDefault(); const own = document.querySelector<HTMLInputElement>('.page-search input, .roster .search input'); if (own) own.focus(); else setFinding(true); }
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, [session.connected]);
  return (
    <div ref={box} className={`panel cmd ${size} ${roomy ? 'roomy' : ''} ${tight ? 'tight' : ''}`} style={solid < 1 ? { opacity: solid } : undefined} role="application" aria-label="Staff panel">
      <nav className="rail" aria-label="Pages">
        <span className="logo" aria-hidden><i /><i /><i /></span>
        {session.connected && NAV.map((g) => { const shown = g.pages.filter((p) => p.needs.some(can)); return shown.length > 0 && (
          <div key={g.title}>{shown.map((p) => (
            <button key={p.id} type="button" aria-label={p.label} aria-current={p.id === place.page ? 'page' : undefined} data-tip={p.label} data-side="right" onClick={() => go({ page: p.id })}><p.icon aria-hidden />{p.id === 'reports' && session.openReports > 0 && <b aria-label={`${session.openReports} open`}>{session.openReports}</b>}{p.id === 'tools' && session.tools.on.length > 0 && <b className="live" aria-label="Tools are on" />}</button>))}</div>); })}
      </nav>
      <main>{session.connected ? children : <><div className="corner alone"><Duty /><Close /></div><Blank icon={Unplug} title="Staff tools are off">{session.message}</Blank></>}</main>
      {finding && <Palette onClose={() => setFinding(false)} />}
      {mine && session.connected && <Mine onClose={() => setMine(false)} />}
      <Floating /><Toasts /><Tooltips />
      <Find.Provider open={() => setFinding(true)} /><Own.Provider open={() => setMine(true)} />
    </div>
  );
}

const Find = { open: () => {}, Provider: ({ open }: { open: () => void }) => { Find.open = open; return null; } };
const Own = { open: () => {}, Provider: ({ open }: { open: () => void }) => { Own.open = open; return null; } };
const MyDuty = () => <Duty more={() => Own.open()} />;
const Close = () => { const { close } = useApp(); return <IconButton icon={X} label="Close the panel" keys="Esc" onClick={close} />; };

export function Corner() {
  return <div className="corner"><IconButton icon={Search} label="Find a player, page or action" keys="Ctrl K" onClick={() => Find.open()} /><Bells /><MyDuty /><Close /></div>;
}
export function PageHead({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return <><header className="page-head"><h1>{title}</h1>{note && <p>{note}</p>}<div className="page-tools">{children}</div><Corner /></header><OffDuty /></>;
}
export function OffDuty() {
  const { session, run, busy } = useApp();
  if (session.duty.on || !session.connected) return null;
  return <div className="strip"><Clock aria-hidden /><p>You are off duty, so every action is off. You can still look around.</p><Button small kind="main" icon={Power} busy={busy('duty.set')} onClick={() => void run('duty.set', { on: true }, 'Clocking on')}>Clock on</Button></div>;
}

let read: ReadonlySet<string> = new Set();
function Bells() {
  const { session, go, now, can } = useApp();
  const { show } = useDesk();
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<ReadonlySet<string>>(read);
  const fresh = session.notices.filter((n) => !seen.has(n.id)).length;
  const done = () => { setOpen(false); read = new Set(session.notices.map((n) => n.id)); setSeen(read); };
  useLayer(open, done);
  return (
    <div className="anchor">
      <IconButton icon={Bell} label="Notifications" badge={fresh} aria-expanded={open} onClick={() => (open ? done() : setOpen(true))} />
      {open && <><div className="catcher clear" onMouseDown={done} /><section className="popover" aria-label="Notifications">
        {!session.notices.length ? <Blank icon={Bell} title="Nothing new">New reports and changes to your duty appear here.</Blank> : <ul className="notices">{session.notices.map((n) => {
          const to = n.report && can('reports.view') ? () => go({ page: 'reports', report: n.report! }) : n.player && can('players.view') ? () => show(n.player!) : null;
          const body = <><i className={`pip ${n.tone}`} aria-hidden /><div><strong>{n.title}{!seen.has(n.id) && <em>New</em>}</strong><p>{n.text}</p><time>{ago(n.at, now)}</time></div></>;
          return <li key={n.id}>{to ? <button type="button" onClick={() => { done(); to(); }}>{body}</button> : <div className="static">{body}</div>}</li>;
        })}</ul>}
      </section></>}
    </div>
  );
}

interface Found { key: string; label: ReactNode; detail: string; icon?: LucideIcon; id?: number; blocked?: string | null; keys?: string; run: () => void }
const VERBS: [string, string][] = [['teleport', 'go to'], ['teleport', 'goto'], ['teleport', 'teleport'], ['teleport', 'tp'], ['bring', 'bring'], ['return', 'return'], ['spectate', 'spectate'], ['spectate', 'spec'], ['message', 'message'], ['message', 'msg'], ['heal', 'heal'], ['revive', 'revive'], ['freeze', 'freeze'], ['warn', 'warn'], ['kick', 'kick'], ['ban', 'ban'], ['note', 'note'], ['give', 'give']];
const nearest = (all: PlayerRow[] | null, q: string) => (all ?? []).filter((p) => closeness(p, q) > 0).sort((a, b) => closeness(b, q) - closeness(a, q));
const RANKED = ['bring', 'return', 'freeze', 'warn', 'kick', 'ban'];

function Palette({ onClose }: { onClose: () => void }) {
  const { go, can, run, session, place } = useApp();
  const { players, show, acts, target, recent } = useDesk();
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useLayer(true, onClose);
  const before = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => () => { if (before.current?.isConnected) before.current.focus(); }, []);
  const q = text.trim().toLowerCase();
  const verb = VERBS.find(([, word]) => q.startsWith(`${word} `));
  const rest = verb ? q.slice(verb[1].length + 1).trim() : '';
  const cannot = (p: PlayerRow) => Number(p.name === session.name || (RANKED.includes(verb?.[0] ?? '') && !outranks(session.rank, p.rank)));
  const wanted = verb && rest ? nearest(players, rest).sort((a, b) => cannot(a) - cannot(b)).slice(0, 5) : [];

  const groups = useMemo(() => {
    const fits = (...x: string[]) => !q || x.some((s) => s.toLowerCase().includes(q));
    const do_ = (f: () => void) => () => { onClose(); f(); };
    const people: Found[] = (q ? nearest(players, q) : [...recent, ...(players ?? []).filter((p) => p.report !== null && !recent.includes(p))])
      .slice(0, q ? 6 : 4).map((p) => ({ key: `p${p.id}`, id: p.id, label: p.name, detail: p.character, run: do_(() => show(p.id)) }));
    const own: Found[] = target && !verb ? acts.filter((a) => fits(a.label, `${a.label} ${target.name}`)).slice(0, q ? 5 : 4).map((a) => ({ key: `a${a.key}`, icon: a.icon, label: a.label, detail: target.name, keys: a.hotkey, blocked: a.blocked, run: do_(() => { if (place.page !== 'players') go({ page: 'players' }); a.run(); }) })) : [];
    const places: Found[] = PAGES.filter((p) => p.needs.some(can) && fits(p.label, p.words)).map((p) => ({ key: p.id, icon: p.icon, label: p.label, detail: place.page === p.id ? 'You are here' : 'Page', run: do_(() => go({ page: p.id })) }));
    const duty: Found[] = fits('Clock off', 'Clock on', 'duty') ? [{ key: 'duty', icon: session.duty.on ? LogOut : Power, label: session.duty.on ? 'Clock off' : 'Clock on', detail: 'Duty', run: do_(() => void run('duty.set', { on: !session.duty.on }, session.duty.on ? 'Clocking off' : 'Clocking on')) }] : [];
    if (fits('My hours and access', 'my hours access role permissions')) duty.push({ key: 'mine', icon: Clock, label: 'My hours and access', detail: 'You', run: do_(() => Own.open()) });
    return [{ title: q ? 'Players' : 'Recent and reported players', items: people }, { title: target ? `Actions for ${target.name}` : 'Actions', items: own }, { title: 'Pages', items: q ? places : places.slice(0, 5) }, { title: 'You', items: q ? duty : [] }].filter((g) => g.items.length);
  }, [q, players, session, place, target, acts, recent, verb]);
  const flat = groups.flatMap((g) => g.items);
  const total = flat.length + wanted.length;
  const index = Math.min(at, total - 1);
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [index, text]);
  const start = () => { const row = list.current?.querySelector<HTMLElement>('[aria-selected=true]'); row?.click(); };

  return createPortal(
    <div className="shade top" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Find a player, page or action">
        <div className="palette-input"><Search aria-hidden />
          <input autoFocus type="text" value={text} placeholder="Name, server ID, page, or an action like “warn corvid”" aria-label="Find a player, page or action" role="combobox" aria-expanded aria-controls="found" spellCheck={false} maxLength={60}
            onChange={(e) => { setText(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); if (total) setAt((index + 1) % total); }
              if (e.key === 'ArrowUp') { e.preventDefault(); if (total) setAt((index - 1 + total) % total); }
              if (e.key === 'Enter') { e.preventDefault(); start(); }
              if (e.key === 'Tab') e.preventDefault();
            }} /><Keys>Esc</Keys></div>
        <div className="found" id="found" role="listbox" ref={list}>
          {wanted.length > 0 && <div role="group" aria-label="Actions"><h3>Actions</h3>{wanted.map((p, i) => <Direct key={p.id} p={p} verb={verb![0]} on={i === index} hover={() => setAt(i)} done={onClose} />)}</div>}
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title}><h3 className="cut">{g.title}</h3>
              {g.items.map((f) => { const i = wanted.length + flat.indexOf(f); return (
                <button key={f.key} type="button" tabIndex={-1} role="option" aria-selected={i === index} aria-disabled={f.blocked ? true : undefined} data-tip={f.blocked ?? undefined} onMouseMove={() => i !== index && setAt(i)} onClick={() => { if (!f.blocked) f.run(); }}>
                  {f.id !== undefined ? <Plate id={f.id} /> : f.icon && <f.icon aria-hidden />}<span>{f.label}</span><small>{f.detail}</small>{f.keys && <Keys>{f.keys}</Keys>}
                </button>); })}
            </div>
          ))}
          {!total && <Blank icon={Search} title="Nothing found">Try part of a name, the server ID, or an action like “go to 39”.</Blank>}
        </div>
        <footer><span><Keys>↑</Keys> <Keys>↓</Keys> choose</span><span><Keys>Enter</Keys> open</span><span className="push">{plural(total, 'result')}</span></footer>
      </div>
    </div>, document.querySelector('.panel')!);
}
function Direct({ p, verb, on, hover, done }: { p: PlayerRow; verb: string; on: boolean; hover: () => void; done: () => void }) {
  const { show } = useDesk();
  const act = useActs(p, (kind) => show(p.id, kind)).find((a) => a.key === verb);
  if (!act) return null;
  return <button type="button" tabIndex={-1} role="option" aria-selected={on} aria-disabled={act.blocked ? true : undefined} data-tip={act.blocked ?? undefined} onMouseMove={() => !on && hover()} onClick={() => { if (act.blocked) return; done(); act.run(); }}><act.icon aria-hidden /><span>{act.label} {p.name}</span><small>{p.rank ? rankName[p.rank] : p.character}</small><Keys>{HOTKEYS[act.key] ?? ''}</Keys></button>;
}
