import type { Config } from '../config/config';

export interface CommandHelp {
  needs: keyof Config['minimumRank'] | 'staff' | 'senior' | 'owner' | 'member' | 'command' | null;
  command: string;
  text: string;
}

export const COMMAND_HELP: CommandHelp[] = [
  { needs: null, command: '/server status', text: 'Players, staff on duty and uptime' },
  { needs: 'member', command: '/roster view, download', text: 'See your roster or get the files' },
  { needs: 'member', command: '/loa request, end', text: 'Ask for leave, or come back early' },
  { needs: 'member', command: '/training list', text: 'See your certifications, or those of a colleague' },
  { needs: 'command', command: '/hire, /discharge', text: 'Put someone on the roster, or end their service' },
  { needs: 'command', command: '/promote, /demote, /transfer', text: 'Change a rank, division or department' },
  { needs: 'command', command: '/training add, remove', text: 'Keep certifications up to date' },
  { needs: 'command', command: '/roster refresh, history, note', text: 'Update the roster, see its history, write a note' },
  { needs: 'staff', command: '/duty on, off, hours', text: 'Pause or continue your duty and see your hours' },
  { needs: 'staff', command: '/loa request, end', text: 'Ask for leave, or come back early' },
  { needs: 'staff', command: '/roster view, download', text: 'See the staff roster or get the files' },
  { needs: 'staffView', command: '/staff list, info', text: 'See staff and their hours' },
  { needs: 'staffManage', command: '/staff add, remove, promote, demote', text: 'Manage ranks below yours' },
  { needs: 'permissionsCheck', command: '/permissions check', text: 'See why access is allowed or denied' },
  { needs: 'permissionsSync', command: '/permissions sync', text: 'Refresh in-game access now' },
  { needs: 'playerLookup', command: '/player lookup', text: 'Find a connected player' },
  { needs: 'serverAnnounce', command: '/server announce', text: 'Announce in the game and in Discord' },
  { needs: 'staff', command: '/server post', text: 'Post news in a channel you may write in, and ping its role' },
  { needs: 'ticketsHandle', command: '/ticket add, remove', text: 'Add or remove people in a ticket' },
  { needs: 'senior', command: '/roster settings, sample', text: 'Check the rosters, or preview a design with made-up names' },
  { needs: 'owner', command: '/roster restyle', text: 'Choose a new look out of three' },
  { needs: 'owner', command: '/setup preview, run, repair, restyle, status', text: 'Create, repair or restyle roles and channels' },
];
