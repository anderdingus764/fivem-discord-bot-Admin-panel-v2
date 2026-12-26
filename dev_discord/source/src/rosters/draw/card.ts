import type { Config } from '../../config/config';
import { blend } from '../catalog';
import { PngSurface, startRenderer, type Pacer } from './canvas';
import { Type } from './type';

const WIDTH = 1200;
const HEIGHT = 420;
const FACES = { body: 'barlow400', strong: 'barlow600', label: 'barlowCondensed500', title: 'barlowCondensed700' } as const;

function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

function skyline(next: () => number, low: number, high: number): { d: string; towers: [x: number, y: number, w: number][] } {
  const towers: [number, number, number][] = [];
  let d = '';
  for (let x = -10; x < WIDTH; ) {
    const w = 46 + Math.round(next() * 64);
    const y = HEIGHT - Math.round(low + next() * (high - low));
    d += `M${x} ${HEIGHT} V${y} `;
    if (next() > 0.72) d += `H${x + w / 2 - 3} V${y - 26} H${x + w / 2 + 3} V${y} `;
    d += `H${x + w} V${HEIGHT} Z `;
    towers.push([x, y, w]);
    x += w + (next() > 0.6 ? 8 : 0);
  }
  return { d: d.trim(), towers };
}

export async function welcomeCard(config: Config, name: string, count: number, pacer: Pacer): Promise<Buffer> {
  await startRenderer();
  const t = await Type.open(FACES, pacer.breathe);
  const accent = config.branding.color;
  const ink = blend(accent, '#11151B', 0.86);
  const s = new PngSurface(t, WIDTH, ink);
  s.height = HEIGHT;
  const next = numbers(20260);
  const far = skyline(next, 70, 130);
  const near = skyline(next, 36, 92);
  s.path(far.d, { fill: blend(ink, accent, 0.16) });
  s.path(near.d, { fill: blend(ink, '#000000', 0.35) });
  let lights = '';
  for (const [x, y, w] of near.towers) {
    for (let a = x + 12; a < x + w - 14; a += 16) for (let b = y + 14; b < HEIGHT - 8; b += 20) if (next() > 0.68) lights += `M${a} ${b} H${a + 7} V${b + 9} H${a} Z `;
  }
  if (lights) s.path(lights.trim(), { fill: blend('#FFFFFF', accent, 0.35), opacity: 0.55 });

  const left = 64;
  const room = WIDTH - left * 2;
  const headline = t.printable(config.community.welcomeCard.text.replaceAll('{server}', config.branding.serverName), 'Welcome');
  const [top, topSize] = t.squeeze(headline, 'label', 40, room, 0.7);
  const [who, whoSize] = t.squeeze(t.printable(name, 'New member'), 'title', 104, room, 0.5);
  s.rect(left, 56, 64, 6, blend('#FFFFFF', accent, 0.6));
  s.text(top, left, 112, { font: 'label', size: topSize, color: blend('#FFFFFF', accent, 0.2) });
  s.text(who, left, 212, { font: 'title', size: whoSize, color: '#FFFFFF' });
  s.text(`Member number ${count}`, left, 258, { font: 'body', size: 28, color: blend('#FFFFFF', accent, 0.2) });
  return s.png(pacer);
}
