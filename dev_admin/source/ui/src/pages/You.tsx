import { Contact, Copy, Crosshair, EyeOff, Gauge, MapPinned, Move3d, RotateCcw, ScanSearch, Shield, Volume2, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { usePlayerActions } from '../components/actions';
import { Button, Keys, Segmented } from '../components/ui';
import { HOTKEYS } from '../desk';
import { PageHead } from '../layout/Frame';
import { ACCENTS, setPrefs, sound, STANDARD, usePrefs, type Prefs } from '../prefs';
import { useApp, useLive } from '../state';
import type { Permission, Spot, Tool } from '../types';

const TOOLS: { id: Tool; name: string; about: string; icon: LucideIcon; needs: Permission; risky?: boolean }[] = [
  { id: 'noclip', name: 'Noclip', about: 'Fly through everything. Nobody sees you while it is on.', icon: Move3d, needs: 'staff.noclip', risky: true },
  { id: 'invisible', name: 'Invisible', about: 'Other players cannot see you. Staff still see your name.', icon: EyeOff, needs: 'staff.invisible', risky: true },
  { id: 'godmode', name: 'God mode', about: 'Nothing can hurt you.', icon: Shield, needs: 'staff.godmode', risky: true },
  { id: 'names', name: 'Player names', about: 'Names and server IDs above people nearby.', icon: Contact, needs: 'staff.names' },
  { id: 'blips', name: 'Players on the map', about: 'Everybody who is close enough for your game to know them.', icon: MapPinned, needs: 'staff.blips' },
  { id: 'coords', name: 'Coordinates', about: 'Your position on screen while you play.', icon: Crosshair, needs: 'staff.coordinates' },
  { id: 'inspect', name: 'Inspector', about: 'Point at something to see what it is.', icon: ScanSearch, needs: 'staff.inspect' },
];

const FLY = [['W A S D', 'Move'], ['Space', 'Up'], ['Ctrl', 'Down'], ['Shift', 'Faster'], ['Mouse wheel', 'Change the speed']] as const;
const PARTS: { title: string; ids: Tool[] }[] = [{ title: 'Flying', ids: ['noclip'] }, { title: 'Protection', ids: ['invisible', 'godmode'] }, { title: 'What you see', ids: ['names', 'blips', 'coords', 'inspect'] }];

export function ToolsPage() {
  const { can, run, busy, session } = useApp();
  const off = session.duty.on ? null : 'You are off duty. Clock on first.';
  const on = new Set(session.tools.on);
  const shown = TOOLS.filter((t) => can(t.needs));
  const running = shown.filter((t) => on.has(t.id));
  const spots = can('staff.coordinates') || can('staff.inspect');
  return (
    <div className="page">
      <PageHead title="My tools" note={running.length ? `${running.map((t) => t.name).join(', ')} on` : 'Nothing is on'}>{running.length > 0 && <Button blocked={off} onClick={() => { for (const t of running) void run('tool.set', { tool: t.id, on: false }, `Turning ${t.name.toLowerCase()} off`, true); }}>Turn everything off</Button>}</PageHead>
      <div className="tools-page scroll">
        <section className="switches" aria-label="Tools">
          {PARTS.map((part) => ({ ...part, tools: shown.filter((t) => part.ids.includes(t.id)) })).filter((part) => part.tools.length).map((part) => <div key={part.title} role="group" aria-label={part.title}><h2>{part.title}</h2>{part.tools.map((t) => { const live = on.has(t.id); const work = busy('tool.set', t.id); return (
            <button key={t.id} type="button" role="switch" aria-checked={live} aria-busy={work || undefined} aria-disabled={off ? true : undefined} data-tip={off ?? undefined} className={t.risky ? 'risky' : ''} onClick={() => { if (!off && !work) void run('tool.set', { tool: t.id, on: !live }, live ? `Turning ${t.name.toLowerCase()} off` : `Turning ${t.name.toLowerCase()} on`); }}>
              <t.icon aria-hidden /><span><strong>{t.name}</strong><small>{t.about}</small></span><i className="knob" aria-hidden />
            </button>); })}
          {part.ids[0] === 'noclip' && <div className="speed"><Gauge aria-hidden /><span><strong>Noclip speed</strong><small>Stays until you change it.</small></span><Segmented label="Noclip speed" blocked={off} value={String(session.tools.speed)} onChange={(v) => void run('tool.speed', { speed: Number(v) }, 'Changing the speed', true)} options={['1', '2', '3', '4', '5'].map((v) => ({ value: v, label: v }))} /></div>}
          {part.ids[0] === 'noclip' && <dl className="fly" aria-label="Keys while flying">{FLY.map(([k, what]) => <div key={k}><dt><Keys>{k}</Keys></dt><dd>{what}</dd></div>)}</dl>}</div>)}
        </section>
        {spots && <SpotCard coords={can('staff.coordinates')} inspect={can('staff.inspect')} />}
      </div>
    </div>
  );
}

function SpotCard({ coords, inspect }: { coords: boolean; inspect: boolean }) {
  const { value: s, error } = useLive('spot', null);
  const [copied, setCopied] = useState<string | null>(null);
  const f = (n: number) => n.toFixed(2);
  const forms = (p: Spot): [string, string][] => [['vector3', `vector3(${f(p.x)}, ${f(p.y)}, ${f(p.z)})`], ['vector4', `vector4(${f(p.x)}, ${f(p.y)}, ${f(p.z)}, ${f(p.heading)})`], ['JSON', `{"x":${f(p.x)},"y":${f(p.y)},"z":${f(p.z)},"h":${f(p.heading)}}`]];
  const copy = (name: string, text: string) => {
    const box = document.createElement('textarea'); box.value = text; box.className = 'off-screen'; document.body.append(box); box.select();
    const done = document.execCommand('copy'); box.remove(); setCopied(done ? name : null); if (done) setTimeout(() => setCopied(null), 1600);
  };
  return (
    <section className="spot" aria-label="Where you are">
      {coords && <><header className="part-head"><h2>Where you are</h2></header>
        <dl className="xyz">{(['x', 'y', 'z', 'heading'] as const).map((k) => <div key={k}><dt>{k === 'heading' ? 'Heading' : k.toUpperCase()}</dt><dd className="num">{s ? f(s[k]) : error ? '–' : <i className="bone" />}</dd></div>)}</dl>
        <ul className="copies">{s && forms(s).map(([name, text]) => <li key={name}><code className="cut">{text}</code><Button icon={Copy} onClick={() => copy(name, text)}>{copied === name ? 'Copied' : 'Copy'}</Button></li>)}</ul></>}
      {inspect && <><header className="part-head"><h2>In front of you</h2></header>
        {s?.entity ? <dl className="pairs"><div><dt>What</dt><dd>{s.entity.kind}</dd></div><div><dt>Model</dt><dd>{s.entity.model}</dd></div><div><dt>Distance</dt><dd className="num">{s.entity.distance.toFixed(1)} m</dd></div><div><dt>Network ID</dt><dd className="num">{s.entity.net ?? 'Not networked'}</dd></div><div><dt>Controlled by</dt><dd>{s.entity.owner ?? 'Nobody'}</dd></div></dl> : <p className="none">{s ? 'You are not looking at anything within 30 metres.' : error ? error.message : 'Looking.'}</p>}</>}
    </section>
  );
}

const Line = ({ name, about, children }: { name: string; about: string; children: ReactNode }) => <div className="line"><div><strong>{name}</strong><p>{about}</p></div><div className="control">{children}</div></div>;
const Switch = ({ on, label, set }: { on: boolean; label: string; set: (v: boolean) => void }) => <button type="button" role="switch" aria-checked={on} aria-label={label} className="toggle" onClick={() => set(!on)}><i className="knob" aria-hidden /></button>;

const ORDER = '1234567890BNGP';
export function SettingsPage() {
  const p = usePrefs();
  const { can, keys: own } = useApp();
  const acts = usePlayerActions({ id: 1, name: '', character: '', rank: null }, () => {});
  const keys = [...acts.map((a) => [HOTKEYS[a.key]!, a.key === 'teleport' ? 'Go to the player' : a.label] as [string, string]), ...(can('players.notes') ? [['N', 'Write a note'] as [string, string]] : []), ...(can('inventory.modify') ? [['G', 'Give an item'] as [string, string]] : []), ['P', 'Pop the profile out'] as [string, string]].sort(([a], [b]) => ORDER.indexOf(a!) - ORDER.indexOf(b!));
  return (
    <div className="page">
      <PageHead title="Settings" note="Saved on this computer, only for you."><Button icon={RotateCcw} onClick={() => { const { recent, page } = p; setPrefs({ ...STANDARD, recent, page }); }}>Reset everything</Button></PageHead>
      <div className="settings scroll">
        <section aria-label="Look"><h2>Look</h2>
          <Line name="Accent" about="The one color for what is selected or active."><div className="swatches" role="radiogroup" aria-label="Accent">{(Object.keys(ACCENTS) as Prefs['accent'][]).map((k) => <button key={k} type="button" role="radio" aria-checked={p.accent === k} aria-label={ACCENTS[k][0]} data-tip={ACCENTS[k][0]} onClick={() => setPrefs({ accent: k })}><i style={{ background: `rgb(${ACCENTS[k][1]})` }} /></button>)}</div></Line>
          <Line name="Text size" about="Everything grows with it, as far as your screen has room."><Segmented label="Text size" value={String(p.scale)} onChange={(v) => setPrefs({ scale: Number(v) })} options={[{ value: '0.9', label: 'Small' }, { value: '1', label: 'Normal' }, { value: '1.1', label: 'Large' }, { value: '1.2', label: 'Largest' }]} /></Line>
          <Line name="Panel size" about="How much of the game it covers."><Segmented label="Panel size" value={p.size} onChange={(size) => setPrefs({ size })} options={[{ value: 'full', label: 'Full' }, { value: 'medium', label: 'Medium' }, { value: 'small', label: 'Small' }]} /></Line>
          <Line name="Rows" about="More air between the lines, or more lines."><Segmented label="Rows" value={p.roomy ? 'roomy' : 'dense'} onChange={(v) => setPrefs({ roomy: v === 'roomy' })} options={[{ value: 'dense', label: 'Dense' }, { value: 'roomy', label: 'Roomy' }]} /></Line>
          <Line name="See-through" about="Lets the game shine through the panel."><Segmented label="See-through" value={String(p.solid)} onChange={(v) => setPrefs({ solid: Number(v) })} options={[{ value: '1', label: 'Solid' }, { value: '0.94', label: 'A little' }, { value: '0.88', label: 'More' }]} /></Line>
          <Line name="Less motion" about="Panels and lists appear without moving."><Switch label="Less motion" on={p.calm} set={(calm) => setPrefs({ calm })} /></Line>
        </section>
        <section aria-label="Alerts"><h2>Alerts</h2>
          <Line name="New reports" about="A short message on screen while the panel is closed."><Switch label="New reports" on={p.alerts} set={(alerts) => setPrefs({ alerts })} /></Line>
          <Line name="Quiet sounds" about="A soft tone when something worked, failed or came in."><div className="row">{p.sounds && <Button icon={Volume2} onClick={() => sound('ok')}>Listen</Button>}<Switch label="Quiet sounds" on={p.sounds} set={(sounds) => setPrefs({ sounds })} /></div></Line>
          <h2>Player list</h2>
          <Line name="Pinned actions" about="Up to four, on every row. Right-click an action to change them faster."><div className="chips">{acts.filter((a) => a.key !== 'return').sort((a, b) => ORDER.indexOf(HOTKEYS[a.key]!) - ORDER.indexOf(HOTKEYS[b.key]!)).map((a) => { const on = p.pinned.includes(a.key); return <button key={a.key} type="button" className="chip" aria-pressed={on} aria-disabled={!on && p.pinned.length >= 4 ? true : undefined} data-tip={!on && p.pinned.length >= 4 ? 'Four fit. Remove one first.' : undefined} onClick={() => { if (on) setPrefs({ pinned: p.pinned.filter((k) => k !== a.key) }); else if (p.pinned.length < 4) setPrefs({ pinned: [...p.pinned, a.key] }); }}>{a.label}</button>; })}</div></Line>
          <Line name="Pop-out side" about="Where the profile stays while you play."><Segmented label="Pop-out side" value={p.popSide} onChange={(popSide) => setPrefs({ popSide })} options={[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]} /></Line>
        </section>
        <section aria-label="Keys"><h2>Keys</h2>
          <dl className="keys"><div><dt><Keys>{own.panel}</Keys></dt><dd>Open or close the panel</dd></div><div><dt><Keys>{own.pop}</Keys></dt><dd>Use the pop-out while playing</dd></div>{can('reports.handle') && <div><dt><Keys>{own.claim}</Keys></dt><dd>Claim the report that just came in</dd></div>}<div><dt><Keys>Ctrl K</Keys></dt><dd>Find a player, page or action</dd></div><div><dt><Keys>/</Keys></dt><dd>Search this page</dd></div><div><dt><Keys>Esc</Keys></dt><dd>Close the top layer, then the panel</dd></div></dl>
          <h3>With a player open</h3>
          <dl className="keys">{keys.map(([k, what]) => <div key={k}><dt><Keys>{k}</Keys></dt><dd>{what}</dd></div>)}</dl>
          <p className="hint">Change the F keys in the game: Settings, Key Bindings, FiveM.</p>
        </section>
      </div>
    </div>
  );
}
