import { ChevronLeft, ChevronRight, Contact, Crosshair, EyeOff, Lock, MapPinned, MessageSquare, MessageSquareWarning, Move3d, ScanSearch, Shield, ShieldCheck, TriangleAlert, Wrench, X, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Plate } from './components/ui';
import type { Alert, Host, Mode, OnScreen } from './host';
import type { Tool } from './types';

const TOOL: Record<Tool, { name: string; icon: LucideIcon }> = {
  noclip: { name: 'Noclip', icon: Move3d }, invisible: { name: 'Invisible', icon: EyeOff }, godmode: { name: 'God mode', icon: Shield }, names: { name: 'Names', icon: Contact }, blips: { name: 'Map', icon: MapPinned }, coords: { name: 'Coordinates', icon: Crosshair }, inspect: { name: 'Inspector', icon: ScanSearch },
};
const KIND: Record<Alert['kind'], LucideIcon> = { duty: ShieldCheck, report: MessageSquareWarning, message: MessageSquare, tool: Wrench };

export function Overlays({ host, screen, alerts, mode, dismiss, view }: { host: Host; screen: OnScreen; alerts: Alert[]; mode: Mode; dismiss: (id: string) => void; view: (report: number) => void }) {
  const { warned, frozen, watching, tools, spot } = screen;
  if (warned) return <Warned {...warned} />;
  const playing = mode !== 'panel';
  const shown = playing ? alerts : alerts.filter((a) => a.kind === 'message');
  if (!frozen && !shown.length && !(playing && (watching || tools.length))) return null;
  return (
    <div className="screen">
      <div className="screen-top" role="status" aria-live="polite">
        {frozen && <Card icon={Lock} tone="accent" title="A staff member has stopped you">Stay here for a moment. You can move again as soon as they let you go.</Card>}
        {shown.map((a) => (
          <Card key={a.id} icon={KIND[a.kind]} tone={a.kind === 'report' ? 'warn' : a.kind === 'duty' ? 'ok' : 'accent'} title={a.title} close={() => dismiss(a.id)}
            actions={a.report ? <><button type="button" onClick={() => view(a.report!)}><kbd>{host.keys.panel}</kbd>Read it</button><button type="button" onClick={() => { host.claim(a.report!); dismiss(a.id); }}><kbd>{host.keys.claim}</kbd>Claim and go</button></> : null}>{a.text}</Card>
        ))}
      </div>
      {playing && tools.length > 0 && <div className="screen-tools" aria-label="Tools that are on">{tools.map((t) => { const { icon: Icon, name } = TOOL[t]; return <span key={t}><Icon aria-hidden />{name}{t === 'noclip' && <b className="num">{screen.speed}</b>}</span>; })}</div>}
      {playing && spot && (tools.includes('coords') || (tools.includes('inspect') && spot.entity)) && (
        <div className="screen-spot num">
          {tools.includes('coords') && <p><b>{spot.x.toFixed(2)}</b><b>{spot.y.toFixed(2)}</b><b>{spot.z.toFixed(2)}</b><span>{spot.heading.toFixed(1)}°</span></p>}
          {tools.includes('inspect') && spot.entity && <p>{spot.entity.kind} <b>{spot.entity.model}</b> <span>{spot.entity.distance.toFixed(1)} m{spot.entity.net === null ? '' : `, network ${spot.entity.net}`}{spot.entity.owner ? `, ${spot.entity.owner}` : ''}</span></p>}
        </div>
      )}
      {playing && watching && (
        <div className="watching" role="group" aria-label={`Spectating ${watching.name}`}>
          <button type="button" aria-label="Previous player" onClick={() => host.watchNext(-1)}><ChevronLeft aria-hidden /><kbd>←</kbd></button>
          <div className="watching-who"><Plate id={watching.id} /><div><strong className="cut">{watching.name}</strong><small className="cut">{watching.character}</small></div></div>
          <dl><div><dt>Health</dt><dd className={`num ${watching.health < 35 ? 'bad' : ''}`}>{watching.health}</dd></div><div><dt>Armour</dt><dd className="num">{watching.armour}</dd></div><div><dt>Ping</dt><dd className="num">{watching.ping}</dd></div><div className="far-off"><dt>Where</dt><dd className="cut">{watching.vehicle ? `${watching.vehicle}, ` : ''}{watching.place}</dd></div></dl>
          <button type="button" aria-label="Next player" onClick={() => host.watchNext(1)}><kbd>→</kbd><ChevronRight aria-hidden /></button>
          <button type="button" className="leave" onClick={() => host.watchNext(0)}><kbd>Backspace</kbd>Stop</button>
        </div>
      )}
    </div>
  );
}

function Card({ icon: Icon, tone, title, children, actions, close }: { icon: LucideIcon; tone: string; title: string; children: ReactNode; actions?: ReactNode; close?: () => void }) {
  return <section className={`note-card ${tone}`}><Icon aria-hidden /><div><strong>{title}</strong><p>{children}</p>{actions && <footer>{actions}</footer>}</div>{close && <button type="button" className="shut" aria-label="Dismiss" onClick={close}><X aria-hidden /></button>}</section>;
}

function Warned({ by, reason, holding }: { by: string; reason: string; holding: boolean }) {
  return (
    <div className="warned" role="alertdialog" aria-label="You have been warned">
      <div>
        <TriangleAlert aria-hidden />
        <h1>You have been warned</h1>
        <p className="reason">{reason}</p>
        <p>by {by}. Another warning can lead to a ban. If you think this is wrong, open a report with /report.</p>
        <div className={`hold ${holding ? 'on' : ''}`}><i aria-hidden /><span>Hold <kbd>Space</kbd> to go on playing</span></div>
      </div>
    </div>
  );
}
