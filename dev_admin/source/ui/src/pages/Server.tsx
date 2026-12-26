import { Box, CarFront, Download, FileClock, Lock, Megaphone, PersonStanding, Play, RotateCw, ScrollText, ShieldCheck, Square, Sparkles, Pause, UserRound, X } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as Drag } from 'react';
import type { LogFilter } from '../api';
import { Confirm, PageSearch, RowBones, States } from '../components/ask';
import { Blank, Button, Failed, Field, IconButton, RankTag, Segmented, Select, Status, useWindow } from '../components/ui';
import { useDesk } from '../desk';
import { ago, dayTime, plural, rankName, span, time } from '../format';
import { PageHead } from '../layout/Frame';
import { setPrefs, usePrefs } from '../prefs';
import { afterSending, useApp, useLive } from '../state';
import type { LogRow, Res, Weather, World } from '../types';

const OFF = 'You are off duty. Clock on first.';
const pad = (n: number) => String(n).padStart(2, '0');

const SKIES: { id: Weather; name: string }[] = [{ id: 'EXTRASUNNY', name: 'Blazing sun' }, { id: 'CLEAR', name: 'Clear' }, { id: 'CLOUDS', name: 'Clouds' }, { id: 'OVERCAST', name: 'Overcast' }, { id: 'SMOG', name: 'Smog' }, { id: 'FOGGY', name: 'Fog' }, { id: 'CLEARING', name: 'Drizzle' }, { id: 'RAIN', name: 'Rain' }, { id: 'THUNDER', name: 'Thunder' }, { id: 'SNOWLIGHT', name: 'Light snow' }, { id: 'BLIZZARD', name: 'Blizzard' }, { id: 'XMAS', name: 'Deep snow' }];
const TIMES: [string, number][] = [['Night', 2], ['Dawn', 6], ['Morning', 9], ['Noon', 12], ['Evening', 19], ['Midnight', 0]];

function Sky({ id }: { id: Weather }) {
  const wet = id === 'RAIN' || id === 'THUNDER' || id === 'CLEARING';
  const snow = id === 'SNOWLIGHT' || id === 'BLIZZARD' || id === 'XMAS';
  const cover = { EXTRASUNNY: 0, CLEAR: 1, CLOUDS: 2, CLEARING: 2, SMOG: 0, FOGGY: 0, OVERCAST: 3, RAIN: 3, THUNDER: 3, SNOWLIGHT: 2, BLIZZARD: 3, XMAS: 1, HALLOWEEN: 3 }[id];
  const top = { EXTRASUNNY: '#4f8fbd', CLEAR: '#5d92b5', CLOUDS: '#6d8ea3', CLEARING: '#66808f', SMOG: '#a08e6d', FOGGY: '#8d979d', OVERCAST: '#707b83', RAIN: '#4c5961', THUNDER: '#343d44', SNOWLIGHT: '#8b9ca8', BLIZZARD: '#a5b1b9', XMAS: '#7fa0b5', HALLOWEEN: '#3a3040' }[id];
  return (
    <svg viewBox="0 0 96 48" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width="96" height="48" fill={top} />
      {(cover < 3 || id === 'SMOG') && <circle cx="70" cy="15" r={id === 'EXTRASUNNY' ? 9 : 7} fill="#f3dda6" opacity={id === 'SMOG' || id === 'FOGGY' ? 0.45 : 0.95} />}
      {Array.from({ length: cover }, (_, i) => <g key={i} fill={id === 'THUNDER' ? '#20272c' : id === 'RAIN' ? '#39444b' : '#dfe6ea'} opacity={0.88}><ellipse cx={24 + i * 25} cy={18 - (i % 2) * 5} rx="17" ry="6.5" /><circle cx={19 + i * 25} cy={14 - (i % 2) * 5} r="6.5" /><circle cx={28 + i * 25} cy={12 - (i % 2) * 5} r="7.5" /></g>)}
      {id === 'FOGGY' && [18, 25, 32].map((y) => <rect key={y} y={y} width="96" height="4" fill="#d8dee1" opacity=".5" />)}
      {wet && Array.from({ length: id === 'CLEARING' ? 7 : 15 }, (_, i) => <path key={i} d={`M${(i * 37) % 94 + 3} ${23 + (i * 7) % 12}l-2 6`} stroke="#b9d3e2" strokeWidth="1.1" opacity=".8" />)}
      {id === 'THUNDER' && <path d="M49 19l-7 11h5l-3 9 10-13h-5l4-7z" fill="#f3dda6" />}
      {snow && Array.from({ length: id === 'BLIZZARD' ? 24 : 12 }, (_, i) => <circle key={i} cx={(i * 41) % 95} cy={(i * 17) % 40 + 4} r="1.2" fill="#fff" />)}
      <path d="M0 48V38h9v-6h7v6h11V28h8v10h8v-5h11v5h9V25h8v13h12v-7h8v7h5v10z" fill={id === 'XMAS' || id === 'BLIZZARD' ? '#cfd9df' : '#1b2126'} opacity=".92" />
    </svg>
  );
}

export function WorldPage() {
  const { can, run, busy, session, now } = useApp();
  const live = useLive('world', null, undefined, can('world.use') || can('world.cleanup'));
  const w = live.value;
  const off = session.duty.on ? null : OFF;
  const locked = off ?? session.limits.world;
  return (
    <div className="page">
      <PageHead title="World" note={w?.changed ? `Last changed by ${w.changed.by}, ${ago(w.changed.at, now)}` : undefined} />
      <div className="world scroll">
        {live.error ? <Failed error={live.error} retry={live.retry} /> : <>
          {can('world.use') && <>
            {session.limits.world && <div className="strip"><Lock aria-hidden /><p>{session.limits.world}</p></div>}
            <DayTrack w={w} locked={locked} />
            <section aria-label="Weather"><header className="part-head"><h2>Weather</h2>{w && <span className="dim">Now {SKIES.find((s) => s.id === w.weather)?.name.toLowerCase() ?? 'something else'}</span>}</header>
              <div className="skies" role="radiogroup" aria-label="Weather">{SKIES.map((s) => <button key={s.id} type="button" role="radio" aria-checked={w?.weather === s.id} aria-disabled={locked ? true : undefined} aria-busy={busy('world.weather') || undefined} data-tip={locked ?? undefined} onClick={() => { if (!locked && w && w.weather !== s.id) void run('world.weather', { weather: s.id }, `Changing the weather to ${s.name.toLowerCase()}`); }}><Sky id={s.id} /><span>{s.name}</span></button>)}</div></section>
          </>}
          <div className="world-two">{can('world.announce') && <Announce off={off} />}{can('world.cleanup') && <Cleanup w={w} off={off} />}</div>
        </>}
      </div>
    </div>
  );
}

function DayTrack({ w, locked }: { w: World | null; locked: string | null }) {
  const { run, busy } = useApp();
  const track = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const actual = w ? w.hour * 60 + w.minute : 0;
  const at = draft ?? actual;
  const send = async (minutes: number, paused = w?.paused ?? false) => { await run('world.time', { hour: Math.floor(minutes / 60) % 24, minute: minutes % 60, paused }, `Setting the time to ${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`); setDraft(null); };
  const from = (x: number) => { const b = track.current!.getBoundingClientRect(); return Math.max(0, Math.min(1435, Math.round(((x - b.left) / b.width) * 288) * 5)); };
  const down = (e: Drag<HTMLDivElement>) => {
    if (locked || !w) return;
    const el = e.currentTarget; el.setPointerCapture(e.pointerId);
    let last = from(e.clientX); setDraft(last);
    const move = (m: PointerEvent) => { last = from(m.clientX); setDraft(last); };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); void send(last); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  };
  const keys = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 15 : e.key === 'ArrowLeft' ? -15 : 0;
    if (d && !locked && w) { e.preventDefault(); setDraft((at + d + 1440) % 1440); }
    if (e.key === 'Enter' && draft !== null) void send(draft);
  };
  return (
    <section className="day" aria-label="Time of day">
      <div className="day-top"><strong className="num">{w ? `${pad(Math.floor(at / 60) % 24)}:${pad(at % 60)}` : <i className="bone" />}</strong><p>{draft !== null ? 'Let go, or press Enter, to set this time' : w?.paused ? 'The clock is stopped' : 'The clock is running'}</p>
        <div className="row push">{TIMES.map(([name, hour]) => <Button key={name} blocked={locked} onClick={() => void send(hour * 60)}>{name}</Button>)}<Button icon={w?.paused ? Play : Pause} aria-pressed={w?.paused} busy={busy('world.time')} blocked={locked} onClick={() => void send(actual, !w?.paused)}>{w?.paused ? 'Run the clock' : 'Stop the clock'}</Button></div></div>
      <div ref={track} className={`track ${locked ? 'locked' : ''}`} role="slider" tabIndex={0} aria-label="Time of day" aria-valuemin={0} aria-valuemax={1439} aria-valuenow={at} aria-valuetext={`${pad(Math.floor(at / 60) % 24)}:${pad(at % 60)}`} aria-disabled={locked ? true : undefined} onPointerDown={down} onKeyDown={keys}><i style={{ left: `${(at / 1440) * 100}%` }} /></div>
      <div className="hours num" aria-hidden>{[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => <span key={h}>{pad(h % 24)}</span>)}</div>
    </section>
  );
}

function Announce({ off }: { off: string | null }) {
  const { run, busy, session } = useApp();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const wait = off ?? (text.trim().length < 3 ? 'Write something first.' : null);
  const send = async () => { if (wait) return setError(wait); const a = await run('world.announce', { text: text.trim() }, 'Sending to everybody'); if (a === true) setText(afterSending(text)); else setError(a); };
  return (
    <section className="announce" aria-label="Announcement"><header className="part-head"><h2>Tell everybody</h2></header>
      <Field label="Announcement" error={error} hint={`${text.length} of 250`}>{(id, by) => <textarea id={id} aria-describedby={by} rows={3} maxLength={250} value={text} onChange={(e) => { setText(e.target.value); setError(null); }} />}</Field>
      <div className="as-seen"><span className="label">They see</span><div className="shout"><Megaphone aria-hidden /><div><strong>{session.server.name}</strong><p>{text.trim() || 'Your text appears here.'}</p></div></div></div>
      <Button kind="main" icon={Megaphone} busy={busy('world.announce')} blocked={wait} onClick={() => void send()}>Send to {plural(session.server.online, 'player')}</Button>
    </section>
  );
}

function Cleanup({ w, off }: { w: World | null; off: string | null }) {
  const { run, busy } = useApp();
  const [radius, setRadius] = useState('50');
  const [what, setWhat] = useState({ cars: true, peds: false, props: false });
  const [asking, setAsking] = useState(false);
  const near = w?.near.find((n) => String(n.radius) === radius);
  const kinds = [{ key: 'cars' as const, name: 'Empty vehicles', one: 'vehicle', icon: CarFront }, { key: 'peds' as const, name: 'Pedestrians', one: 'pedestrian', icon: PersonStanding }, { key: 'props' as const, name: 'Objects', one: 'object', icon: Box }];
  const total = near ? kinds.reduce((n, k) => n + (what[k.key] ? near[k.key] : 0), 0) : 0;
  const only = kinds.filter((k) => what[k.key] && near?.[k.key]);
  const what_ = only.length === 1 ? `Remove ${plural(total, only[0]!.one)}` : `Remove all ${total}`;
  return (
    <section className="cleanup" aria-label="Clean up"><header className="part-head"><h2>Clean up around you</h2></header>
      <div className="field"><span className="label">Distance</span><Segmented label="Distance" value={radius} onChange={setRadius} options={(w?.near ?? [{ radius: 25 }, { radius: 50 }, { radius: 100 }, { radius: 200 }]).map((n) => ({ value: String(n.radius), label: `${n.radius} m` }))} /></div>
      <div className="kinds">{kinds.map((k) => <button key={k.key} type="button" role="checkbox" aria-checked={what[k.key]} onClick={() => setWhat({ ...what, [k.key]: !what[k.key] })}><k.icon aria-hidden /><span>{k.name}</span><b className="num">{near ? near[k.key] : '–'}</b></button>)}</div>
      <p className="hint">Vehicles with somebody inside, and vehicles that belong to a player, always stay.</p>
      <Button icon={Sparkles} blocked={off ?? (!near ? 'Counting what is there.' : total ? null : 'There is nothing to remove.')} onClick={() => setAsking(true)}>{total ? what_ : 'Remove'}</Button>
      {asking && near && <Confirm title="Clean up this area" bad result={<>Within {radius} metres of you, {kinds.filter((k) => what[k.key] && near[k.key]).map((k) => `${near[k.key]} ${k.name.toLowerCase()}`).join(', ')} disappear for everybody. They do not come back.</>} verb={what_} icon={Sparkles} busy={busy('world.cleanup')} send={() => run('world.cleanup', { radius: Number(radius), ...what }, 'Cleaning up')} onClose={() => setAsking(false)} />}
    </section>
  );
}

export function ResourcesPage() {
  const { run, busy, can, session } = useApp();
  const live = useLive('resources', null);
  const [text, setText] = useState('');
  const [show, setShow] = useState<'all' | 'stopped' | 'locked'>('all');
  const [asking, setAsking] = useState<{ r: Res; action: 'stop' | 'restart' } | null>(null);
  const all = live.value ?? [];
  const rows = useMemo(() => all.filter((r) => (show === 'all' || (show === 'stopped' ? r.state !== 'started' : r.locked)) && `${r.name} ${r.about}`.toLowerCase().includes(text.trim().toLowerCase())).sort((a, b) => Number(a.state === 'started') - Number(b.state === 'started') || a.name.localeCompare(b.name)), [all, text, show]);
  const view = useWindow(rows.length, 3);
  const off = session.duty.on ? null : OFF;
  const down = all.filter((r) => r.state !== 'started').length;
  return (
    <div className="page">
      <PageHead title="Resources" note={live.value ? `${all.length - down} running${down ? `, ${down} not running` : ''}` : undefined}><PageSearch label="Search resources" placeholder="Name or description" value={text} onChange={setText} /></PageHead>
      <div className="bar"><Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All', ...(live.value ? { count: all.length } : {}) }, { value: 'stopped', label: 'Not running', ...(live.value ? { count: down } : {}) }, { value: 'locked', label: 'Protected' }]} /></div>
      {rows.length > 0 && <div className="res-head" aria-hidden><span>State</span><span>Name</span><span>Version</span><span>What it does</span><span /></div>}
      <div className="res-list" ref={view.ref}>
        <States live={live} list={rows} bones={<RowBones cells={[4, 24, 40, 16]} />} found={{ what: text ? `No resource matches “${text}”.` : 'Every resource is running.', reset: () => { setText(''); setShow('all'); } }} empty={null}>
          <div style={{ height: rows.length * view.size, position: 'relative' }}>{rows.slice(view.from, view.to).map((r, i) => { const on = r.state === 'started'; const work = busy('resource.do', r.name, 'restart') || busy('resource.do', r.name, 'stop') || busy('resource.do', r.name, 'start'); return (
            <div key={r.name} className="res" style={{ transform: `translateY(${(view.from + i) * view.size}px)`, height: view.size }}>
              <Status tone={on ? 'ok' : r.state === 'stopped' ? 'bad' : 'warn'}>{on ? 'Running' : r.state === 'stopped' ? 'Stopped' : r.state}</Status>
              <strong className="cut">{r.name}</strong><span className="num dim cut">{r.version}</span><span className="cut">{r.about}</span>
              {r.locked ? <span className="locked" data-tip={r.locked}><Lock aria-hidden />Protected</span> : can('resources.control') && <div className="row">{on ? <><Button icon={RotateCw} blocked={off ?? (work ? 'Something is still running.' : null)} onClick={() => setAsking({ r, action: 'restart' })}>Restart</Button><Button kind="danger" icon={Square} blocked={off ?? (work ? 'Something is still running.' : null)} onClick={() => setAsking({ r, action: 'stop' })}>Stop</Button></> : <Button icon={Play} blocked={off ?? (work ? 'Something is still running.' : null)} onClick={() => void run('resource.do', { name: r.name, action: 'start' }, `Starting ${r.name}`)}>Start</Button>}</div>}
            </div>); })}</div>
        </States>
      </div>
      {asking && <Confirm title={`${asking.action === 'stop' ? 'Stop' : 'Restart'} ${asking.r.name}`} sub={asking.r.about || undefined} bad={asking.action === 'stop'} icon={asking.action === 'stop' ? Square : RotateCw} verb={asking.action === 'stop' ? 'Stop it' : 'Restart it'}
        result={<>{asking.action === 'stop' ? <>Everything {asking.r.name} does stops for all players until somebody starts it again.</> : <>{asking.r.name} is gone for a moment. Players can lose what it was showing them.</>}{asking.r.neededBy.length > 0 && <p className="also">{asking.action === 'stop' ? 'These need it and stop too' : 'These need it and are restarted too'}: {asking.r.neededBy.join(', ')}.</p>}</>}
        busy={busy('resource.do', asking.r.name, asking.action)} send={() => run('resource.do', { name: asking.r.name, action: asking.action }, `${asking.action === 'stop' ? 'Stopping' : 'Restarting'} ${asking.r.name}`)} onClose={() => setAsking(null)} />}
    </div>
  );
}

const Unknown = () => <span className="num dim" tabIndex={0} data-tip="Their Discord name does not contain their name in the game, so these can't be matched">–</span>;

export function StaffPage() {
  const { now, go, can } = useApp();
  const { days } = usePrefs();
  const live = useLive('staff', days === 30 ? 30 : 7);
  const rows = useMemo(() => [...(live.value ?? [])].sort((a, b) => Number(b.on) - Number(a.on) || b.active + b.away - (a.active + a.away)), [live.value]);
  const most = Math.max(3_600_000, ...rows.map((r) => r.active + r.away));
  const on = rows.filter((r) => r.on);
  const step = [1, 2, 5, 10, 20, 50, 100].find((s) => most / 3_600_000 / s <= 5) ?? 200;
  const marks = Array.from({ length: Math.floor(most / 3_600_000 / step) + 1 }, (_, i) => i * step);
  return (
    <div className="page">
      <PageHead title="Staff" note={live.value ? `${on.length} on duty, ${on.filter((r) => r.idle).length} of them idle` : undefined}><Segmented label="Period" value={days === 30 ? '30' : '7'} onChange={(v) => setPrefs({ days: Number(v) })} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} /></PageHead>
      <div className="staff scroll">
        <States live={live} list={rows} bones={<RowBones cells={[18, 8, 44, 14]} tall />} empty={<Blank icon={ShieldCheck} title="No hours yet">As soon as somebody with a staff role joins, their hours appear here.</Blank>}>
          <div className="staff-grid" role="table" aria-label="Staff hours">
            <div className="staff-head" role="row"><span role="columnheader">Name</span><span role="columnheader">Now</span><div role="columnheader" className="axis"><span className="legend"><i className="a" />Active<i className="b" />Idle</span>{marks.map((h) => <em key={h} className="num" style={{ left: `${(h * 3_600_000 / most) * 100}%` }}>{h} h</em>)}</div><span role="columnheader" className="right">Hours</span><span role="columnheader" className="right">Actions</span><span role="columnheader" className="right">Reports</span></div>
            {rows.map((r, i) => { const total = r.active + r.away; return (
              <div key={`${r.name}${i}`} role="row" className="staff-row">
                <div role="cell"><strong className="cut">{r.name}</strong><RankTag rank={r.rank} /></div>
                <div role="cell">{r.on ? <Status tone={r.idle ? 'warn' : 'ok'}>{r.idle ? 'Idle' : 'On duty'}<span className="num dim">{r.since ? span(now - r.since) : ''}</span></Status> : <span className="dim">{r.lastSeen ? `Seen ${ago(r.lastSeen, now)}` : 'Not seen yet'}</span>}</div>
                <div role="cell" className="hours-bar" tabIndex={0} data-tip={`${span(r.active)} active, ${span(r.away)} idle, ${plural(r.shifts, 'shift')}`}><i className="a" style={{ width: `${(r.active / most) * 100}%` }} /><i className="b" style={{ width: `${(r.away / most) * 100}%` }} /></div>
                <span role="cell" className="num right">{(total / 3_600_000).toFixed(1)}</span>
                <span role="cell" className="right">{can('logs.view') && r.actions ? <button type="button" className="link num" data-tip={`Show what ${r.name} did`} onClick={() => { setPrefs({ logs: { kind: 'all', by: r.logName ?? r.name, days: days === 30 ? 30 : 7 } }); go({ page: 'logs' }); }}>{r.actions}</button> : r.actions === null ? <Unknown /> : <span className="num">{r.actions}</span>}</span>
                <span role="cell" className="num right">{r.reports ?? <Unknown />}</span>
              </div>); })}
            <div role="row" className="staff-row total"><div role="cell"><strong>Everybody</strong></div><span role="cell">Last {days === 30 ? 30 : 7} days</span><span role="cell" /><span role="cell" className="num right">{(rows.reduce((n, r) => n + r.active + r.away, 0) / 3_600_000).toFixed(1)}</span><span role="cell" className="num right">{rows.reduce((n, r) => n + (r.actions ?? 0), 0)}</span><span role="cell" className="num right">{rows.reduce((n, r) => n + (r.reports ?? 0), 0)}</span></div>
          </div>
        </States>
      </div>
    </div>
  );
}

const KINDS: { value: LogFilter['kind']; label: string }[] = [{ value: 'all', label: 'Everything' }, { value: 'players', label: 'Players' }, { value: 'punishments', label: 'Punishments' }, { value: 'items', label: 'Items' }, { value: 'reports', label: 'Reports' }, { value: 'server', label: 'Server' }, { value: 'refused', label: 'Refused' }];
export function LogsPage() {
  const { now, can, run, busy, place } = useApp();
  const { logs, logView } = usePrefs();
  const [text, setText] = useState(place.text ?? '');
  const [rows, setRows] = useState(100);
  const [picked, setOpen] = useState<number | null>(0);
  const first = useRef<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const filter = JSON.stringify({ ...logs, text: text.trim(), rows } satisfies LogFilter);
  const live = useLive('logs', filter);
  const kept = useRef<typeof live.value>(null);
  if (live.value) kept.current = live.value;
  const page = live.value ?? (rows > 100 ? kept.current : null);
  const list = page?.rows ?? [];
  const set = (change: Partial<typeof logs>) => { setRows(100); setPrefs({ logs: { ...logs, ...change } }); };
  if (list.length && !list.some((r) => r.id === first.current)) first.current = list[0]!.id;
  const open = picked === null || list.some((r) => r.id === picked) ? picked : logView === 'story' ? first.current : null;
  const entry = list.find((r) => r.id === open) ?? null;
  const changed = logs.kind !== 'all' || logs.by || text;
  useLayoutEffect(() => { setRows(100); }, [text]);
  return (
    <div className="page">
      <PageHead title="Logs" note="Every staff action. Nothing in here can be changed or deleted."><PageSearch label="Search the log" placeholder="Player, staff, reason" value={text} onChange={setText} /></PageHead>
      <div className="bar">
        <Segmented label="Kind" value={logs.kind} onChange={(kind) => set({ kind })} options={KINDS} />
        <Select label="Staff member" value={logs.by} onChange={(by) => set({ by })} options={[{ value: '', label: 'Everybody' }, ...[...new Set([...(page?.people ?? []), ...(logs.by ? [logs.by] : [])])].map((p) => ({ value: p, label: p }))]} />
        <Select label="Period" value={String(logs.days)} onChange={(d) => set({ days: Number(d) })} options={[{ value: '1', label: 'Last 24 hours' }, { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '0', label: 'All time' }]} />
        <span className="grow" />
        <Segmented label="View" value={logView} onChange={(v) => setPrefs({ logView: v })} options={[{ value: 'story', label: 'Timeline' }, { value: 'table', label: 'Table' }]} />
        {can('logs.export') && <Button icon={Download} busy={busy('logs.export')} blocked={list.length ? null : 'There is nothing to export.'} onClick={() => { setNotice(null); void run('logs.export', { filter }, 'Writing the file', false, (text) => setNotice(`${text} Download it with the file manager of your hosting panel, in the folder dev_admin/exports.`)); }}>Export</Button>}
      </div>
      {notice && <div className="strip good"><Download aria-hidden /><p>{notice}</p><IconButton icon={X} label="Close" onClick={() => setNotice(null)} /></div>}
      <div className={`log-split ${entry ? 'open' : ''}`}>
        <div className="log-list scroll">
          <States live={{ ...live, value: page }} list={list} bones={<RowBones cells={[8, 12, 40, 22]} rows={12} />} found={changed ? { what: 'No action matches these filters.', reset: () => { setText(''); setPrefs({ logs: { kind: 'all', by: '', days: 7 } }); } } : undefined} empty={<Blank icon={ScrollText} title="Nothing written down yet">The first staff action in this period appears here.</Blank>}>
            {logView === 'story' ? <LogStory list={list} now={now} open={open} setOpen={setOpen} /> : (
              <table className="log-table"><thead><tr><th>When</th><th>Who</th><th>Did</th><th>Target</th><th>Reason</th></tr></thead><tbody>{list.map((r) => <tr key={r.id} aria-selected={r.id === open} onClick={() => setOpen(r.id === open ? null : r.id)}><td className="num">{dayTime(r.at, now)}</td><td><button type="button" onClick={(e) => { e.stopPropagation(); setOpen(r.id === open ? null : r.id); }}>{r.by}</button></td><td>{r.action}{r.result !== 'done' && <Status tone="bad">{r.result === 'refused' ? 'Refused' : 'Failed'}</Status>}</td><td>{r.target ?? '–'}</td><td className="wrap">{r.reason ?? '–'}</td></tr>)}</tbody></table>)}
            {page?.more && <div className="load-more"><Button busy={!live.value} onClick={() => setRows(rows + 100)}>Show older ones</Button></div>}
          </States>
        </div>
        {entry && <LogEntryView key={entry.id} r={entry} close={() => setOpen(null)} only={logs.by === entry.by ? null : () => set({ by: entry.by })} />}
      </div>
    </div>
  );
}
function LogStory({ list, now, open, setOpen }: { list: LogRow[]; now: number; open: number | null; setOpen: (id: number | null) => void }) {
  const dayOf = (at: number) => (new Date(at).toDateString() === new Date(now).toDateString() ? 'Today' : new Date(at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }));
  return <ol className="log-story">{list.map((r, i) => <li key={r.id}>{(i === 0 || dayOf(list[i - 1]!.at) !== dayOf(r.at)) && <h3>{dayOf(r.at)}</h3>}<button type="button" aria-expanded={r.id === open} onClick={() => setOpen(r.id === open ? null : r.id)}><time className="num">{time(r.at)}</time><i className={`pip ${r.result === 'done' ? r.tone : 'bad'}`} aria-hidden /><p><strong>{r.by}</strong> {r.action} {r.target && <strong>{r.target}</strong>}{r.reason && <span className="dim">{r.reason}</span>}</p>{r.result !== 'done' && <Status tone="bad">{r.result === 'refused' ? 'Refused' : 'Failed'}</Status>}{(r.before || r.after) && <FileClock aria-label="Shows before and after" />}</button></li>)}</ol>;
}
function LogEntryView({ r, close, only }: { r: LogRow; close: () => void; only: (() => void) | null }) {
  const { can, now } = useApp();
  const { show } = useDesk();
  return (
    <aside className="file" aria-label="Log entry">
      <header className={r.result === 'done' ? '' : 'bad'}><div><h2>{r.by} {r.action} {r.target}</h2><p>Entry {r.id}, {ago(r.at, now)}</p></div><IconButton icon={X} label="Close" onClick={close} /></header>
      <dl className="pairs"><div><dt>When</dt><dd className="num">{dayTime(r.at, now)}</dd></div><div><dt>Rank</dt><dd>{r.rank ? rankName[r.rank] : 'None'}</dd></div><div><dt>Result</dt><dd className={r.result === 'done' ? '' : 'bad'}>{r.result === 'done' ? 'Done' : r.result === 'refused' ? 'Refused' : 'Failed'}</dd></div></dl>
      {r.reason && <section><h3>Reason</h3><p className="say">{r.reason}</p></section>}
      {(r.before || r.after) && <section className="change"><div><h3>Before</h3><p>{r.before || 'Nothing'}</p></div><div><h3>After</h3><p>{r.after || 'Nothing'}</p></div></section>}
      <footer>{r.targetId !== null && can('players.view') && <Button icon={UserRound} onClick={() => show(r.targetId!)}>Open profile</Button>}{only && <Button onClick={only}>Everything by {r.by}</Button>}</footer>
    </aside>
  );
}
