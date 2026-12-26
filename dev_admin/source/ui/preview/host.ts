import type { FromGame, Host, Mode } from '../src/host';
import type { Sample } from './sample';

export class SampleHost implements Host {
  keys = { panel: 'F6', pop: 'F7', claim: 'F9' };
  mode: Mode = 'closed';
  cursor = false;
  onMove: () => void = () => {};
  private listeners = new Set<(m: FromGame) => void>();
  private warnTimer = 0;
  private warned: { by: string; reason: string; holding: boolean } | null = null;
  private lastReport: number | null = null;

  constructor(public api: Sample) {
    api.onScreen = () => this.draw();
    addEventListener('keydown', (e) => {
      if (this.warned) { if (e.key === ' ' && !e.repeat) this.hold(true); e.stopImmediatePropagation(); return; }
      if (this.cursor) return;
      const s = api.tools.spectating;
      if (e.key === this.keys.panel) { e.preventDefault(); e.stopImmediatePropagation(); this.say({ type: 'open' }); }
      if (e.key === this.keys.pop && this.mode === 'pop') { e.preventDefault(); e.stopImmediatePropagation(); this.cursor = true; this.say({ type: 'cursor', on: true }); this.onMove(); }
      if (e.key === this.keys.claim && this.lastReport) { e.preventDefault(); this.claim(this.lastReport); }
      if (s && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Backspace')) this.watchNext(e.key === 'Backspace' ? 0 : e.key === 'ArrowLeft' ? -1 : 1);
    }, true);
    addEventListener('keyup', (e) => { if (e.key === ' ' && this.warned) this.hold(false); }, true);
  }
  say(m: FromGame): void { for (const f of this.listeners) f(m); }
  listen(f: (m: FromGame) => void): () => void { this.listeners.add(f); return () => this.listeners.delete(f); }
  move(mode: Mode, cursor: boolean): void { this.mode = mode; this.cursor = cursor; this.onMove(); }

  draw(): void {
    const { on, speed, spectating } = this.api.tools;
    const p = spectating ? this.api.person(spectating.id) : null;
    this.say({ type: 'screen', screen: { tools: on, speed, spot: on.includes('coords') || on.includes('inspect') ? this.api.spot() : null, watching: p } });
  }
  watchNext(step: 1 | -1 | 0): void {
    const s = this.api.tools.spectating;
    if (!s) return;
    if (step === 0) { void this.api.call('player.live', { id: s.id, action: 'spectate', on: false }); return; }
    const list = this.api.others();
    const next = list[(list.indexOf(s.id) + step + list.length) % list.length];
    if (next !== undefined) void this.api.call('player.live', { id: next, action: 'spectate', on: true });
  }
  claim(report: number): void {
    this.lastReport = null;
    this.say({ type: 'unalert', id: `r${report}` });
    this.api.call('report.claim', { id: report }).then((text) => this.say({ type: 'alert', alert: { id: 'claimed', kind: 'tool', title: text, text: 'You are next to the player who sent it.', seconds: 5 } }), () => {});
  }
  report(): void {
    const r = this.api.newReport();
    this.lastReport = r.id;
    this.say({ type: 'alert', alert: { id: `r${r.id}`, kind: 'report', title: `New report ${r.id}: ${r.category}`, text: `${r.reporter.name}: ${r.description}`, report: r.id, seconds: 15 } });
  }
  show(what: 'warned' | 'frozen' | 'message' | 'duty' | 'none'): void {
    if (what === 'warned') this.warned = { by: 'Mirabel', reason: 'Random deathmatch', holding: false };
    if (what === 'none') this.warned = null;
    this.say({ type: 'screen', screen: { warned: this.warned, frozen: what === 'frozen' } });
    if (what === 'message') this.say({ type: 'alert', alert: { id: 'm1', kind: 'message', title: 'Message from Mirabel', text: 'Hi! Could you move your car away from the hospital entrance, please? The ambulance cannot get out.', seconds: 14 } });
    if (what === 'duty') this.say({ type: 'alert', alert: { id: 'd1', kind: 'duty', title: "You're on duty", text: `Press ${this.keys.panel} to open the panel. All tools start switched off.`, seconds: 7 } });
  }
  private hold(on: boolean): void {
    if (!this.warned) return;
    clearTimeout(this.warnTimer);
    this.warned = { ...this.warned, holding: on };
    this.say({ type: 'screen', screen: { warned: this.warned } });
    if (on) this.warnTimer = window.setTimeout(() => { this.warned = null; this.say({ type: 'screen', screen: { warned: null } }); }, 3000);
  }
}
