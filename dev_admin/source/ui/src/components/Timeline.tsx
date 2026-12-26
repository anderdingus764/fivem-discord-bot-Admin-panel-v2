import { ChartLine, Table2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { time } from '../format';
import type { Dashboard, Mark } from '../types';
import { IconButton } from './ui';

const MIN = 60_000;
const HOUR = 60 * MIN;
const LANES: { kind: Mark['kind']; label: string }[] = [{ kind: 'report', label: 'Reports' }, { kind: 'punishment', label: 'Punishments' }];

export function Timeline({ data, slots, showPunishments, openReport, openPlayers }: { data: Pick<Dashboard, 'history' | 'marks'>; slots: number; showPunishments: boolean; openReport: (id: number) => void; openPlayers: (() => void) | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0, rem: 16 });
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) });
    update();
    const watch = new ResizeObserver(update);
    watch.observe(el);
    return () => watch.disconnect();
  }, [table]);

  const { history } = data;
  const lanes = LANES.filter((l) => l.kind !== 'punishment' || showPunishments);
  const { w, h, rem } = size;
  const laneH = 1.65 * rem;
  const left = 6.2 * rem, right = 1 * rem, top = 1.1 * rem;
  const bottom = h - 1.6 * rem - lanes.length * laneH;
  const from = history[0]?.at ?? 0, to = history.at(-1)?.at ?? 1;
  const marks = data.marks.filter((m) => m.at >= from);
  const title = to - from < 11 * HOUR && history.length > 1 ? `Players since ${time(from)}` : 'Players in the last 12 hours';
  const max = Math.max(slots, ...history.map((p) => p.players));
  const step = max <= 20 ? 5 : max <= 60 ? 12 : max <= 120 ? 30 : 50;
  const x = (t: number) => left + Math.max(0, Math.min(1, (t - from) / Math.max(1, to - from))) * (w - left - right);
  const y = (n: number) => bottom - (n / (max * 1.04)) * (bottom - top);
  const line = history.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)},${y(p.players).toFixed(1)}`).join('');
  const hours: number[] = [];
  const every = w < 34 * rem ? 3 : 2;
  const short = [2 * MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN].find((s) => (to - from) / s <= (every === 3 ? 5 : 8));
  const tick = short ?? HOUR;
  for (let t = Math.ceil(from / tick) * tick; t <= to; t += tick) if ((short || new Date(t).getHours() % every === 0) && x(t) < w - 2 * rem) hours.push(t);
  const levels = Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step).filter((n) => n < slots * 0.95 || n === 0);
  const peak = history.reduce((a, b) => (b.players > a.players ? b : a), history[0] ?? { at: 0, players: 0 });
  const here = at === null ? null : history[at] ?? null;
  const near = here ? marks.filter((m) => Math.abs(m.at - here.at) <= 5 * 60_000 && (m.kind !== 'punishment' || showPunishments)) : [];
  const restarts = marks.filter((m) => m.kind === 'restart');

  const keys = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d || !history.length) return;
    e.preventDefault();
    setAt((v) => Math.max(0, Math.min(history.length - 1, (v ?? history.length - 1) + d)));
  };

  return (
    <figure className="timeline">
      <figcaption>
        {openPlayers ? <button type="button" className="chart-title" onClick={openPlayers}><h2>{title}</h2></button> : <h2>{title}</h2>}
        <p>{history.length > 1 ? `Peak ${peak.players} at ${time(peak.at)}` : 'The line grows as players come and go'}</p>
        <IconButton icon={table ? ChartLine : Table2} label={table ? 'Show as chart' : 'Show as table'} onClick={() => setTable((v) => !v)} />
      </figcaption>
      {table ? (
        <div className="timeline-table" tabIndex={0}><table><thead><tr><th>Time</th><th>Players</th><th>What happened</th></tr></thead>
          <tbody>{history.filter((p, i) => i % 3 === 0 || i === history.length - 1).reverse().map((p) => <tr key={p.at}><td>{time(p.at)}</td><td>{p.players}</td><td>{marks.filter((m) => m.at > p.at - 30 * 60_000 && m.at <= p.at && (m.kind !== 'punishment' || showPunishments)).map((m) => m.text).join(', ')}</td></tr>)}</tbody></table></div>
      ) : (
        <div ref={box} className="plot" tabIndex={0} role="img" aria-label={`Player count, now ${history.at(-1)?.players ?? 0}, highest ${peak.players} at ${time(peak.at)}. Use the arrow keys to read values.`} onKeyDown={keys} onBlur={() => setAt(null)}
          onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const t = from + ((e.clientX - r.left - left) / (w - left - right)) * (to - from); if (e.clientX - r.left < left - 6) return setAt(null); setAt(history.length ? history.reduce((best, p, i) => (Math.abs(p.at - t) < Math.abs(history[best]!.at - t) ? i : best), 0) : null); }} onMouseLeave={() => setAt(null)}>
          {w > 0 && h > 0 && (
            <svg width={w} height={h} aria-hidden>
              {levels.map((n) => <g key={n}><line className="grid" x1={left} x2={w - right} y1={y(n)} y2={y(n)} /><text className="scale" x={left - 0.6 * rem} y={y(n)} dy=".32em" textAnchor="end">{n}</text></g>)}
              <line className="limit" x1={left} x2={w - right} y1={y(slots)} y2={y(slots)} /><text className="scale" x={left - 0.6 * rem} y={y(slots)} dy=".32em" textAnchor="end">{slots} slots</text>
              {hours.map((t) => <text key={t} className="scale" x={x(t)} y={h - 0.35 * rem} textAnchor="middle">{time(t)}</text>)}
              {restarts.map((m, k) => <g key={k}><line className="restart" x1={x(m.at)} x2={x(m.at)} y1={top - 0.85 * rem} y2={h - 1.6 * rem} /><text className="scale" x={x(m.at) + 0.45 * rem} y={top - 0.15 * rem}>{m.text}</text></g>)}
              {history.length > 1 && <><path className="area" d={`${line}L${x(to)},${bottom}L${x(from)},${bottom}Z`} /><path className="line" d={line} /><circle className="end" cx={x(to)} cy={y(history.at(-1)!.players)} r={0.28 * rem} /></>}
              {lanes.map((l, i) => { const cy = bottom + (i + 0.5) * laneH + 0.15 * rem; return (
                <g key={l.kind}><line className="grid" x1={left} x2={w - right} y1={cy} y2={cy} /><text className="scale lane" x={left - 0.6 * rem} y={cy} dy=".32em" textAnchor="end">{l.label}</text>
                  {marks.filter((m) => m.kind === l.kind).map((m, k) => (l.kind === 'report'
                    ? <circle key={k} className="mark" cx={x(m.at)} cy={cy} r={0.3 * rem} />
                    : <rect key={k} className="mark" x={x(m.at) - 0.26 * rem} y={cy - 0.26 * rem} width={0.52 * rem} height={0.52 * rem} transform={`rotate(45 ${x(m.at)} ${cy})`} />))}
                </g>); })}
              {here && <g><line className="cross" x1={x(here.at)} x2={x(here.at)} y1={top} y2={h - 1.6 * rem} /><circle className="end" cx={x(here.at)} cy={y(here.players)} r={0.28 * rem} /></g>}
            </svg>
          )}
          {w > 0 && marks.filter((m) => m.kind === 'report' && m.report).map((m) => <button key={m.report} type="button" className="mark-hit" tabIndex={-1} aria-label={`Open ${m.text}`} style={{ left: x(m.at), top: bottom + 0.5 * laneH + 0.15 * rem }} onClick={() => openReport(m.report!)} />)}
          {here && <div className="readout" style={{ left: Math.min(x(here.at) + 0.8 * rem, w - 14.5 * rem), top }}><strong className="num">{here.players}</strong> {here.players === 1 ? 'player' : 'players'} at {time(here.at)}{near.map((m, k) => <p key={k}>{m.text}</p>)}</div>}
        </div>
      )}
    </figure>
  );
}
