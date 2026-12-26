import { CircleCheck, Hand, Inbox, MapPin, MessageSquareWarning, RotateCcw, Send, ShieldAlert, UserRound } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Confirm, RowBones, States, useClaim } from '../components/ask';
import { Blank, Button, Failed, Field, Plate, Segmented, Status } from '../components/ui';
import { useActs, useDesk, useMoments } from '../desk';
import { ago, dayTime, plural, span, time } from '../format';
import { PageHead } from '../layout/Frame';
import { afterSending, useApp, useLive } from '../state';
import type { ReportRow } from '../types';

type Filter = 'waiting' | 'mine' | 'all' | 'resolved';
const MIN = 60_000;
export const urgency = (wait: number) => (wait >= 10 * MIN ? 'late' : wait >= 5 * MIN ? 'soon' : '');
const QUICK = ['Hi, I am looking at your report now.', 'Please stay where you are, I am coming to you.', 'Can you tell me the server ID or name of the player?', 'Do you have a video or screenshot?', 'I have spoken to the player. Thank you for telling us.'];

export function ReportsPage() {
  const { place, go, now } = useApp();
  const live = useLive('reports', null);
  const [filter, setFilter] = useState<Filter>('all');
  const all = live.value ?? [];
  const pick = (f: Filter) => all.filter((r) => (f === 'resolved' ? r.status === 'resolved' : r.status !== 'resolved' && (f === 'all' || (f === 'mine' ? r.claimedByMe : r.status === 'open'))));
  const rows = useMemo(() => pick(filter).sort((a, b) => (filter === 'resolved' ? (b.closedAt ?? 0) - (a.closedAt ?? 0) : Number(a.status !== 'open') - Number(b.status !== 'open') || a.createdAt - b.createdAt)), [all, filter]);
  const [held, hold] = useState<number | null>(null);
  const chosen = place.report ?? (all.some((r) => r.id === held) ? held : rows[0]?.id ?? null);
  useEffect(() => { hold(chosen); }, [chosen]);
  const row = all.find((r) => r.id === chosen);
  useEffect(() => { if (!row || !place.report || rows.some((r) => r.id === row.id)) return; setFilter(row.status === 'resolved' ? 'resolved' : 'all'); }, [place.report, Boolean(row)]);
  const waiting = pick('waiting');
  const none = { waiting: ['Nobody is waiting', 'Every open report has been claimed.'], mine: ['You have no reports', 'Claim one from the list and it shows up here.'], all: ['No open reports', 'New reports appear here the moment they are sent, and you get a notification.'], resolved: ['Nothing resolved yet', 'Closed reports stay here, so you can look back or reopen them.'] }[filter] as [string, string];
  const n = (f: Filter) => (live.value ? { count: pick(f).length } : {});
  return (
    <div className="page">
      <PageHead title="Reports" note={live.value ? (waiting.length ? `${plural(waiting.length, 'report')} waiting` : 'Nobody is waiting') : undefined} />
      <div className="reports">
        <section className="queue" aria-label="Report queue">
          <div className="queue-head"><Segmented label="Show" value={filter} onChange={(f) => { setFilter(f); hold(null); if (place.report) go({ page: 'reports' }); }} options={[{ value: 'all', label: 'Open', ...n('all') }, { value: 'waiting', label: 'Waiting', ...n('waiting') }, { value: 'mine', label: 'Mine', ...n('mine') }, { value: 'resolved', label: 'Closed' }]} /></div>
          <div className="scroll">
            <States live={live} list={rows} bones={<RowBones cells={[90]} rows={6} tall />} empty={<Blank icon={filter === 'all' || filter === 'waiting' ? CircleCheck : Inbox} title={none[0]}>{none[1]}</Blank>}>
              <ul>{rows.map((r) => <li key={r.id}><QueueItem r={r} now={now} on={r.id === chosen} open={() => go({ page: 'reports', report: r.id })} /></li>)}</ul>
            </States>
          </div>
        </section>
        {chosen !== null ? <ReportView key={chosen} id={chosen} /> : live.value || live.error ? <section className="conversation wide"><Blank icon={MessageSquareWarning} title="No report is open">{live.error ? 'Reports appear here again as soon as the list loads.' : 'Choose another list on the left to read closed reports.'}</Blank></section> : <Bones />}
      </div>
    </div>
  );
}

const Bones = () => <><section className="conversation"><RowBones cells={[70]} rows={5} tall /></section><aside className="side"><RowBones cells={[90]} rows={6} /></aside></>;

function QueueItem({ r, now, on, open }: { r: ReportRow; now: number; on: boolean; open: () => void }) {
  const wait = now - r.createdAt;
  const level = r.status === 'open' ? urgency(wait) : '';
  return (
    <button type="button" className={`queue-item ${level}`} aria-current={on || undefined} onClick={open}>
      <span className="top"><strong>{r.category}</strong><time className="num">{r.status === 'resolved' ? (r.closedAt ? dayTime(r.closedAt, now) : '') : span(wait)}</time></span>
      <span className="text">{r.description}</span>
      <span className="by"><Plate id={r.reporter.id} off={r.reporter.id === null} /><span className="cut">{r.reporter.name}</span><span className="push">{r.claimedByMe ? 'Yours' : r.claimedBy ?? 'Not claimed'}</span></span>
      {r.status === 'open' && <i className="fuse" style={{ width: `${Math.min(100, (wait / (10 * MIN)) * 100)}%` }} aria-hidden />}
    </button>
  );
}

function ReportView({ id }: { id: number }) {
  const { run, busy, now, can } = useApp();
  const claim = useClaim();
  const { value: r, error, retry } = useLive('report', id);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [who, setWho] = useState<number | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const count = r?.messages.length ?? 0;
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [count]);
  if (error) return <section className="conversation wide"><Failed error={error} retry={retry} /></section>;
  if (!r) return <Bones />;

  const off = claim.blocked;
  const handle = can('reports.handle');
  const other = r.status === 'claimed' && !r.claimedByMe ? r.claimedBy : null;
  const people = [{ id: r.reporter.id, name: r.reporter.name, role: 'Sent this' }, ...r.involved.map((x) => ({ id: x.online ? x.id : null, name: x.name, role: 'Named in it' }))];
  const shown = people.find((p) => p.id !== null && p.id === who) ?? people.find((p) => p.id !== null) ?? null;
  const send = async () => {
    if (text.trim().length < 2) return setProblem('Write a longer message.');
    const answer = await run('report.reply', { id, text: text.trim() }, 'Sending', true);
    if (answer === true) { setText(afterSending(text)); setProblem(null); } else setProblem(answer);
  };
  return (
    <>
      <section className="conversation" aria-label={`Report ${id}`}>
        <header>
          <div><h2>{r.category}</h2><p><span>Report {id}</span><Status tone={r.status === 'open' ? 'warn' : r.status === 'claimed' ? 'accent' : 'ok'}>{r.status === 'open' ? `Waiting for ${span(now - r.createdAt)}` : r.status === 'claimed' ? (r.claimedByMe ? 'You are handling this' : `With ${r.claimedBy}`) : r.claimedBy ? `Closed by ${r.claimedBy}` : 'Closed'}</Status></p></div>
          {handle && <div className="row">
            {r.status === 'open' && <><Button icon={Hand} busy={busy('report.claim', id)} blocked={off} onClick={() => void claim.claim(id, null)}>Claim</Button>{claim.canGo && r.reporter.id !== null && <Button kind="main" icon={MapPin} busy={busy('report.claim', id)} blocked={off} onClick={() => void claim.claim(id, r.reporter.id)}>Claim and go</Button>}</>}
            {r.status === 'claimed' && <Button kind={r.claimedByMe ? 'main' : 'plain'} icon={CircleCheck} blocked={off} onClick={() => setResolving(true)}>Resolve</Button>}
            {r.status === 'resolved' && <Button icon={RotateCcw} busy={busy('report.reopen', id)} blocked={off} onClick={() => void run('report.reopen', { id }, `Reopening report ${id}`)}>Reopen</Button>}
          </div>}
        </header>
        {other && <div className="strip"><ShieldAlert aria-hidden /><p><strong>{other} is handling this.</strong> Talk to them before you step in, so the player does not get two answers.</p></div>}
        <div className="messages" tabIndex={0} aria-label="Conversation">
          <article className="first"><p className="who"><strong>{r.reporter.name}</strong> reported this {ago(r.createdAt, now)}</p><p>{r.description}</p>{r.involvedText && !r.involved.length && <p className="names">Players they named: {r.involvedText}</p>}</article>
          {r.messages.map((m) => (m.from === 'system' ? <p key={m.id} className="system">{m.text}{m.at !== null && <> <time>{time(m.at)}</time></>}</p>
            : <article key={m.id} className={m.from}><p className="who"><strong>{m.name}</strong>{m.at !== null && <time>{time(m.at)}</time>}</p><p>{m.text}</p></article>))}
          {r.resolution && <article className="resolution"><p className="who"><CircleCheck aria-hidden /><strong>What was done</strong></p><p>{r.resolution}</p></article>}
          <div ref={end} />
        </div>
        {handle && (r.status === 'resolved' ? <p className="closed">This report is closed. Reopen it to write again.</p> : (
          <div className="composer">
            <div className="chips" aria-label="Quick replies">{QUICK.map((q) => <button key={q} type="button" className="chip" onClick={() => { setText(text.trim() && !QUICK.includes(text) ? `${text.trimEnd()} ${q}` : q); setProblem(null); box.current?.focus(); }}>{q}</button>)}</div>
            <Field label={`Reply to ${r.reporter.name}`} error={problem} hint={r.reporter.id === null ? `${r.reporter.name} is not on the server and can read it with /myreports later.` : 'Enter sends, Shift+Enter starts a new line. It also appears in Discord.'}>
              {(fid, by) => <div className="composer-row"><textarea ref={box} id={fid} aria-describedby={by} rows={2} maxLength={400} value={text} onChange={(e) => { setText(e.target.value); setProblem(null); }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!off) void send(); } }} /><Button kind="main" icon={Send} busy={busy('report.reply', id)} blocked={off} onClick={() => void send()}>Send</Button></div>}
            </Field>
          </div>
        ))}
      </section>
      <aside className="side" aria-label="People in this report">
        <div className="faces">{people.map((p) => <button key={`${p.id}${p.name}`} type="button" aria-pressed={p === shown} aria-disabled={p.id === null ? true : undefined} data-tip={p.id === null ? 'Not on the server' : undefined} onClick={() => { if (p.id !== null) setWho(p.id); }}><Plate id={p.id} off={p.id === null} /><span><strong className="cut">{p.name}</strong><small>{p.id === null ? 'Has left' : p.role}</small></span></button>)}</div>
        {shown ? <PersonNow key={shown.id} id={shown.id!} /> : <Blank icon={UserRound} title="Nobody is here now">The people in this report have left the server.</Blank>}
      </aside>
      {resolving && <Confirm title={`Resolve report ${r.id}`} sub={`${r.category}, sent by ${r.reporter.name}`} result={<>{r.reporter.name} sees what you write, and the report closes in Discord too. You can reopen it later.</>} verb="Resolve report" icon={CircleCheck} reason="What was done" busy={busy('report.resolve', r.id)} send={(reason) => run('report.resolve', { id: r.id, text: reason }, `Closing report ${r.id}`)} onClose={() => setResolving(false)} />}
    </>
  );
}

function PersonNow({ id }: { id: number }) {
  const { can } = useApp();
  const { show } = useDesk();
  const live = useLive('player', id, undefined, can('players.view'));
  const p = live.value;
  const acts = useActs(p, (kind) => show(id, kind)).filter((a) => ['teleport', 'bring', 'return', 'spectate', 'message', 'heal', 'revive', 'freeze', 'warn'].includes(a.key));
  const moments = useMoments(p).filter((m) => m.kind !== 'session').slice(0, 4);
  const { now } = useApp();
  if (!can('players.view')) return null;
  if (live.error) return <Failed error={live.error} retry={live.retry} />;
  if (!p) return <RowBones cells={[90]} rows={6} />;
  return (
    <div className="person-now">
      <p className="dim cut">{p.character}{p.groups[0] ? `, ${p.groups[0].name}` : ''}</p>
      <dl className="pairs"><div><dt>Health</dt><dd className={`num ${p.dead || p.health < 35 ? 'bad' : ''}`}>{p.dead ? 'Down' : p.health}</dd></div><div><dt>Armour</dt><dd className="num">{p.armour}</dd></div><div><dt>Ping</dt><dd className="num">{p.leftAt ? '–' : p.ping}</dd></div><div><dt>Warnings</dt><dd className={`num ${p.warnings >= 2 ? 'warn' : ''}`}>{p.warnings}</dd></div></dl>
      <p className="where">{p.leftAt ? 'Has left the server' : `${p.driving ?? 'On foot'}, ${p.place}`}</p>
      <div className="mini-acts">{acts.map((a) => <button key={a.key} type="button" className={`act ${a.tone}`} aria-disabled={a.blocked || a.busy ? true : undefined} aria-busy={a.busy || undefined} aria-pressed={a.pressed || undefined} data-tip={a.blocked ?? undefined} onClick={() => { if (!a.blocked && !a.busy) a.run(); }}><a.icon aria-hidden /><span>{a.key === 'spectate' && a.pressed ? 'Stop' : a.label}</span></button>)}</div>
      <h3>Before this</h3>
      {moments.length ? <ul className="brief">{moments.map((m) => <li key={m.id} className={m.tone}><m.icon aria-hidden /><div><strong>{m.title}</strong>{m.text && <p className="cut">{m.text}</p>}<time>{ago(m.at, now)}</time></div></li>)}</ul> : <p className="dim">No notes, reports or punishments.</p>}
      <Button icon={UserRound} onClick={() => show(id)}>Open profile</Button>
    </div>
  );
}
