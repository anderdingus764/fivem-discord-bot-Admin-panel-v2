import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../src/App';
import { rankName, RANKS } from '../src/format';
import { PAGES } from '../src/layout/Frame';
import '../src/panel.css';
import type { PageId } from '../src/state';
import type { Rank } from '../src/types';
import { SampleHost } from './host';
import './preview.css';
import { Sample, type Crowd, type Mode } from './sample';
import { Game, Pick } from './scene';

const sample = new Sample();
const host = new SampleHost(sample);
Object.assign(window, { preview: { sample, host } });

function Preview() {
  const [, redraw] = useState(0);
  const [bar, setBar] = useState(true);
  const [seen, setSeen] = useState('none');
  useEffect(() => {
    sample.onSettings = host.onMove = () => redraw((n) => n + 1);
    const page = location.hash.slice(1) as PageId;
    host.say({ type: 'open', place: { page: PAGES.some((p) => p.id === page) ? page : 'players' } });
  }, []);
  const s = sample.settings;
  return (
    <>
      <Game />
      <App host={host} />
      {host.mode === 'closed' && <button type="button" className="closed-note" onClick={() => host.say({ type: 'open' })}>Press F6 or click here to open the panel</button>}
      <div className={`preview-bar ${bar ? '' : 'folded'}`} role="region" aria-label="Preview controls">
        {bar && <>
          <strong>Sample data</strong>
          <Pick label="Your role" value={s.rank} options={RANKS.map((r) => [r, rankName[r]])} set={(v) => sample.set({ rank: v as Rank })} />
          <Pick label="State" value={s.mode} options={[['live', 'Normal'], ['loading', 'Loading'], ['empty', 'Empty'], ['error', 'Error'], ['noaccess', 'No permission'], ['disconnected', 'dev_discord stopped']]} set={(v) => sample.set({ mode: v as Mode })} />
          <Pick label="Online" value={s.crowd} options={[['41', '41 players'], ['200', '200 players'], ['long', 'Very long names'], ['1', 'Only you']]} set={(v) => sample.set({ crowd: v as Crowd })} />
          <Pick label="On screen" value={seen} options={[['none', 'Nothing'], ['duty', 'Duty notice'], ['message', 'Staff message'], ['frozen', 'Frozen player'], ['warned', 'Warned player']]} set={(v) => { setSeen(v); host.show(v as 'none'); }} />
          <button type="button" onClick={() => host.report()}>New report</button>
          <button type="button" onClick={() => sample.leave(Number(document.querySelector('.who-is .plate')?.textContent) || null)}>Open player leaves</button>
          <button type="button" aria-pressed={s.failNext} onClick={() => sample.set({ failNext: !s.failNext })}>Next action fails</button>
          <button type="button" aria-pressed={s.vmenu} onClick={() => sample.set({ vmenu: !s.vmenu })}>vMenu has the weather</button>
        </>}
        <button type="button" onClick={() => setBar(!bar)}>{bar ? 'Hide' : 'Show controls'}</button>
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
