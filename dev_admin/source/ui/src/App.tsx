import { CircleAlert, Lock } from 'lucide-react';
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Blank, Button, Failed } from './components/ui';
import { DeskProvider } from './desk';
import { rankName } from './format';
import type { Alert, FromGame, Host, Mode, OnScreen } from './host';
import { Frame, PageHead, pageInfo, PAGES } from './layout/Frame';
import { Overlays } from './overlays';
import { DashboardPage } from './pages/Dashboard';
import { InventoryPage, PunishmentsPage, VehiclesPage } from './pages/Moderate';
import { PlayersPage, PopOut } from './pages/Players';
import { ReportsPage } from './pages/Reports';
import { LogsPage, ResourcesPage, StaffPage, WorldPage } from './pages/Server';
import { SettingsPage, ToolsPage } from './pages/You';
import { ACCENTS, getPrefs, sound, usePrefs } from './prefs';
import { AppProvider, closeTopLayer, useApp, useLive, type PageId, type Place } from './state';
import type { Session } from './types';

const STEPS = [11, 12, 13, 14, 16, 17, 18, 19, 22, 26];
const between = (px: number, low: number, high: number) => (px > low && px < high ? (px - low < (high - low) * .42 ? low : high) : px);
export const crisp = (px: number) => between(between(px, 12, 13.5), 18, 19.5);

export function useScale(choice: number): void {
  useEffect(() => {
    const set = () => {
      const byHeight = Math.pow(innerHeight / 1080, 0.72);
      const byWidth = Math.pow(innerWidth / 1920, 0.72);
      const wish = 16 * Math.max(0.84, Math.min(2.4, Math.min(byHeight, byWidth * 1.08))) * choice;
      const room = Math.max(12.5, Math.min(innerWidth / 90, innerHeight / 50));
      const root = Math.round(Math.min(wish, room) * 100) / 100;
      const { style } = document.documentElement;
      style.fontSize = `${root}px`;
      for (const step of STEPS) style.setProperty(`--f${step}`, `${crisp((root * step) / 16).toFixed(2)}px`);
    };
    set();
    addEventListener('resize', set);
    return () => removeEventListener('resize', set);
  }, [choice]);
}

const QUIET: OnScreen = { tools: [], speed: 2, watching: null, spot: null, frozen: false, warned: null };
interface Stage { mode: Mode; cursor: boolean; place: Place | null; round: number }
type Move = (mode: Mode, cursor?: boolean) => void;

export function App({ host }: { host: Host }) {
  const prefs = usePrefs();
  useScale(prefs.scale);
  useEffect(() => { document.documentElement.style.setProperty('--accent-rgb', (ACCENTS[prefs.accent] ?? ACCENTS.ice)[1]); }, [prefs.accent]);
  useEffect(() => { document.documentElement.classList.toggle('calm', prefs.calm); }, [prefs.calm]);

  const [stage, setStage] = useState<Stage>({ mode: 'closed', cursor: false, place: null, round: 0 });
  const [screen, setScreen] = useState<OnScreen>(QUIET);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const latest = useRef({ stage, alerts });
  latest.current = { stage, alerts };

  const move = useCallback<Move>((mode, cursor = mode === 'panel') => { setStage((s) => ({ ...s, mode, cursor, place: null })); host.move(mode, cursor); }, [host]);
  const dismiss = useCallback((id: string) => setAlerts((all) => all.filter((a) => a.id !== id)), []);
  const open = useCallback((place: Place | null) => { setStage((s) => ({ mode: 'panel', cursor: true, place, round: s.round + 1 })); host.move('panel', true); }, [host]);

  useEffect(() => host.listen((m: FromGame) => {
    if (m.type === 'open') { const waiting = latest.current.alerts.find((a) => a.report); open(m.place ?? (waiting ? { page: 'reports', report: waiting.report! } : null)); setAlerts([]); }
    if (m.type === 'close') setStage((s) => ({ ...s, mode: 'closed', cursor: false, place: null }));
    if (m.type === 'cursor') setStage((s) => (s.mode === 'pop' ? { ...s, cursor: m.on } : s));
    if (m.type === 'screen') setScreen((s) => ({ ...s, ...m.screen }));
    if (m.type === 'unalert') dismiss(m.id);
    if (m.type === 'alert') {
      if (m.alert.kind === 'report' && !getPrefs().alerts) return;
      if (m.alert.kind === 'report' || m.alert.kind === 'message') sound('alert');
      setAlerts((all) => [...all.filter((a) => a.id !== m.alert.id), m.alert].slice(-3));
      setTimeout(() => dismiss(m.alert.id), (m.alert.seconds ?? 8) * 1000);
    }
  }), [host, open, dismiss]);

  useEffect(() => {
    const pressed = (e: KeyboardEvent, name: string) => e.key.toLowerCase() === name.toLowerCase() && !(name.length === 1 && (e.target as HTMLElement).matches?.('input, textarea, select'));
    const keys = (e: KeyboardEvent) => {
      const { mode, cursor } = latest.current.stage;
      if (mode === 'closed' || !cursor) return;
      if (e.key === 'Escape') { e.preventDefault(); if (!closeTopLayer()) move(mode === 'pop' ? 'pop' : 'closed', false); }
      if (pressed(e, host.keys.panel)) { e.preventDefault(); move(mode === 'pop' ? 'panel' : 'closed'); }
      if (pressed(e, host.keys.pop)) { e.preventDefault(); move('pop', false); }
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, [host, move]);

  return (
    <>
      <Overlays host={host} screen={screen} alerts={alerts} mode={stage.mode} dismiss={dismiss} view={(report) => { setAlerts([]); open({ page: 'reports', report }); }} />
      {stage.mode !== 'closed' && <Safe close={() => move('closed')}><Desk host={host} stage={stage} move={move} /></Safe>}
    </>
  );
}

class Safe extends Component<{ close: () => void; children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  override render() {
    if (!this.state.broken) return this.props.children;
    return <div className="panel cmd small"><main><Blank icon={CircleAlert} title="The panel stopped working" action={<div className="row"><Button kind="main" onClick={() => this.setState({ broken: false })}>Open it again</Button><Button onClick={this.props.close}>Close</Button></div>}>Nothing was sent to the server. Opening it again usually helps.</Blank></main></div>;
  }
}

const allowed = (s: Session, page: PageId) => pageInfo(page).needs.some((n) => s.permissions.includes(n));
function firstPlace(s: Session): Place {
  const last = getPrefs().page;
  if (PAGES.some((p) => p.id === last) && allowed(s, last)) return { page: last };
  return { page: PAGES.find((p) => p.id !== 'settings' && p.id !== 'tools' && allowed(s, p.id))?.id ?? 'dashboard' };
}

function Desk({ host, stage, move }: { host: Host; stage: Stage; move: Move }) {
  const live = useLive('session', null, host.api);
  const s = live.value;
  if (!s) return <div className="panel cmd full" aria-busy="true"><nav className="rail" /><main>{live.error ? <Failed error={live.error} retry={live.retry} /> : <div className="starting" role="status" aria-label="Loading"><i /><i /><i /></div>}</main></div>;
  return (
    <AppProvider api={host.api} keys={host.keys} session={s} start={stage.place ?? firstPlace(s)} close={() => move('closed')}>
      <DeskProvider mode={stage.mode === 'pop' ? 'pop' : 'panel'} cursor={stage.cursor} pop={() => move('pop', true)}>
        <Follow stage={stage} move={move} />
        {stage.mode === 'pop' ? <PopOut keys={host.keys} cursor={stage.cursor} back={() => move('panel')} shut={() => move('closed')} /> : <Frame><Page /></Frame>}
      </DeskProvider>
    </AppProvider>
  );
}

function Follow({ stage, move }: { stage: Stage; move: Move }) {
  const { go, session } = useApp();
  useEffect(() => { if (stage.place) go(stage.place); }, [stage.round]);
  const id = session.tools.spectating?.id ?? null;
  const before = useRef(id);
  useEffect(() => { if (id !== null && before.current === null) move(stage.mode === 'pop' ? 'pop' : 'closed', false); before.current = id; }, [id]);
  return null;
}

function Page() {
  const { place, can, session } = useApp();
  const info = pageInfo(place.page);
  if (!info.needs.some(can)) return <div className="page"><PageHead title={info.label} /><Blank icon={Lock} title={`${info.label} is not open to you`}>Your role is {rankName[session.rank]}. If this changed just now, ask an Owner.</Blank></div>;
  switch (place.page) {
    case 'dashboard': return <DashboardPage />;
    case 'players': return <PlayersPage />;
    case 'reports': return <ReportsPage />;
    case 'punishments': return <PunishmentsPage key={place.text ?? ''} />;
    case 'inventory': return <InventoryPage />;
    case 'vehicles': return <VehiclesPage />;
    case 'world': return <WorldPage />;
    case 'resources': return <ResourcesPage />;
    case 'staff': return <StaffPage />;
    case 'logs': return <LogsPage key={place.text ?? ''} />;
    case 'tools': return <ToolsPage />;
    case 'settings': return <SettingsPage />;
  }
}
