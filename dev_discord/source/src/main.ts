import { ChannelType, type Guild } from 'discord.js';
import { ApplicationService } from './applications/applications';
import { Audit } from './audit/audit';
import { LogSink } from './audit/logsink';
import { OutsideLog } from './audit/outside';
import { COMMANDS, CommandService } from './commands/commands';
import { communityCommands } from './commands/community';
import { CareerService } from './community/careers';
import { Departments } from './community/departments';
import { LeaveService } from './community/leave';
import { MemberService } from './community/members';
import { NewsService } from './community/news';
import { ShiftService } from './community/shifts';
import { WelcomeService } from './community/welcome';
import { buildConfig } from './config/config';
import { EXPECTED_RESOURCE, fxExports, notifyPlayer, onMain, resourceStarted, resourceVersion, RESOURCE, stripColors, validSource } from './core/fx';
import { describeError, log, protectSecret } from './core/log';
import { rankLevel, UserError, type DepartmentKey, type LogChannel } from './core/types';
import { isSnowflake, KeyedQueue, md, RateLimiter, sleep, Timers } from './core/util';
import { Database } from './database/db';
import { Bot } from './discord/bot';
import { Router } from './discord/router';
import { DutyService } from './permissions/duty';
import { PermissionEngine, type AccessSource } from './permissions/engine';
import { highestRank } from './permissions/ranks';
import { RegisteredPermissions } from './permissions/registered';
import { StaffService } from './permissions/staff';
import { ReportService } from './reports/reports';
import { RosterCommands } from './rosters/commands';
import { RosterReader } from './rosters/data';
import { RosterService } from './rosters/service';
import { StyleService } from './rosters/styles';
import { SetupBlocked, SetupEngine, type SetupMode, type SetupResult } from './setup/engine';
import { Registry } from './setup/registry';
import { SelfCheck } from './status/selfcheck';
import { StatusService } from './status/status';
import { TicketService } from './tickets/tickets';

const checks = new SelfCheck();
const timers = new Timers();
const token = GetConvar('dev_discord_token', '').trim();
const guildId = GetConvar('dev_discord_guild', '').trim();
protectSecret(token);

const { config, problems } = buildConfig((globalThis as any).DevDiscordConfig, (globalThis as any).DevDiscordCommunity);
const db = new Database();
const registry = new Registry(db, isSnowflake(guildId) ? guildId : '0');
let setupReady = false;
let databaseReady = false;

const NEW_LOGS: readonly LogChannel[] = ['duty_log', 'ticket_log', 'roster_log'];
const sink = new LogSink(config, async (key: LogChannel, embeds) => {
  if (!bot.healthy()) return false;
  const places = NEW_LOGS.includes(key) ? [key, 'admin_log' as const] : [key];
  const channel = places.map((k) => bot.guild?.channels.cache.get(registry.channelId(k) ?? '')).find((c) => c !== undefined);
  if (channel?.type !== ChannelType.GuildText) return false;
  await channel.send({ embeds });
  return true;
}, timers);
const audit = new Audit(db, sink);

const guildQueue = new KeyedQueue();
const bot: Bot = new Bot(token, guildId, checks, {
  guildReady: (guild, first) => void guildQueue.run('guild', () => guildReady(guild, first)).catch((error) => log.error('Discord start-up failed', error)),
  memberChanged: (id) => {
    permissions.memberChanged(id);
    careers.memberChanged(id);
    rosters.memberChanged(id);
  },
  memberAdded: (id) => {
    permissions.memberChanged(id);
    rosters.memberChanged(id);
    void newMember(id);
  },
  memberRemoved: (id) => {
    permissions.memberRemoved(id);
    void duty.stop(id, id, 'Left the Discord server').catch(() => undefined);
    careers.memberRemoved(id);
    leaveEnds(id, 'staff');
    rosters.memberChanged(id);
  },
  managedRoleDeleted: () => void permissions.syncAll().catch(() => undefined),
  interaction: (interaction) => void router.handle(interaction).catch((error) => log.error('An interaction failed', error)),
});

const registered = new RegisteredPermissions(LoadResourceFile(RESOURCE, 'config/permissions.cfg'));
const permissions = new PermissionEngine(config, db, registry, bot, audit, timers, registered);
const duty = new DutyService(config, db, bot, registry, permissions, audit, timers);
const setup = new SetupEngine(registry, config);
const staff = new StaffService(registry, audit, sink, permissions);
const status = new StatusService(config, bot, registry, duty, timers);
const tickets = new TicketService(config, db, bot, registry, setup, audit);
const departments = new Departments(config);
const styles = new StyleService(config, db, registry.guildId);
const members = new MemberService(db, registry.guildId, departments, styles);
const careers = new CareerService(config, registry, bot, setup, staff, permissions, departments, members, audit);
const leave = new LeaveService(config, db, bot, registry, departments, members, audit, timers);
const shifts = new ShiftService(db, permissions, departments, members, sink, timers);
const applications = new ApplicationService(config, db, bot, registry, setup, staff, permissions, departments, members, careers, audit);
const news = new NewsService(config, registry, audit);
const welcome = new WelcomeService(config, registry, audit);
const reports = new ReportService(config, db, bot, registry, permissions, duty, audit, timers);
const outside = new OutsideLog(config, sink, bot, permissions);
const reader = new RosterReader(config, db, registry, departments, members, shifts, leave, duty);
const rosters = new RosterService(config, db, bot, registry, departments, members, styles, reader, audit, sink, checks, timers);
const rosterCommands = new RosterCommands(config, db, registry, departments, members, careers, shifts, styles, rosters, audit);
const router = new Router(guildId, config, registry, audit, sink, () => databaseReady && registry.roleId('owner') !== null);
const commands = new CommandService(config, registry, permissions, staff, duty, setup, status, tickets, audit, news, departments, members, (mode) => runSetup(mode));

for (const service of [commands, tickets, applications, reports, careers, leave, shifts, news, welcome, rosterCommands]) service.register(router);
members.onChange = (d) => rosters.areaChanged(d);
leave.onChange = (area) => rosters.areaChanged(area);
welcome.makeCard = (name, count) => rosters.card(name, count);
reports.listen();
const leaveEnds = (id: string, area: 'staff' | DepartmentKey): void => void leave.careerEnded(id, area).catch((error) => log.warn(`A leave could not be closed: ${describeError(error)}`));
careers.onEnded = (id, d) => {
  shifts.endAll(id, 'Left the department', d);
  leaveEnds(id, d);
};
permissions.onRankLost = (id) => {
  void duty.stop(id, id, 'Staff access ended').catch(() => undefined);
  if (bot.healthy()) leaveEnds(id, 'staff');
};
permissions.onStaff = (src) => void duty.consider(src);
duty.onChanged = (src, change) =>
  void onMain(() => {
    emit('dev_discord:dutyChanged', src, change);
    if (change.on && change.reason === 'Automatic' && !resourceStarted('dev_admin')) return notifyPlayer(src, 'You are on duty', 'Your hours are being counted. Use /duty off in Discord if you just want to play.', 'success');
    return undefined;
  }).catch(() => undefined);

function checkServer(): void {
  if (RESOURCE === EXPECTED_RESOURCE) checks.pass('Resource name', RESOURCE);
  else checks.fail('Resource name', `The folder is called "${RESOURCE}".`, `Rename it to ${EXPECTED_RESOURCE}. The permission lines use that name.`);

  const version = GetConvar('version', 'unknown');
  const build = Number(/\bv?\d+\.\d+\.\d+\.(\d+)/.exec(version)?.[1] ?? 0);
  const update = 'In the hosting panel choose the current recommended FXServer version, then restart.';
  if (!build) checks.warn('FXServer version', 'The version could not be read.', 'Send this report to whoever supports you.');
  else if (build >= 12913 && build <= 13045) checks.fail('FXServer version', `Build ${build} can crash when a Node.js 22 resource restarts.`, update);
  else if (build >= 25839 && build <= 25988) checks.warn('FXServer version', `Build ${build} has known Node.js problems.`, update);
  else if (build < 12913) checks.fail('FXServer version', `Build ${build} is too old for Node.js 22.`, update);
  else checks.pass('FXServer version', `Build ${build}.`);

  const node = Number(process.versions.node.split('.')[0]);
  if (node >= 22) checks.pass('Node.js version', process.versions.node);
  else checks.fail('Node.js version', `Node.js ${process.versions.node} is too old. Version 22 is needed.`, update);

  if (problems.length) checks.warn('Configuration', problems.join(' '), 'Open config/config.js or config/community.js, correct it, then restart dev_discord.');
  else checks.pass('Configuration', 'config.js and community.js are valid.');

  const resource = (name: string, label: string, needed: boolean, fix: string): void => {
    if (resourceStarted(name)) checks.pass(label, `Running, ${resourceVersion(name)}.`);
    else checks[needed ? 'fail' : 'warn'](label, `${name} is ${GetResourceState(name)}.`, fix);
  };
  resource('oxmysql', 'oxmysql', true, 'Make sure ox.cfg starts oxmysql, and that "ensure dev_discord" comes after "exec ox.cfg".');
  resource('ox_lib', 'ox_lib', false, 'The in-game report menu needs ox_lib. Everything else works without it.');
  resource('ox_core', 'ox_core', false, 'Character names in /player lookup need ox_core. Everything else works without it.');
  resource('ox_inventory', 'ox_inventory', false, 'dev_discord does not use it, but your server expects it to run.');
  resource('vMenu.Enhanced', 'vMenu', false, 'Without it, players may need to rejoin before a menu shows new permissions.');

  if (!config.duty.automatic) checks.pass('Automatic duty', 'Switched off in config.js. Staff use /duty on.');
  else if (resourceStarted('ox_core')) checks.pass('Automatic duty', 'Staff are clocked on when their character is loaded.');
  else checks.warn('Automatic duty', 'Without ox_core, staff are clocked on as soon as they are in the game.', 'Make sure ox.cfg starts ox_core before dev_discord.');

  checkAce();
}

function checkAce(): void {
  const self = `resource.${RESOURCE}`;
  const missing = ['command.add_principal', 'command.remove_principal'].filter((ace) => !IsPrincipalAceAllowed(self, ace));
  if (missing.length) checks.fail('ACE permissions', 'dev_discord may not give or remove access.', `Add to server.cfg above "ensure dev_discord": ${missing.map((ace) => `add_ace ${self} ${ace} allow`).join(' and ')}`);
  else checks.pass('ACE permissions', 'dev_discord can give and remove access.');

  if (IsPrincipalAceAllowed('group.dd_owner', 'dev_discord.rank.helper')) checks.pass('Permission file', 'permissions.cfg is loaded.');
  else checks.fail('Permission file', 'permissions.cfg is not loaded, so staff roles have no effect.', 'Add to server.cfg above "ensure dev_discord": exec @dev_discord/config/permissions.cfg');
}

async function checkPlayers(): Promise<void> {
  const online = permissions.online();
  const ranked = online.filter((p) => p.rank).length;
  const linked = online.filter((p) => p.discordId).length;
  checks.pass('Players', `${online.length} connected, ${linked} with a linked Discord, ${ranked} with staff access.`);
  const around = (await permissions.bypassing()).length;
  if (around) {
    checks.warn(
      'Access outside Discord',
      `${around} connected ${around === 1 ? 'player has' : 'players have'} full command access from a config file, not from a Discord role.`,
      'See "Removing hardcoded staff" in docs/GUIDE.md once Discord access works.',
    );
  } else checks.pass('Access outside Discord', 'No connected player bypasses Discord.');
}

function checkHours(): void {
  const by = (way: 'game' | 'button'): string => departments.active.filter((d) => shifts.counts(d) === way).map((d) => departments.short(d)).join(', ');
  if (!departments.active.length) return;
  const [game, button] = [by('game'), by('button')];
  checks.pass('Department hours', [game && `${game}: counted while that job is active in the game.`, button && `${button}: counted with the shift buttons, because ox_core has no group with the name from community.js.`].filter(Boolean).join(' '));
}

function checkExtras(guild: Guild): void {
  const lacking = setup.optionalLacking(guild);
  if (!lacking.length) checks.pass('Extra bot permissions', 'Weekly roster copies and notification pings can be used.');
  else {
    const without = [...new Set(lacking.map((p) => p.optional))].join(' and ');
    checks.warn('Extra bot permissions', `Not given: ${lacking.map((p) => p.name).join(', ')}. The bot works without them, but not ${without}.`, `Open the invite link once more and authorize it: ${bot.inviteUrl}`);
  }
}

async function refreshRosters(guild: Guild): Promise<void> {
  try {
    await careers.reconcileAll(guild);
    await rosters.check(guild);
  } catch (error) {
    log.warn(`The rosters were not compared with Discord: ${describeError(error)}. Trying again in a minute.`);
    timers.after(60_000, () => {
      if (bot.guild === guild) void refreshRosters(guild);
    });
  }
}

async function runSetup(mode: SetupMode): Promise<SetupResult> {
  const guild = bot.guild;
  if (!guild) throw new SetupBlocked('The bot is not connected to the Discord server right now.');
  try {
    const result = await setup.run(guild, mode);
    checks.pass('Bot permissions', 'The bot has everything it needs.');
    checks.pass('Bot role position', 'The bot\'s role is above the roles it manages.');
    if (result.hidden.length) checks.warn('Setup', `The bot cannot see: ${result.hidden.join(', ')}.`, 'Give the bot View Channel in those channels.');
    else if (result.missing.length) checks.warn('Setup', `Deleted in Discord: ${result.missing.join(', ')}.`, 'An Owner can run /setup repair to bring them back.');
    else {
      const old = setup.oldNames(guild);
      const hint = old ? ` ${old} channels have the look of an older version. An Owner can use /setup restyle.` : '';
      checks.pass('Setup', `${result.created.length} created, ${result.adopted.length} recovered, ${result.existing} already in place.${hint}`);
    }
    const again = setupReady;
    setupReady = true;
    checkExtras(guild);
    await permissions.syncAll();
    void status.update();
    if (again || mode === 'repair') void refreshRosters(guild);
    return result;
  } catch (error) {
    if (error instanceof SetupBlocked) checks.fail('Setup', error.message, 'After fixing this, restart dev_discord. Setup continues where it stopped.');
    else checks.fail('Setup', `Stopped: ${describeError(error)}`, 'Restart dev_discord. Setup continues where it stopped.');
    throw error;
  }
}

async function guildReady(guild: Guild, first: boolean): Promise<void> {
  while (!databaseReady) await sleep(500);
  const current = (): boolean => bot.guild === guild;
  if (!current()) return;
  await guild.members.fetch().catch((error) => {
    log.warn(`The member list was not loaded completely: ${describeError(error)}. Trying once more in 40 seconds.`);
    timers.after(40_000, () => {
      if (current()) void guild.members.fetch().then(() => permissions.syncAll()).catch((again) => log.warn(`The member list is still incomplete: ${describeError(again)}`));
    });
  });
  if (!first && setupReady) {
    await permissions.syncAll();
    await duty.tidyRoles().catch(() => undefined);
    await refreshRosters(guild);
    return;
  }
  try {
    await runSetup('run');
  } catch (error) {
    if (!(error instanceof SetupBlocked)) log.error('Setup stopped', error);
  }
  try {
    const all = [...COMMANDS, ...communityCommands(config, styles.rosters)];
    await guild.commands.set(all);
    checks.pass('Commands', `${all.length} commands registered.`);
  } catch (error) {
    checks.fail('Commands', `Not registered: ${describeError(error)}`, `Open the invite link again so the bot may add commands: ${bot.inviteUrl}`);
  }
  await permissions.syncAll();
  await checkPlayers();
  checkHours();
  checks.print();
  const recover = async (what: string, work: () => Promise<unknown>, repeat: boolean): Promise<void> => {
    try {
      await work();
    } catch (error) {
      log.warn(`Recovering ${what} failed: ${describeError(error)}.${repeat ? ' Trying again in a minute.' : ''}`);
      if (!repeat) return;
      timers.after(60_000, () => {
        if (current()) void recover(what, work, repeat);
      });
    }
  };
  await recover('tickets', () => tickets.recover(), false);
  await recover('applications', () => applications.recover(), false);
  for (const [what, work] of [
    ['reports', () => reports.syncDiscord()],
    ['duty roles', () => duty.tidyRoles()],
    ['department records', () => careers.reconcileAll(guild)],
    ['leave', () => leave.start()],
    ['department shifts', () => shifts.considerAll()],
    ['the rosters', () => rosters.check(guild)],
  ] as const) {
    await recover(what, work, true);
  }
}

async function newMember(discordId: string): Promise<void> {
  const guild = bot.guild;
  const verified = registry.roleId('verified');
  const unverified = registry.roleId('unverified');
  if (!guild || !unverified || !guild.roles.cache.has(unverified)) return;
  try {
    const member = await guild.members.fetch(discordId);
    if (member.user.bot || (verified && member.roles.cache.has(verified))) return;
    await member.roles.add(unverified, 'New member');
    sink.push('join_log', { title: 'Joined Discord', text: `${md(member.user.username, 80)} (<@${member.id}>)` });
  } catch (error) {
    log.warn(`A new member did not get the Unverified role: ${describeError(error)}`);
  }
}

const hinted = new Set<number>();
const readyLimiter = new RateLimiter(2, 60_000);

on('playerJoining', () => {
  const src = validSource((globalThis as any).source);
  if (src === null) return;
  void permissions
    .sync(src)
    .then((p) => p && sink.push('join_log', { title: 'Joined the game', text: `${md(p.name, 64)} (ID ${src})` }))
    .catch((error) => log.error('A joining player could not be checked. They have no staff access', error));
});

on('playerDropped', (reason: unknown) => {
  const src = validSource((globalThis as any).source);
  if (src === null) return;
  hinted.delete(src);
  const access = permissions.drop(src);
  duty.left(src, access);
  shifts.left(access?.discordId);
  if (!access) return;
  sink.push('join_log', { title: 'Left the game', text: `${md(access.name, 64)} (ID ${src})`, lines: [['Reason', md(String(reason ?? ''), 200)]] });
});

const considerShift = (player: unknown): void => {
  const src = validSource(player);
  if (src !== null) void shifts.consider(src).catch((error) => log.warn(`A department shift could not be checked: ${describeError(error)}`));
};

on('ox:playerLoaded', (player: unknown) => {
  const src = validSource(player);
  if (src !== null) duty.characterLoaded(src);
  considerShift(player);
});
on('ox:setActiveGroup', considerShift);
on('ox:setGroup', considerShift);
on('ox:playerLogout', considerShift);

onNet('dev_discord:ready', () => {
  const src = validSource((globalThis as any).source);
  if (src === null || !readyLimiter.allow(String(src))) return;
  duty.clientReady(src);
  if (hinted.has(src)) return;
  hinted.add(src);
  void permissions.sync(src).then((p) => {
    if (p && !p.discordId && config.permissions.showLinkingHint) return notifyPlayer(src, 'Link your Discord', config.permissions.linkingSteps, 'inform');
    return undefined;
  }).catch(() => undefined);
});

function punishment(event: string, title: string, target: (data: any) => string): void {
  on(`txAdmin:events:${event}`, (data: any) => {
    if (!data || typeof data !== 'object') return;
    const expires = Number(data.expiration);
    sink.push('punishment_log', {
      title,
      level: 'warn',
      lines: [
        ['Player', md(target(data), 80)],
        ['By', md(data.author ?? data.revokedBy ?? 'txAdmin', 80)],
        ['Reason', md(data.reason ?? data.actionReason ?? '', 500)],
        ['Length', event === 'playerBanned' ? (expires > 0 ? `until <t:${Math.floor(expires)}:f>` : 'permanent') : ''],
        ['txAdmin ID', md(data.actionId ?? '', 40)],
      ],
    });
  });
}
const nameOf = (id: unknown): string => {
  const src = validSource(id);
  return src === null ? 'Everyone' : stripColors(String(GetPlayerName(String(src)) || `ID ${src}`));
};
punishment('playerBanned', 'Player banned', (d) => String(d.targetName ?? 'Unknown'));
punishment('playerWarned', 'Player warned', (d) => String(d.targetName ?? 'Unknown'));
punishment('playerKicked', 'Player kicked', (d) => nameOf(d.target));
punishment('actionRevoked', 'Punishment removed', (d) => String(d.playerName || 'Unknown'));

on('txAdmin:events:serverShuttingDown', () => {
  void status.offline('The server is restarting or was stopped by staff.');
  void Promise.allSettled([duty.closeAll('Server stopped'), shifts.closeAll('Server stopped')]).then(() => sink.flush());
});

on('onResourceStart', (name: string) => {
  if (name === 'vMenu.Enhanced' && permissions.online().length) checks.pass('vMenu', `Running, ${resourceVersion(name)}.`);
});

on('onResourceStop', (name: string) => {
  if (name !== RESOURCE) {
    registered.forget(name);
    duty.reporterStopped(name);
    return;
  }
  timers.clear();
  duty.freeze();
  shifts.freeze();
  rosters.stop();
  permissions.stopNow();
  void bot.stop();
});

RegisterCommand(
  'dev_discord_report',
  (source: number) => {
    if (source !== 0) return;
    checkServer();
    void (async () => {
      try {
        await db.query('SELECT 1 AS ok');
        if (databaseReady) checks.pass('Database', 'Connected and up to date.');
      } catch (error) {
        checks.fail('Database', describeError(error), 'Check that your database is running and that oxmysql shows no errors.');
      }
      if (bot.healthy()) checks.pass('Bot login', 'Online.');
      else if (checks.level('Bot login') === 'PASS') checks.warn('Bot login', 'Not connected to Discord right now.', 'It reconnects by itself. If this stays, check status.discord.com.');
      await checkPlayers();
      checks.print();
    })().catch((error) => log.error('The report failed', error));
  },
  true,
);

const exportFunction = fxExports();
exportFunction('hasPermission', (source: unknown, permission: unknown) => permissions.hasPermission(source, permission));
exportFunction('getStaffRole', (source: unknown) => permissions.get(validSource(source) ?? 0)?.rank ?? null);
exportFunction('getMemberRoles', (source: unknown) => [...(permissions.get(validSource(source) ?? 0)?.roles ?? [])]);
exportFunction('isOnDuty', (source: unknown) => duty.isOnDuty(permissions.get(validSource(source) ?? 0)?.discordId));
exportFunction('refreshPlayer', (source: unknown) => {
  const src = validSource(source);
  if (src === null || !permissions.get(src)) return false;
  void permissions.sync(src).catch((error) => log.error('refreshPlayer failed', error));
  return true;
});

exportFunction('getStatus', () => ({
  version: resourceVersion(RESOURCE),
  ready: duty.ready,
  discord: bot.healthy() ? 'online' : checks.level('Bot token') === 'FAIL' || checks.level('Discord server') === 'FAIL' ? 'off' : 'connecting',
  automaticDuty: config.duty.automatic,
}));

const CERTAINTY: Record<AccessSource, string> = { live: 'confirmed', cached: 'recent', expired: 'unsure', not_member: 'not_member', unlinked: 'unlinked' };

exportFunction('getAccess', (source: unknown) => {
  const src = validSource(source);
  if (src === null || !DoesPlayerExist(String(src))) return null;
  const p = permissions.get(src);
  const emergency = p?.rank !== 'owner' && Boolean(IsPlayerAceAllowed(String(src), 'dev_discord.rank.owner'));
  const rank = emergency ? 'owner' : (p?.rank ?? null);
  return {
    ready: duty.ready,
    certainty: p ? CERTAINTY[p.source] : 'starting',
    rank,
    rankName: rank ? config.roles[rank].name : null,
    level: rankLevel(rank),
    emergency,
    roles: [...(p?.roles ?? [])],
    linked: Boolean(p?.discordId),
    duty: duty.view(p?.discordId),
  };
});

exportFunction('registerPermissions', (list: unknown) => registered.register(String(GetInvokingResource() ?? ''), list, (rank, name) => Boolean(IsPrincipalAceAllowed(`group.dd_${rank}`, name))));
exportFunction('log', (entry: unknown) => outside.write(String(GetInvokingResource() ?? ''), entry));
exportFunction('setIdle', (source: unknown, idle: unknown, forMs: unknown) => {
  const id = permissions.get(validSource(source) ?? 0)?.discordId;
  return Boolean(id) && duty.setIdle(id!, idle === true, Number(forMs) || 0, String(GetInvokingResource() ?? ''));
});

function answering(name: string, work: (...args: unknown[]) => Promise<unknown>): void {
  exportFunction(name, (...args: unknown[]) => {
    const reply = args.pop();
    if (typeof reply !== 'function') throw new Error(`${name} needs a function as its last argument`);
    const send = (answer: object): void => void onMain(() => reply(answer)).catch((error) => log.warn(`${name} could not answer: ${describeError(error)}`));
    work(...args).then(
      (data) => send({ ok: true, data: data ?? null }),
      (error) => {
        if (!(error instanceof UserError)) log.error(`${name} failed`, error);
        send({ ok: false, message: error instanceof UserError ? error.message : 'Something went wrong. Please try again.' });
      },
    );
  });
}

const staffPlayer = (source: unknown): { discordId: string; name: string } => {
  const p = permissions.get(validSource(source) ?? 0);
  if (!p?.rank || !p.discordId) throw new UserError('Only staff with a linked Discord can use duty.');
  return { discordId: p.discordId, name: p.name };
};
answering('clockOn', async (source) => {
  const p = staffPlayer(source);
  await duty.start(p.discordId, p.name);
});
answering('clockOff', async (source) => {
  const p = staffPlayer(source);
  return duty.pause(p.discordId, p.name);
});
answering('getDutyHours', async (source) => duty.hours(staffPlayer(source).discordId));
answering('getStaffActivity', async (days) => {
  const list = await duty.activity(Math.min(365, Math.max(1, Math.floor(Number(days)) || 7)));
  return list.map(({ discordId, ...hours }) => {
    const member = bot.guild?.members.cache.get(discordId);
    const roles = member ? registry.roleKeys(member.roles.cache.keys()) : [];
    const rank = highestRank(roles);
    return { ...hours, name: stripColors(member?.displayName ?? 'Former member'), rank, rankName: rank ? config.roles[rank].name : null };
  });
});
answering('getReports', (source, filter) => reports.listFor(source, filter));
answering('handleReport', (source, id, action, text) => reports.handleFor(source, id, action, text));

async function begin(): Promise<void> {
  await onMain(checkServer);

  for (let attempt = 1; !databaseReady; attempt++) {
    try {
      await db.connect();
      const applied = await db.migrate();
      await registry.load();
      if (isSnowflake(guildId)) {
        await styles.load();
        await members.load();
        await leave.restore();
      }
      checks.pass('Database', applied ? `Connected. ${applied} migration applied.` : 'Connected and up to date.');
      databaseReady = true;
    } catch (error) {
      checks.fail('Database', describeError(error), 'Check that ox.cfg contains a correct mysql_connection_string and that oxmysql shows no errors. dev_discord tries again every minute.');
      if (attempt === 1) checks.print();
      await sleep(60_000);
    }
  }

  await permissions.start();
  await duty.load();
  await shifts.load().catch((error) => log.warn(`Department shifts could not be loaded: ${describeError(error)}`));
  await onMain(() => emit('dev_discord:started'));

  if (!token || /PASTE|TOKEN_HERE/i.test(token)) {
    checks.fail('Bot token', 'No bot token is set yet.', 'Put your token in server.cfg: set dev_discord_token "your token". docs/GUIDE.md shows where to find it. Then restart the server.');
  } else if (!/^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/.test(token)) {
    checks.fail('Bot token', 'The value in dev_discord_token is not a bot token.', 'Copy it from discord.com/developers > your application > Bot > Reset Token. It is not the Client Secret or Public Key.');
  }
  if (!isSnowflake(guildId)) {
    checks.fail('Discord server', 'No Discord server ID is set yet.', 'In Discord turn on Settings > Advanced > Developer Mode, right-click your server icon, choose Copy Server ID, and put it in dev_discord_guild in server.cfg.');
  }
  if (checks.level('Bot token') === 'FAIL' || checks.level('Discord server') === 'FAIL') {
    await checkPlayers();
    checks.print();
    return;
  }
  log.info('Connecting to Discord.');
  bot.start();
}

void begin().catch((error) => log.error('Start-up failed', error));
