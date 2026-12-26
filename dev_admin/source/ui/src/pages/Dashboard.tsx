import { ArrowRight, CircleCheck, Hand, MapPin, MoonStar, ScrollText, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { RowBones, useClaim } from '../components/ask';
import { Timeline } from '../components/Timeline';
import { Blank, Button, Failed, RankTag } from '../components/ui';
import { useDesk } from '../desk';
import { clock, plural, rankName, span, time } from '../format';
import { PageHead, PAGES } from '../layout/Frame';
import { useApp, useLive } from '../state';
import type { Attention, Dashboard } from '../types';
import { urgency } from './Reports';

const look = (n: number, also = '') => `${plural(n, 'player')} ${also}${n === 1 ? 'needs' : 'need'} a look.`;
function headline(d: Dashboard, now: number): [string, string] {
  const waiting = d.attention.filter((a) => a.report);
  const people = d.attention.filter((a) => a.player && !a.report);
  const other = d.attention.find((a) => !a.player && !a.report);
  if (waiting.length) return [waiting.length === 1 ? 'One report is waiting' : `${waiting.length} reports are waiting`, d.oldestOpen ? `The oldest has waited ${span(now - d.oldestOpen)}.${people.length ? ` ${look(people.length, 'also ')}` : ''}` : ''];
  if (other) return [other.title, people.length ? `${other.detail}. ${look(people.length, 'also ')}` : `${other.detail}.`];
  if (people.length) return ['No report is waiting', look(people.length)];
  return ['Everything is calm', 'No waiting reports, and nobody with repeated warnings is online.'];
}

export function DashboardPage() {
  const { session, go, now, can } = useApp();
  const { show } = useDesk();
  const live = useLive('dashboard', null);
  const d = live.value;
  const { server } = session;
  if (live.error) return <div className="page"><PageHead title="Dashboard" /><Failed error={live.error} retry={live.retry} /></div>;
  const [big, small] = d ? headline(d, now) : ['', ''];
  const late = d?.oldestOpen ? urgency(now - d.oldestOpen) : '';
  const Fact = ({ label, value, note, to }: { label: string; value: ReactNode; note: string; to: (() => void) | null }) => { const body = <><span>{label}</span><strong className="num">{value}</strong><small>{note}</small></>; return to ? <button type="button" className="fact" onClick={to}>{body}</button> : <div className="fact">{body}</div>; };
  return (
    <div className="page">
      <PageHead title="Dashboard" note={server.name} />
      <div className="dash">
        <div className="dash-col">
        <section className="dash-now" aria-label="Needs attention">
          <header className={late}>{d ? <><h2>{big}</h2><p>{small}</p></> : <div className="big-bones"><i /><i /></div>}</header>
          <div className="scroll">
            {!d ? <RowBones cells={[8, 58, 16]} rows={4} tall /> : !d.attention.length ? <Blank icon={CircleCheck} title="Nothing needs you" action={can('players.view') ? <Button onClick={() => go({ page: 'players' })}>Look at the players</Button> : null}>New reports land here at the moment they are sent.</Blank> : <ul className="attention">{d.attention.map((a) => <Item key={a.id} a={a} open={(id) => show(id)} />)}</ul>}
          </div>
        </section>
        <section className="dash-log" aria-label="Latest staff actions">
          {!d || d.actions ? <>
            <header className="part-head"><h2>Latest staff actions</h2>{d && can('logs.view') && <button type="button" className="more" onClick={() => go({ page: 'logs' })}>All logs<ArrowRight aria-hidden /></button>}</header>
            <div className="scroll">{!d ? <RowBones cells={[8, 70]} rows={6} /> : !d.actions!.length ? <Blank icon={ScrollText} title="No staff actions yet">Everything staff do is written down and shown here.</Blank> : (
              <ol className="feed">{d.actions!.map((a) => <li key={a.id}><time className="num">{time(a.at)}</time><i className={`pip ${a.tone}`} aria-hidden /><p><strong>{a.by}</strong> {a.action} {a.target && (a.targetId && can('players.view') ? <button type="button" className="link" onClick={() => show(a.targetId!)}>{a.target}</button> : <strong>{a.target}</strong>)}{a.reason && <span className="dim">{a.reason}</span>}</p></li>)}</ol>)}</div>
          </> : <>
            <header className="part-head"><h2>Open reports</h2><button type="button" className="more" onClick={() => go({ page: 'reports' })}>All reports<ArrowRight aria-hidden /></button></header>
            <div className="scroll">{!d.reports.length ? <Blank icon={CircleCheck} title="No open reports">New reports appear here as they come in.</Blank> : <ul className="crew">{d.reports.map((r) => <li key={r.id}><button type="button" onClick={() => go({ page: 'reports', report: r.id })}><span><strong className="cut">{r.category}</strong><small className="cut">{r.description}</small></span><time className="num">{span(now - r.createdAt)}</time></button></li>)}</ul>}</div>
          </>}
        </section>
        </div>
        <div className="dash-col">
        <section className="dash-side" aria-label="The server">
          <div className="fact-row">
            <Fact label="Players" value={<>{server.online}<i> of {server.slots}</i></>} note={server.online >= server.slots ? 'The server is full' : `${server.slots - server.online} slots free`} to={can('players.view') ? () => go({ page: 'players' }) : null} />
            <Fact label="On duty" value={d ? d.onDuty : <i className="bone" />} note={d?.staff ? `${d.staff.filter((s) => s.idle).length} idle` : 'Staff right now'} to={can('staff.view') ? () => go({ page: 'staff' }) : null} />
            <Fact label="Running for" value={span(now - server.startedAt)} note={`Since ${time(server.startedAt)}`} to={can('resources.view') ? () => go({ page: 'resources' }) : null} />
          </div>
          <div className="dash-chart">{d ? <Timeline data={d} slots={server.slots} showPunishments={can('logs.view')} openReport={(id) => go({ page: 'reports', report: id })} openPlayers={can('players.view') ? () => go({ page: 'players' }) : null} /> : <div className="chart-bones" role="status" aria-label="Loading"><i /><i /></div>}</div>
        </section>
        <section className="dash-crew" aria-label="Staff on duty">
          <header className="part-head"><h2>On duty now</h2>{can('staff.view') && <button type="button" className="more" onClick={() => go({ page: 'staff' })}>Hours<ArrowRight aria-hidden /></button>}</header>
          <div className="scroll">
            {!d ? <RowBones cells={[45, 30]} rows={4} /> : !d.staff ? <p className="none">{plural(d.onDuty, 'staff member')} on duty. Names are visible from Senior Admin.</p> : !d.staff.length ? <Blank icon={ShieldCheck} title="Nobody is on duty">Staff are clocked on when their character loads.</Blank> : (
              <ul className="crew">{d.staff.map((s) => <li key={s.name}><div><span><strong className="cut">{s.name}</strong><RankTag rank={s.rank} /></span>{s.idle && <span className="idle" data-tip={`${rankName[s.rank]} without input for 15 minutes or more`}><MoonStar aria-hidden />Idle</span>}<time className="num">{clock(now - s.since)}</time></div></li>)}</ul>)}
          </div>
        </section>
        </div>
      </div>
    </div>
  );
}

function Item({ a, open }: { a: Attention; open: (id: number) => void }) {
  const { go, now, can } = useApp();
  const c = useClaim();
  const wait = a.since ? now - a.since : null;
  const page = PAGES.find((p) => p.id === a.page && p.needs.some(can))?.id;
  return (
    <li className={a.report && wait !== null ? urgency(wait) : ''}>
      {wait !== null ? <span className="wait num" aria-label={`Waiting ${span(wait)}`}><b>{wait < 60_000 ? '<1' : wait < 6_000_000 ? Math.floor(wait / 60_000) : Math.floor(wait / 3_600_000)}</b>{wait < 6_000_000 ? 'min' : 'h'}</span> : <i className={`pip ${a.tone}`} aria-hidden />}
      <div><strong>{a.title}</strong><p>{a.detail}</p></div>
      {a.report ? <>
        {a.claimable && can('reports.handle') && <Button kind="main" icon={c.canGo && a.player ? MapPin : Hand} busy={c.working(a.report)} blocked={c.blocked} onClick={() => void c.claim(a.report!, a.player ?? null)}>{c.canGo && a.player ? 'Claim and go' : 'Claim'}</Button>}
        <Button onClick={() => go({ page: 'reports', report: a.report! })}>Read</Button>
      </> : a.player && can('players.view') ? <Button onClick={() => open(a.player!)}>Open profile</Button> : page ? <Button onClick={() => go({ page })}>Look at it</Button> : null}
    </li>
  );
}
