import type { Api } from './api';
import type { Place } from './state';
import type { Spot, Tool } from './types';

export type Mode = 'closed' | 'panel' | 'pop';

export interface Watched { id: number; name: string; character: string; health: number; armour: number; ping: number; place: string; vehicle: string | null }
export interface OnScreen {
  tools: Tool[];
  speed: number;
  watching: Watched | null;
  spot: Spot | null;
  frozen: boolean;
  warned: { by: string; reason: string; holding: boolean } | null;
}
export interface Alert { id: string; kind: 'duty' | 'report' | 'message' | 'tool'; title: string; text: string; report?: number; seconds?: number }

export type FromGame =
  | { type: 'open'; place?: Place }
  | { type: 'close' }
  | { type: 'cursor'; on: boolean }
  | { type: 'screen'; screen: Partial<OnScreen> }
  | { type: 'alert'; alert: Alert }
  | { type: 'unalert'; id: string };

export interface Host {
  api: Api;
  keys: { panel: string; pop: string; claim: string };
  listen(f: (m: FromGame) => void): () => void;
  move(mode: Mode, cursor: boolean): void;
  watchNext(step: 1 | -1 | 0): void;
  claim(report: number): void;
}
