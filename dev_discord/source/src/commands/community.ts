import { SlashCommandBuilder, type RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import type { Config } from '../config/config';
import { activeDepartments } from '../setup/plan';
import { ROSTER_KEYS, rosterDepartment, type RosterKey } from '../rosters/catalog';

const person = (text: string) => (o: any) => o.setName('user').setDescription(text).setRequired(true);
const why = (needed: boolean) => (o: any) => o.setName('reason').setDescription(needed ? 'Why? It is saved in their history' : 'Why? Optional').setRequired(needed).setMinLength(3).setMaxLength(300);

export const ROSTER_NAMES = (config: Config): Record<RosterKey, string> => {
  const short = (key: RosterKey): string => config.community.departments[rosterDepartment(key)!].short;
  return { staff: 'Staff', lspd: short('lspd'), bcso: short('bcso'), sahp: short('sahp'), law: 'Law Enforcement', ems: short('ems'), fire: short('fire') };
};

export function communityCommands(config: Config, rosters: readonly RosterKey[]): RESTPostAPIChatInputApplicationCommandsJSONBody[] {
  const active = activeDepartments(config);
  const departments = active.map((d) => ({ name: config.community.departments[d].short, value: d as string }));
  const department = (text: string) => (o: any) => o.setName('department').setDescription(text).addChoices(...departments);
  const names = ROSTER_NAMES(config);
  const roster = (needed: boolean) => (o: any) =>
    o.setName('roster').setDescription(needed ? 'Which roster?' : 'Leave empty for your own').setRequired(needed).addChoices(...ROSTER_KEYS.filter((k) => rosters.includes(k)).map((k) => ({ name: names[k], value: k as string })));
  const area = (o: any) => o.setName('for').setDescription('Only needed if you are on more than one team').addChoices({ name: 'Staff', value: 'staff' }, ...departments);

  const people = [
    new SlashCommandBuilder()
      .setName('hire')
      .setDescription('Put someone on your department roster')
      .addUserOption(person('Who?'))
      .addStringOption(department('Leave empty for your own department'))
      .addStringOption((o) => o.setName('rank').setDescription('Leave empty for the lowest rank').setAutocomplete(true))
      .addStringOption(why(false)),
    new SlashCommandBuilder().setName('promote').setDescription('Move someone up one department rank').addUserOption(person('Who?')).addStringOption(why(true)).addStringOption(department('Only needed if they are in two departments')),
    new SlashCommandBuilder().setName('demote').setDescription('Move someone down one department rank').addUserOption(person('Who?')).addStringOption(why(true)).addStringOption(department('Only needed if they are in two departments')),
    new SlashCommandBuilder()
      .setName('transfer')
      .setDescription('Move someone to another division or department')
      .addUserOption(person('Who?'))
      .addStringOption((o) => o.setName('division').setDescription('A division inside their department').setAutocomplete(true))
      .addStringOption(department('Another department. Its Command has to accept'))
      .addStringOption(why(false)),
    new SlashCommandBuilder().setName('discharge').setDescription('End someone\'s service in your department').addUserOption(person('Who?')).addStringOption(why(true)).addStringOption(department('Only needed if they are in two departments')),
    new SlashCommandBuilder()
      .setName('training')
      .setDescription('Certifications of department members')
      .addSubcommand((s) => s.setName('add').setDescription('Give a certification').addUserOption(person('Who?')).addStringOption((o) => o.setName('certification').setDescription('Which one?').setRequired(true).setAutocomplete(true)).addStringOption(department('Only needed if they are in two departments')))
      .addSubcommand((s) => s.setName('remove').setDescription('Take a certification back').addUserOption(person('Who?')).addStringOption((o) => o.setName('certification').setDescription('Which one?').setRequired(true).setAutocomplete(true)).addStringOption(department('Only needed if they are in two departments')))
      .addSubcommand((s) => s.setName('list').setDescription('Show certifications').addUserOption((o) => o.setName('user').setDescription('Leave empty for yourself')).addStringOption(department('Only one department'))),
  ];

  const always = [
    new SlashCommandBuilder()
      .setName('loa')
      .setDescription('Leave of absence')
      .addSubcommand((s) => s.setName('request').setDescription('Ask for leave').addStringOption(area))
      .addSubcommand((s) => s.setName('end').setDescription('Come back early, or take a request back').addStringOption(area)),
    new SlashCommandBuilder()
      .setName('roster')
      .setDescription('Staff and department rosters')
      .addSubcommand((s) => s.setName('view').setDescription('Show a roster').addStringOption(roster(false)))
      .addSubcommand((s) =>
        s
          .setName('download')
          .setDescription('Get the roster files')
          .addStringOption(roster(false))
          .addStringOption((o) => o.setName('file').setDescription('Leave empty for all').addChoices({ name: 'Excel', value: 'xlsx' }, { name: 'PDF', value: 'pdf' }, { name: 'Picture', value: 'png' }, { name: 'CSV', value: 'csv' })),
      )
      .addSubcommand((s) => s.setName('refresh').setDescription('Update a roster now').addStringOption(roster(false)))
      .addSubcommand((s) => s.setName('history').setDescription('Show who changed what').addStringOption(roster(false)))
      .addSubcommand((s) => s.setName('restyle').setDescription('Preview three new looks, Owner only').addStringOption(roster(true)))
      .addSubcommand((s) => s.setName('settings').setDescription('Show how every roster is set up'))
      .addSubcommand((s) => s.setName('sample').setDescription('Preview a design with made-up names').addStringOption(roster(true)))
      .addSubcommand((s) => s.setName('note').setDescription('Write the note next to a member').addUserOption(person('Who?')).addStringOption((o) => o.setName('text').setDescription('Leave empty to clear it').setMaxLength(120)).addStringOption(department('Only needed if they are in two departments'))),
  ];
  return [...(active.length ? people : []), ...always].map((c) => c.toJSON());
}
