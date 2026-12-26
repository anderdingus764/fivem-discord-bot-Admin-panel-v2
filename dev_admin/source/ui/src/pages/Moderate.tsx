import { Ban, Car, CarFront, CircleCheck, LockOpen, Package, PackagePlus, RotateCw, ScanSearch, Trash2, TriangleAlert, UserRound, UserX, Users, Wrench, type LucideIcon } from 'lucide-react';
import { useLayoutEffect, useMemo, useState } from 'react';
import { Confirm, PageSearch, RowBones, States } from '../components/ask';
import { Amount, ClearDialog, Picture, TakeDialog } from '../components/items';
import { Blank, Button, Failed, Field, Plate, SearchBox, Segmented, Status, useWindow } from '../components/ui';
import { useDesk } from '../desk';
import { ago, count, day, dayTime, garage, kilos, plural, span } from '../format';
import { PageHead } from '../layout/Frame';
import { useApp, useLive } from '../state';
import type { CarModel, Item, NearCar, Person, PunishmentRow, Slot } from '../types';

const OFF = 'You are off duty. Clock on first.';

const KIND: Record<PunishmentRow['kind'], { name: string; icon: LucideIcon; tone: string }> = { warn: { name: 'Warning', icon: TriangleAlert, tone: 'warn' }, kick: { name: 'Kick', icon: UserX, tone: 'bad' }, ban: { name: 'Ban', icon: Ban, tone: 'bad' } };
type Cases = 'all' | 'active' | 'warn' | 'kick' | 'ban' | 'left';
const stateOf = (x: PunishmentRow, now: number) => (x.kind !== 'ban' ? '' : x.state === 'active' ? (x.until ? `${span(x.until - now)} left` : 'Permanent') : x.state === 'revoked' ? 'Lifted' : 'Ended');

export function PunishmentsPage() {
  const { now, place, can } = useApp();
  const { show } = useDesk();
  const [text, setText] = useState(place.text ?? '');
  const [kind, setKind] = useState<Cases>('all');
  const [chosen, choose] = useState<number | null>(null);
  const left = kind === 'left';
  const cases = useLive('punishments', text.trim(), undefined, !left);
  const people = useLive('people', text.trim(), undefined, left);
  const rows = useMemo(() => (cases.value ?? []).filter((x) => kind === 'all' || (kind === 'active' ? x.kind === 'ban' && x.state === 'active' : x.kind === kind)), [cases.value, kind]);
  const view = useWindow(rows.length, 3);
  useLayoutEffect(() => { view.toTop(); }, [kind, text]);
  const open = left ? null : rows.find((x) => x.id === chosen) ?? rows[0] ?? null;
  const active = (cases.value ?? []).filter((x) => x.kind === 'ban' && x.state === 'active').length;
  return (
    <div className="page">
      <PageHead title="Punishments" note={cases.value && !left ? `${plural(active, 'active ban')}` : undefined}><PageSearch label="Search punishments" placeholder={left ? 'Name or character' : 'Player, staff member or reason'} value={text} onChange={setText} /></PageHead>
      <div className="bar"><Segmented<Cases> label="Show" value={kind} onChange={setKind} options={[{ value: 'all', label: 'Everything' }, { value: 'active', label: 'Active bans' }, { value: 'ban', label: 'Bans' }, { value: 'kick', label: 'Kicks' }, { value: 'warn', label: 'Warnings' }, { value: 'left', label: 'People who left' }]} />{left && <p className="dim">Open somebody to warn, ban or write a note, also when they are offline.</p>}</div>
      {left ? (
        <div className="scroll left-list">
          <States<Person> live={people} list={people.value ?? []} bones={<RowBones cells={[24, 20, 14, 10]} />} found={text ? { what: `Nobody called “${text}” has been here.`, reset: () => setText('') } : undefined} empty={<Blank icon={Users} title="Nobody has left yet">People appear here after their first visit.</Blank>}>
            <div className="people-head" aria-hidden><span>Player</span><span>Character</span><span>Last here</span><span>Warnings</span><span>Bans</span></div>
            <ul className="lines people">{(people.value ?? []).map((p) => <li key={p.id}><button type="button" onClick={() => show(p.id)} disabled={!can('players.view')}><strong className="cut">{p.name}</strong><span className="cut">{p.character}</span><span>{ago(p.lastSeen, now)}</span><span className={`num ${p.warnings >= 2 ? 'warn' : ''}`}>{p.warnings || '–'}</span><span className={`num ${p.bans ? 'bad' : ''}`}>{p.bans || '–'}</span></button></li>)}</ul>
          </States>
        </div>
      ) : (
        <div className={`split ${open ? '' : 'whole'}`}>
          <div className="cases-side">
          {rows.length > 0 && <div className="case-head" aria-hidden><i /><span>Player</span><span>Reason</span><span>By</span><span>When</span><span className="right">Ban</span></div>}
          <div className="cases" ref={view.ref} aria-label="Punishments">
            <States live={cases} list={rows} bones={<RowBones cells={[16, 26, 34, 14]} />} found={text || kind !== 'all' ? { what: text ? `No punishment matches “${text}”.` : 'There is none of this kind.', reset: () => { setText(''); setKind('all'); } } : undefined} empty={<Blank icon={CircleCheck} title="Nobody was punished yet">Warnings, kicks and bans appear here, newest first.</Blank>}>
              <div style={{ height: rows.length * view.size, position: 'relative' }}>{rows.slice(view.from, view.to).map((x, i) => { const k = KIND[x.kind]; const at = view.from + i; return (
                <button key={x.id} type="button" className={`case ${k.tone} ${x.kind === 'ban' && x.state !== 'active' ? 'over' : ''}`} aria-current={x.id === open?.id || undefined} style={{ transform: `translateY(${at * view.size}px)`, height: view.size }} onClick={() => choose(x.id)}>
                  <k.icon aria-hidden /><strong className="cut">{x.player.name}</strong><span className="cut">{x.reason}</span><span className="cut">{x.by}</span><time className="num">{dayTime(x.at, now)}</time><em className={x.kind === 'ban' && x.state === 'active' ? 'bad' : ''}>{stateOf(x, now)}</em>
                </button>); })}</div>
            </States>
          </div>
          </div>
          {open && <CaseFile key={open.id} x={open} others={(cases.value ?? []).filter((o) => o.player.name === open.player.name && o.id !== open.id)} choose={choose} />}
        </div>
      )}
    </div>
  );
}

function CaseFile({ x, others, choose }: { x: PunishmentRow; others: PunishmentRow[]; choose: (id: number) => void }) {
  const { now, can, run, busy, session } = useApp();
  const { show } = useDesk();
  const [lifting, setLifting] = useState(false);
  const [leftover, setLeftover] = useState(false);
  const k = KIND[x.kind];
  const active = x.kind === 'ban' && x.state === 'active';
  const share = active && x.until ? Math.min(100, Math.max(0, ((now - x.at) / (x.until - x.at)) * 100)) : null;
  return (
    <aside className="file" aria-label={`${k.name} of ${x.player.name}`}>
      <header className={k.tone}><k.icon aria-hidden /><div><h2>{k.name}{active && !x.until ? ', permanent' : ''}</h2><p>{x.player.name}</p></div></header>
      {x.kind === 'ban' && <section className="term">{active ? (x.until ? <><strong>{span(x.until - now)} left</strong><span className="meter bad"><i style={{ width: `${share}%` }} /></span><p>Ends {dayTime(x.until, now)}</p></> : <><strong>No end date</strong><p>It lasts until somebody lifts it.</p></>) : <><strong>{x.state === 'revoked' ? 'Lifted' : 'Served'}</strong><p>{x.lifted ? `${x.lifted.by} lifted it ${ago(x.lifted.at, now)}: ${x.lifted.reason}` : x.until ? `It ended on ${day(x.until)}.` : ''}</p></>}</section>}
      <section><h3>Reason</h3><p className="say">{x.reason}</p></section>
      <dl className="pairs"><div><dt>By</dt><dd>{x.by}</dd></div><div><dt>When</dt><dd className="num">{dayTime(x.at, now)}</dd></div><div><dt>Player</dt><dd>{x.player.online ? 'On the server' : 'Not here'}</dd></div></dl>
      {others.length > 0 && <section><h3>Same player before</h3><ul className="brief">{others.slice(0, 5).map((o) => { const K = KIND[o.kind]; return <li key={o.id} className={K.tone}><K.icon aria-hidden /><button type="button" onClick={() => choose(o.id)}><strong className="cut">{o.reason}</strong><time>{ago(o.at, now)} by {o.by}</time></button></li>; })}</ul></section>}
      <footer>{can('players.view') && x.player.id !== 0 && <Button icon={UserRound} onClick={() => show(x.player.id)}>Open profile</Button>}{active && can('players.unban') && <Button icon={LockOpen} blocked={session.duty.on ? null : OFF} onClick={() => setLifting(true)}>Lift ban</Button>}</footer>
      {lifting && <Confirm title="Lift this ban" sub={x.player.name} result={<>{x.player.name} can join again right away. The ban stays in the history with your name and reason.{x.source === 'txadmin' && <p className="also">This ban was made in txAdmin. Remove it there first, or txAdmin keeps refusing them. <button type="button" className="chip" aria-pressed={leftover} onClick={() => setLeftover((v) => !v)}>It is already removed in txAdmin</button></p>}</>} verb="Lift ban" icon={LockOpen} reason="Why" busy={busy('punishment.lift', x.id)} send={(reason) => run('punishment.lift', { id: x.id, reason, ...(leftover ? { leftover } : {}) }, `Lifting the ban of ${x.player.name}`)} onClose={() => setLifting(false)} />}
    </aside>
  );
}

export function InventoryPage() {
  const { can, session } = useApp();
  const { players, error, retry, openId } = useDesk();
  const [who, setWho] = useState<number | null>(null);
  const [find, setFind] = useState('');
  const [inside, setInside] = useState('');
  const [taking, setTaking] = useState<Slot | null>(null);
  const [clearing, setClearing] = useState(false);
  const id = players?.some((p) => p.id === who) ? who : players?.some((p) => p.id === openId) ? openId : players?.[0]?.id ?? null;
  const live = useLive('player', id ?? 0, undefined, id !== null);
  const p = live.value;
  const list = (players ?? []).filter((x) => !find.trim() || String(x.id) === find.trim() || `${x.name} ${x.character}`.toLowerCase().includes(find.trim().toLowerCase()));
  const off = p?.leftAt ? `${p.name} is not on the server.` : session.duty.on ? null : OFF;
  const items = (p?.inventory.items ?? []).filter((i) => `${i.label} ${i.item} ${i.info ?? ''}`.toLowerCase().includes(inside.trim().toLowerCase()));
  const grid: (Slot | number)[] = inside.trim() || !p ? items : [...Array.from({ length: Math.min(200, p.inventory.slots) }, (_, i) => items.find((x) => x.slot === i + 1) ?? i), ...items.filter((x) => x.slot > Math.min(200, p.inventory.slots))];
  const full = p?.inventory.maxWeight ? (p.inventory.weight / p.inventory.maxWeight) * 100 : 0;
  return (
    <div className="page">
      <PageHead title="Inventory" />
      <div className={`bench ${can('inventory.modify') ? '' : 'two'}`}>
        <section className="who-list" aria-label="Players">
          <div className="page-search"><SearchBox value={find} onChange={setFind} label="Search players" placeholder="Name, ID or character" /></div>
          <div className="scroll"><States live={{ value: players, error, retry }} list={list} bones={<RowBones cells={[14, 60]} />} found={find ? { what: `Nobody is called “${find}”.`, reset: () => setFind('') } : undefined} empty={<Blank icon={Users} title="Nobody is here">Players appear as soon as they join.</Blank>}>
            <ul>{list.slice(0, 200).map((x) => <li key={x.id}><button type="button" aria-current={x.id === id || undefined} onClick={() => setWho(x.id)}><Plate id={x.id} /><span><strong className="cut">{x.name}</strong><small className="cut">{x.character}</small></span></button></li>)}</ul>
          </States></div>
        </section>
        <section className="grid-side" aria-label="Items">
          {live.error ? <Failed error={live.error} retry={live.retry} /> : id === null && players ? <Blank icon={Package} title="No inventory to show">Choose a player as soon as somebody is here.</Blank> : !p ? <><header className="bag-head"><div className="big-bones"><i /><i /></div></header><div className="slots">{Array.from({ length: 18 }, (_, i) => <i key={i} className="slot bone-slot" />)}</div></> : <>
            <header className="bag-head"><div><h2 className="cut">{p.character}</h2><p className="num">{kilos(p.inventory.weight)}<span className="dim"> of {kilos(p.inventory.maxWeight)}, {p.inventory.items.length} of {p.inventory.slots} slots</span></p><span className={`meter ${full > 95 ? 'bad' : full > 80 ? 'warn' : ''}`} aria-hidden><i style={{ width: `${Math.min(100, full)}%` }} /></span></div>
              <SearchBox value={inside} onChange={setInside} label="Search these items" placeholder="Item or serial number" />
              {can('inventory.clear') && <Button kind="danger" icon={Trash2} blocked={off ?? (p.inventory.items.length ? null : 'It is already empty.')} onClick={() => setClearing(true)}>Clear all</Button>}</header>
            {!p.inventory.items.length ? <Blank icon={Package} title="Empty pockets">{p.character} carries nothing right now.</Blank> : !items.length ? <Blank icon={Package} title="No item fits" action={<Button onClick={() => setInside('')}>Show all items</Button>}>{p.character} has nothing called “{inside.trim()}”.</Blank> : (
              <ul className="slots big">{grid.map((i, at) => { if (typeof i === 'number') return <li key={`free${at}`} className="slot free" aria-hidden />; const face = <><Picture src={i.image} label={i.label} /><b className="num">{count(i.count)}</b><strong>{i.label}</strong><small className="num">{i.info ?? (i.weight ? kilos(i.weight * i.count) : 'No weight')}</small></>; return <li key={i.slot} className="slot">{can('inventory.modify') ? <button type="button" aria-disabled={off ? true : undefined} data-tip={off ?? 'Click to take'} onClick={() => !off && setTaking(i)}>{face}</button> : <div>{face}</div>}</li>; })}</ul>)}
          </>}
        </section>
        {can('inventory.modify') && <Catalog key={id} id={id} name={p?.name ?? null} room={p ? p.inventory.maxWeight - p.inventory.weight : 0} off={off} />}
      </div>
      {taking && p && <TakeDialog p={p} slot={taking} onClose={() => setTaking(null)} />}
      {clearing && p && <ClearDialog p={p} onClose={() => setClearing(false)} />}
    </div>
  );
}

function Catalog({ id, name, room, off }: { id: number | null; name: string | null; room: number; off: string | null }) {
  const { run, busy } = useApp();
  const live = useLive('items', null);
  const [text, setText] = useState('');
  const [item, setItem] = useState<Item | null>(null);
  const [amount, setAmount] = useState('1');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const found = useMemo(() => (live.value ?? []).filter((i) => `${i.label} ${i.name}`.toLowerCase().includes(text.trim().toLowerCase())), [live.value, text]);
  const view = useWindow(found.length, 2.375);
  const n = Number(amount) || 0;
  const most = item ? (item.weight ? Math.floor(room / item.weight) : 1_000_000) : 0;
  const tooMuch = item && n > most ? (most ? `Only ${count(most)} fit.` : `Not even one fits. There is room for ${kilos(room)}.`) : null;
  const wait = off ?? (!name ? 'Choose a player first.' : !item ? 'Choose an item first.' : tooMuch ?? (n < 1 ? 'Enter an amount.' : reason.trim().length < 3 ? 'Write a reason first.' : null));
  const send = async () => { const answer = await run('inventory.give', { id: id!, item: item!.name, count: n, reason: reason.trim() }, `Giving ${count(n)} ${item!.label} to ${name}`); if (answer === true) { setItem((x) => (x === item ? null : x)); setAmount((x) => (x === amount ? '1' : x)); setReason((x) => (x === reason ? '' : x)); } else setError(answer); };
  return (
    <section className="catalog" aria-label="Give an item">
      <header className="part-head"><h2>Give an item</h2>{live.value && <span className="n">{live.value.length}</span>}</header>
      <div className="catalog-search"><SearchBox value={text} onChange={setText} label="Search all items" placeholder="Search all items" /></div>
      <div className="pick-list" ref={view.ref} role="listbox" aria-label="Items">
        <States live={live} list={found} bones={<RowBones cells={[12, 60]} rows={8} />} found={text ? { what: `No item is called “${text}”.`, reset: () => setText('') } : undefined} empty={<Blank icon={Package} title="No items">ox_inventory has no items.</Blank>}>
          <div style={{ height: found.length * view.size, position: 'relative' }}>{found.slice(view.from, view.to).map((i, k) => <button key={i.name} type="button" role="option" aria-selected={item?.name === i.name} style={{ position: 'absolute', transform: `translateY(${(view.from + k) * view.size}px)`, height: view.size }} onClick={() => { setItem(i); setError(null); }}><Picture src={i.image} label={i.label} /><span>{i.label}</span><small className="num">{i.weight ? kilos(i.weight) : 'No weight'}</small></button>)}</div>
        </States>
      </div>
      <div className="catalog-form">
        <Field label={item ? `How many ${item.label}` : 'How many'} error={tooMuch} hint={item ? (item.weight ? `${kilos(item.weight * n)} in total, room for ${kilos(room)}` : 'This item has no weight.') : 'Choose an item above.'}>{(fid, by) => <Amount id={fid} by={by} value={amount} max={item ? Math.max(1, Math.min(most, 100_000)) : 0} onChange={(v) => { setAmount(v); setError(null); }} />}</Field>
        <Field label="Reason" hint="Goes into the log with your name." error={error}>{(fid, by) => <input id={fid} aria-describedby={by} type="text" maxLength={200} value={reason} onChange={(e) => { setReason(e.target.value); setError(null); }} />}</Field>
        <Button kind="main" icon={PackagePlus} busy={id !== null && busy('inventory.give', id)} blocked={wait} onClick={() => void send()}>{item && n > 0 && name ? `Give to ${name}` : 'Give item'}</Button>
      </div>
    </section>
  );
}

export function VehiclesPage() {
  const { run, busy, session } = useApp();
  const { show } = useDesk();
  const cars = useLive('cars', null);
  const [removing, setRemoving] = useState<NearCar | null>(null);
  const [plate, setPlate] = useState('');
  const off = session.duty.on ? null : OFF;
  const list = cars.value ?? [];
  const far = Math.max(50, ...list.map((c) => c.distance));
  return (
    <div className="page">
      <PageHead title="Vehicles" note={cars.value ? `${plural(list.length, 'vehicle')} near you` : undefined}><PageSearch label="Find an owner" placeholder="Plate or owner" value={plate} onChange={setPlate} /></PageHead>
      <div className="motor">
        <Spawner />
        <section className="near" aria-label="Vehicles near you">
          {plate.trim().length >= 2 ? <Owners text={plate.trim()} show={show} clear={() => setPlate('')} /> : <>
            <header className="part-head"><h2>Near you</h2><span className="dim">Closest first</span></header>
            <div className="scroll">
              <States live={cars} list={list} bones={<RowBones cells={[10, 34, 18, 18]} tall />} empty={<Blank icon={Car} title="No vehicle within 60 metres">Spawn one on the left, or walk closer to the one you need.</Blank>}>
                <ul className="cars">{list.map((c, i) => <li key={c.net} className={i === 0 ? 'first' : ''}>
                  <span className="far num"><b>{Math.round(c.distance)}</b> m<i style={{ width: `${100 - (c.distance / far) * 88}%` }} aria-hidden /></span>
                  <div className="car"><strong className="cut">{c.model}</strong><span className="plate wide">{c.plate}</span></div>
                  <div className="owned"><small>Owner</small><span className={c.owner ? 'cut' : 'cut dim'}>{c.owner ?? 'Nobody'}</span></div>
                  <div className="state"><span className={c.driver ? 'cut' : 'cut dim'} data-tip={c.driver && c.driver.length > 16 ? c.driver : undefined}>{c.driver ? `${c.driver} is driving` : 'Nobody inside'}</span><Status tone={c.engine < 30 ? 'bad' : c.body < 70 || c.engine < 70 ? 'warn' : 'plain'}>{c.engine < 30 ? 'Broken down' : c.body < 70 || c.engine < 70 ? 'Damaged' : 'Fine'}</Status></div>
                  <div className="row"><Button icon={Wrench} busy={busy('car.do', c.net, 'repair')} blocked={off} onClick={() => void run('car.do', { id: c.net, action: 'repair' }, `Repairing ${c.plate}`)}>Repair</Button><Button icon={RotateCw} busy={busy('car.do', c.net, 'flip')} blocked={off} onClick={() => void run('car.do', { id: c.net, action: 'flip' }, `Turning ${c.plate} over`)}>Flip</Button><Button kind="danger" icon={Trash2} busy={busy('car.do', c.net, 'delete')} blocked={off} onClick={() => setRemoving(c)}>Delete</Button></div>
                </li>)}</ul>
              </States>
            </div>
          </>}
        </section>
      </div>
      {removing && <Confirm title={`Delete the ${removing.model}`} sub={<span className="plate wide">{removing.plate}</span>} bad result={<>The vehicle disappears for everybody{removing.driver ? `, and ${removing.driver} ends up on foot` : ''}. {removing.owner ? `${removing.owner} still owns it. It goes to the impound.` : 'Nobody owns it, so it is gone for good.'}</>} verb="Delete vehicle" icon={Trash2} busy={busy('car.do', removing.net, 'delete')} send={() => run('car.do', { id: removing.net, action: 'delete' }, `Deleting ${removing.plate}`)} onClose={() => setRemoving(null)} />}
    </div>
  );
}

function Owners({ text, show, clear }: { text: string; show: (id: number) => void; clear: () => void }) {
  const live = useLive('owner', text);
  return <>
    <header className="part-head"><h2>Plates and owners with “{text}”</h2></header>
    <div className="scroll"><States live={live} list={live.value ?? []} bones={<RowBones cells={[16, 30, 26]} rows={4} />} empty={<Blank icon={ScanSearch} title="No owned vehicle fits" action={<Button onClick={clear}>Back to vehicles near you</Button>}>Vehicles that nobody bought have no owner. Check the plate, or type the name of the character.</Blank>}>
      <ul className="lines owners">{(live.value ?? []).map((o) => <li key={o.plate}><span className="plate wide">{o.plate}</span><strong className="cut">{o.model}</strong><span className="cut">{o.owner}<small className="num">{o.stateId}</small></span><span className="cut">{o.stored ? `Stored in ${garage(o.stored)}` : 'Not in a garage'}</span>{o.online ? <Button icon={UserRound} onClick={() => show(o.online!)}>Open profile</Button> : <span className="dim">Owner is not here</span>}</li>)}</ul>
    </States></div>
  </>;
}

function Spawner() {
  const { run, busy, session } = useApp();
  const live = useLive('models', null);
  const [text, setText] = useState('');
  const [kind, setKind] = useState('');
  const kinds = useMemo(() => [...new Set((live.value ?? []).map((m) => m.kind))].sort(), [live.value]);
  const found = useMemo<CarModel[]>(() => { const q = text.trim().toLowerCase(); return (live.value ?? []).filter((m) => (!kind || m.kind === kind) && (!q || m.label.toLowerCase().includes(q) || m.name.includes(q))).sort((a, b) => Number(b.name === q) - Number(a.name === q) || a.label.localeCompare(b.label)); }, [live.value, text, kind]);
  const view = useWindow(found.length, 2.375);
  const [chosen, choose] = useState<CarModel | null>(null);
  const off = session.duty.on ? session.limits.cars : OFF;
  const spawn = (m: CarModel) => void run('car.spawn', { model: m.name }, `Getting the ${m.label}`);
  return (
    <section className="spawner" aria-label="Spawn a vehicle">
      <header className="part-head"><h2>Spawn a vehicle</h2>{live.value && <span className="n">{found.length}</span>}</header>
      <div className="catalog-search"><SearchBox value={text} onChange={setText} label="Search models" placeholder="Name or model" /></div>
      {kinds.length > 1 && <div className="chips">{kinds.map((k) => <button key={k} type="button" className="chip" aria-pressed={k === kind} onClick={() => setKind(k === kind ? '' : k)}>{k}</button>)}</div>}
      <div className="pick-list" ref={view.ref} role="listbox" aria-label="Models">
        <States live={live} list={found} bones={<RowBones cells={[60, 20]} />} found={{ what: 'No model fits this search.', reset: () => { setText(''); setKind(''); } }} empty={null}>
          <div style={{ height: found.length * view.size, position: 'relative' }}>{found.slice(view.from, view.to).map((m, i) => <button key={m.name} type="button" role="option" aria-selected={chosen?.name === m.name} style={{ position: 'absolute', transform: `translateY(${(view.from + i) * view.size}px)`, height: view.size }} onClick={() => choose(m)} onDoubleClick={() => { if (!off) spawn(m); }}><CarFront aria-hidden /><span>{m.label}</span><small>{m.name}</small></button>)}</div>
        </States>
      </div>
      <div className="catalog-form"><p className="hint">{chosen ? 'It appears in front of you. The last one you spawned here is removed if nobody sits in it.' : 'Choose a model, or double-click it.'}</p><Button kind="main" icon={CarFront} busy={busy('car.spawn')} blocked={off ?? (chosen ? null : 'Choose a model first.')} onClick={() => spawn(chosen!)}>{chosen ? `Spawn ${chosen.label}` : 'Spawn'}</Button></div>
    </section>
  );
}

