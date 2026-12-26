import type { CarModel, Dashboard, Item, LiveAction, LogPage, Me, NearCar, Owner, Person, PlayerRow, Profile, PunishmentRow, Report, ReportRow, Res, Session, Spot, StaffRow, Tool, Weather, World } from './types';

export interface Calls {
  'duty.set': { on: boolean };
  'player.live': { id: number; action: LiveAction; on?: boolean };
  'player.message': { id: number; text: string };
  'player.warn': { id: number; reason: string };
  'player.kick': { id: number; reason: string };
  'player.ban': { id: number; reason: string; seconds: number | null };
  'player.note': { id: number; text: string };
  'inventory.give': { id: number; item: string; count: number; reason: string };
  'inventory.take': { id: number; slot: number; item: string; count: number; reason: string };
  'inventory.clear': { id: number; reason: string };
  'report.claim': { id: number };
  'report.reply': { id: number; text: string };
  'report.resolve': { id: number; text: string };
  'report.reopen': { id: number };
  'punishment.lift': { id: number; reason: string; leftover?: boolean };
  'car.spawn': { model: string };
  'car.do': { id: number; action: 'repair' | 'flip' | 'delete' };
  'world.time': { hour: number; minute: number; paused: boolean };
  'world.weather': { weather: Weather };
  'world.announce': { text: string };
  'world.cleanup': { radius: number; cars: boolean; peds: boolean; props: boolean };
  'resource.do': { name: string; action: 'start' | 'stop' | 'restart' };
  'logs.export': { filter: string };
  'tool.set': { tool: Tool; on: boolean };
  'tool.speed': { speed: number };
}

export interface Topics {
  session: { args: null; value: Session };
  dashboard: { args: null; value: Dashboard };
  players: { args: null; value: PlayerRow[] };
  player: { args: number; value: Profile };
  reports: { args: null; value: ReportRow[] };
  report: { args: number; value: Report };
  items: { args: null; value: Item[] };
  punishments: { args: string; value: PunishmentRow[] };
  people: { args: string; value: Person[] };
  cars: { args: null; value: NearCar[] };
  owner: { args: string; value: Owner[] };
  models: { args: null; value: CarModel[] };
  world: { args: null; value: World };
  resources: { args: null; value: Res[] };
  staff: { args: number; value: StaffRow[] };
  logs: { args: string; value: LogPage };
  spot: { args: null; value: Spot };
  me: { args: null; value: Me };
}

export interface LogFilter { text: string; kind: 'all' | 'players' | 'punishments' | 'items' | 'reports' | 'server' | 'refused'; by: string; days: number; rows: number }

export type Reason = 'timeout' | 'offline' | 'denied' | 'gone' | 'failed';

export class ApiError extends Error {
  constructor(public reason: Reason, message: string) { super(message); }
}

export interface Api {
  call<K extends keyof Calls>(name: K, args: Calls[K]): Promise<string>;
  watch<K extends keyof Topics>(topic: K, args: Topics[K]['args'], value: (v: Topics[K]['value']) => void, failed: (e: ApiError) => void): () => void;
}

export function withTimeout<T>(work: Promise<T>, ms = 10_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new ApiError('timeout', 'The server did not answer. It may or may not have worked, so check before you try again.')), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
