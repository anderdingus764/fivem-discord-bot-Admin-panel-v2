import { ArrowLeftRight, PanelTopOpen, UserSearch, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Blank, Button, Failed, IconButton, Plate, RankTag, Segmented, Toasts, Tooltips } from '../components/ui';
import { Accounts, Actions, Bag, Floating, Garage, LeftStrip, Roster, Sheet, Story, StoryBones, useDesk, useFacts, Vitals } from '../desk';
import { Corner, OffDuty } from '../layout/Frame';
import { setPrefs, usePrefs } from '../prefs';
import { useApp } from '../state';

function Nobody() {
  const { error, retry, players, openId, failed, show } = useDesk();
  if (error) return <Failed error={error} retry={retry} />;
  if (failed && openId !== null) return failed.reason === 'gone' ? <Blank icon={UserSearch} title="This player is not on the server" action={<Button onClick={() => show(null)}>Show somebody else</Button>}>They may have left before this page opened. Look under Punishments for people who left.</Blank> : <Failed error={failed} retry={retry} />;
  if (!players || openId !== null) return <div className="loading" role="status" aria-label="Loading"><div className="loading-head"><i /><span><i /><i /></span></div><StoryBones /></div>;
  return <Blank icon={UserSearch} title="Nobody is on the server">The next player who joins opens here.</Blank>;
}

export function Names() {
  const { target: t } = useDesk();
  const facts = useFacts();
  if (!t || !facts) return null;
  return (
    <div className="who-is">
      <Plate id={t.id < 0 ? null : t.id} large off={Boolean(t.leftAt)} />
      <div><h1><span className="cut" title={t.name}>{t.name}</span>{t.rank && <RankTag rank={t.rank} />}{t.frozen && <span className="flag accent">Frozen</span>}</h1><p><span className="cut">{t.character}</span><span className="dim cut">{facts.job}</span></p></div>
    </div>
  );
}
export function Readout({ only }: { only?: string[] }) {
  const f = useFacts();
  if (!f) return null;
  const all: [string, ReactNode, string?][] = [['Where', f.where], ['Vehicle', f.driving], ['Session', f.session], ['Played', f.played], ['Ping', f.ping, f.pingTone], ['Warnings', f.warnings, f.warnTone], ['State ID', f.stateId], ['First seen', f.firstSeen]];
  return <dl className="readout-list">{all.filter(([k]) => !only || only.includes(k)).map(([k, v, tone]) => <div key={k} className={k === 'Where' || k === 'Vehicle' ? 'wide' : ''}><dt>{k}</dt><dd className={`${tone ?? ''} ${typeof v === 'string' && /\d/.test(v) || typeof v === 'number' ? 'num' : ''}`} title={typeof v === 'string' ? v : undefined}>{v}</dd></div>)}</dl>;
}

function Divider() {
  const { list } = usePrefs();
  const set = (px: number) => { const rem = parseFloat(getComputedStyle(document.documentElement).fontSize); const most = document.querySelector('.panel')!.clientWidth * 0.42 / rem; setPrefs({ list: Math.round(Math.max(24, Math.min(most, px / rem)) * 4) / 4 }); };
  const width = () => document.querySelector<HTMLElement>('.roster')!.offsetWidth;
  return <div className="divider" role="separator" aria-orientation="vertical" aria-label="Width of the list" tabIndex={0} aria-valuenow={Math.round(list)} data-tip="Drag to resize. Double-click for the standard."
    onDoubleClick={() => setPrefs({ list: 0 })}
    onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0; if (d) { e.preventDefault(); set(width() + d); } }}
    onPointerDown={(e) => { const from = document.querySelector('.roster')!.getBoundingClientRect().left; const el = e.currentTarget; el.setPointerCapture(e.pointerId); const move = (m: PointerEvent) => set(m.clientX - from); const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); }; el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); }} />;
}

export function PlayersPage() {
  const { can } = useApp();
  const { target } = useDesk();
  const { list } = usePrefs();
  const shape = !list ? '' : list < 27 ? 'thin thinner' : list < 33 ? 'thin' : 'wide';
  const side = target ? (can('inventory.view') && target.id > 0) || can('vehicles.use') || can('players.identifiers') : false;
  return (
    <div className={`players-page ${shape}`} style={list ? { gridTemplateColumns: `${list}rem auto minmax(0, 1fr)` } : undefined}>
      <Roster /><Divider />
      <section className="cmd-main" aria-label="Player">
        <header className="cmd-head">{target ? <Names /> : <span className="grow" />}<Corner /></header>
        <OffDuty />
        {!target ? <Nobody /> : <>
          <LeftStrip />
          <div className="cmd-facts"><Vitals /><Readout /></div>
          <Actions look="row" />
          <div className={`cmd-body ${side ? '' : 'alone'}`}><div className="cmd-story"><Sheet /><Story /></div>{side && <div className="cmd-side"><Bag /><Garage /><Accounts /></div>}</div>
        </>}
      </section>
    </div>
  );
}

export function PopOut({ keys, cursor, back, shut }: { keys: { panel: string; pop: string }; cursor: boolean; back: () => void; shut: () => void }) {
  const { can } = useApp();
  const { target } = useDesk();
  const { popSide } = usePrefs();
  const [view, setView] = useState<'story' | 'items' | 'details'>('story');
  const views = [{ value: 'story' as const, label: 'Timeline' }, ...(can('inventory.view') ? [{ value: 'items' as const, label: 'Items' }] : []), { value: 'details' as const, label: 'Details' }];
  const shown = views.some((v) => v.value === view) ? view : 'story';
  return (
    <div className={`panel popped on-${popSide} ${cursor ? 'cursor' : ''}`}>
      <section className="dock" aria-label="Player beside the game">
        <header className="dock-head"><span><kbd>{keys.pop}</kbd> {cursor ? 'plays on' : 'gives you the mouse'}</span><span className="grow" /><IconButton icon={ArrowLeftRight} label="Other side" onClick={() => setPrefs({ popSide: popSide === 'left' ? 'right' : 'left' })} /><IconButton icon={PanelTopOpen} label="Open the full panel" keys={keys.panel} onClick={back} /><IconButton icon={X} label="Close" onClick={shut} /></header>
        {!target ? <Nobody /> : <>
          <Names /><LeftStrip />
          <div className="dock-facts"><Vitals /><Readout only={['Where', 'Vehicle', 'Session', 'Ping', 'Warnings']} /></div>
          {cursor && <Actions look="hotbar" />}
          <Sheet />
          <div className="dock-views"><Segmented label="Show" value={shown} options={views} onChange={setView} /></div>
          <div className="dock-body">{shown === 'story' ? <Story compact /> : shown === 'items' ? <Bag /> : <><Readout only={['Played', 'State ID', 'First seen']} /><Garage /><Accounts /></>}</div>
        </>}
      </section>
      <Floating /><Toasts /><Tooltips />
    </div>
  );
}
