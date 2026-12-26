import type { CarModel, Rank, Res } from '../src/types';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

export const CARS: CarModel[] = Object.entries({
  Compact: 'asbo:Asbo blista:Blista brioso:Brioso_R/A club:Club issi2:Issi panto:Panto prairie:Prairie',
  Sedan: 'asea:Asea asterope:Asterope emperor:Emperor fugitive:Fugitive glendale:Glendale ingot:Ingot intruder:Intruder premier:Premier primo:Primo regina:Regina schafter2:Schafter stanier:Stanier stratum:Stratum sultan:Sultan superd:Super_Diamond surge:Surge tailgater:Tailgater warrener:Warrener washington:Washington',
  SUV: 'baller:Baller bjxl:BeeJay_XL cavalcade:Cavalcade contender:Contender dubsta:Dubsta fq2:FQ_2 granger:Granger gresley:Gresley habanero:Habanero huntley:Huntley_S landstalker:Landstalker mesa:Mesa patriot:Patriot radi:Radius rocoto:Rocoto seminole:Seminole serrano:Serrano toros:Toros xls:XLS',
  Coupe: 'cogcabrio:Cognoscenti_Cabrio exemplar:Exemplar f620:F620 felon:Felon jackal:Jackal oracle:Oracle sentinel:Sentinel windsor:Windsor zion:Zion',
  Muscle: 'blade:Blade buccaneer:Buccaneer chino:Chino dominator:Dominator dukes:Dukes faction:Faction gauntlet:Gauntlet hermes:Hermes nightshade:Nightshade phoenix:Phoenix picador:Picador ruiner:Ruiner sabregt:Sabre_Turbo tampa:Tampa vigero:Vigero virgo:Virgo voodoo:Voodoo',
  Sports: 'alpha:Alpha banshee:Banshee buffalo:Buffalo carbonizzare:Carbonizzare comet2:Comet coquette:Coquette elegy2:Elegy_RH8 feltzer2:Feltzer futo:Futo jester:Jester kuruma:Kuruma massacro:Massacro ninef:9F penumbra:Penumbra rapidgt:Rapid_GT schwarzer:Schwartzer surano:Surano',
  Super: 'adder:Adder bullet:Bullet cheetah:Cheetah entityxf:Entity_XF infernus:Infernus osiris:Osiris reaper:Reaper t20:T20 turismor:Turismo_R vacca:Vacca voltic:Voltic zentorno:Zentorno',
  Motorcycle: 'akuma:Akuma bagger:Bagger bati:Bati_801 carbonrs:Carbon_RS daemon:Daemon double:Double-T enduro:Enduro faggio2:Faggio hexer:Hexer pcj:PCJ_600 ruffian:Ruffian sanchez:Sanchez vader:Vader',
  Service: 'ambulance:Ambulance firetruk:Fire_Truck police:Police_Cruiser police2:Police_Buffalo police3:Police_Interceptor policeb:Police_Bike policet:Police_Transporter riot:Riot_Van sheriff:Sheriff_Cruiser taxi:Taxi towtruck:Tow_Truck flatbed:Flatbed',
  Boat: 'dinghy:Dinghy jetmax:Jetmax marquis:Marquis seashark:Seashark squalo:Squalo suntrap:Suntrap',
  Aircraft: 'buzzard2:Buzzard cuban800:Cuban_800 frogger:Frogger mammatus:Mammatus maverick:Maverick polmav:Police_Maverick velum:Velum',
}).flatMap(([kind, list]) => list.split(' ').map((x) => { const [name, label] = x.split(':') as [string, string]; return { name, label: label.replace(/_/g, ' '), kind }; }));

const KEEP = 'The panel, or something it needs, would stop with it. Restart it in your hosting panel.';
const GAME = 'The game server does not allow this one to be stopped.';
const r = (name: string, about: string, version = '', more: Partial<Res> = {}): Res => ({ name, state: 'started', version, about, locked: null, neededBy: [], ...more });
export const RESOURCES: Res[] = [
  r('oxmysql', 'Database connection', '2.13.1', { locked: KEEP }), r('ox_lib', 'Shared library', '3.30.6', { locked: KEEP }), r('ox_core', 'Characters, groups and vehicles', '1.5.6', { locked: KEEP }), r('ox_inventory', 'Slot based inventory', '2.44.1', { locked: KEEP }), r('dev_discord', 'Staff roles, duty and reports', '1.2.0', { locked: KEEP }), r('dev_admin', 'Staff panel', '1.0.0', { locked: KEEP }),
  r('chat', 'Text chat', '1.0.0', { locked: GAME }), r('spawnmanager', 'Spawning', '1.0.0', { locked: GAME }), r('mapmanager', 'Maps', '1.0.0', { locked: GAME }), r('sessionmanager', 'Session', '1.0.0', { locked: GAME }), r('hardcap', 'Player limit', '1.0.0'),
  r('ox_target', 'Interaction by looking at things', '1.17.2', { neededBy: ['dev_garage', 'dev_shops', 'dev_jobs'] }), r('ox_doorlock', 'Doors and locks', '1.17.7'), r('ox_fuel', 'Fuel stations', '1.5.0'), r('ox_banking', 'Accounts and cards', '1.0.2'), r('ox_mdt', 'Police records', '1.1.0', { state: 'stopped' }),
  r('vMenu', 'Menu for time, weather and more', '3.7.1'), r('dev_handsup', 'Hands up and surrender', '1.0.0'), r('dev_hud', 'Status display', '1.0.0'), r('dev_garage', 'Storing and taking out vehicles', '0.4.2'), r('dev_shops', 'Shops and stock', '0.3.0'), r('dev_jobs', 'Jobs and salaries', '0.6.1'),
  r('bob74_ipl', 'Interiors', '2.4.2'), r('pma-voice', 'Voice chat', '7.0.0', { neededBy: ['dev_radio'] }), r('dev_radio', 'Radio channels', '0.2.0'), r('map_pillbox', 'Hospital', ''), r('map_mission_row', 'Police station', ''), r('map_legion', 'Legion Square', ''), r('loadscreen', 'Loading screen', '1.1.0'), r('screenshot-basic', 'Screenshots', '1.0.0'), r('dev_racing', 'Street races', '0.1.4', { state: 'stopped' }), r('yarn', 'Builder', '1.0.0', { state: 'stopped' }), r('webpack', 'Builder', '1.0.0', { state: 'stopped' }),
];

export const CREW: { name: string; character: string; rank: Rank; on: boolean; active: number; away: number; shifts: number; actions: number; reports: number; seen: number }[] = [
  { name: 'Halden', character: 'Eli Halden', rank: 'senior_admin', on: true, active: 21.4, away: 2.1, shifts: 6, actions: 84, reports: 9, seen: 0 },
  { name: 'Mirabel', character: 'Mira Bell', rank: 'admin', on: true, active: 26.8, away: 1.2, shifts: 8, actions: 131, reports: 22, seen: 0 },
  { name: 'Oskar T', character: 'Oskar Tamm', rank: 'moderator', on: true, active: 17.5, away: 3.4, shifts: 7, actions: 96, reports: 17, seen: 0 },
  { name: 'Peppercorn', character: 'June Pepper', rank: 'helper', on: true, active: 7.9, away: 6.8, shifts: 5, actions: 23, reports: 11, seen: 0 },
  { name: 'Ravensworth', character: 'Cole Raven', rank: 'moderator', on: false, active: 12.3, away: .8, shifts: 4, actions: 58, reports: 13, seen: 9 * HOUR },
  { name: 'Tilda', character: 'Tilda Quist', rank: 'helper', on: false, active: 9.1, away: .5, shifts: 4, actions: 31, reports: 14, seen: 21 * HOUR },
  { name: 'Bram V', character: 'Bram Vos', rank: 'admin', on: false, active: 3.2, away: 0.2, shifts: 1, actions: 12, reports: 2, seen: 4 * DAY },
  { name: 'Ziggurat', character: 'Zoe Gurat', rank: 'helper', on: false, active: 0, away: 0, shifts: 0, actions: 0, reports: 0, seen: 12 * DAY },
];
