globalThis.DevDiscordConfig = {
  branding: {
    serverName: 'Dev server',
    color: '#4F8CFF',
    footer: 'Dev Control',
    bannerUrl: '',
    connectUrl: '',
  },

  layout: {
    icons: true,
    separator: '┃',
    skip: [],
  },

  roles: {
    on_duty: { name: 'Staff On Duty', color: '#000000', color2: '', icon: '🟢' },
    owner: { name: 'Owner', color: '#F2B33D', color2: '#FF7A59', icon: '👑' },
    senior_admin: { name: 'Senior Admin', color: '#EF5D60', color2: '#FF9E6B', icon: '💎' },
    admin: { name: 'Admin', color: '#F58549', color2: '#FFC46B', icon: '⭐' },
    moderator: { name: 'Moderator', color: '#3DBE7B', color2: '#9BE36B', icon: '🔨' },
    helper: { name: 'Helper', color: '#3CC4C4', color2: '#7BE0B8', icon: '🤝' },
    developer: { name: 'Developer', color: '#A57CF5', color2: '#F08BD9', icon: '🔧' },
    police_lead: { name: 'Police Command', color: '#3B82F6', color2: '#8AB8FF', icon: '🚓' },
    police: { name: 'Police', color: '#6CA0F5', color2: '', icon: '🚓' },
    ems_lead: { name: 'EMS Command', color: '#EC5C93', color2: '#FFA0B8', icon: '🚑' },
    ems: { name: 'EMS', color: '#F48FB1', color2: '', icon: '🚑' },
    event_team: { name: 'Event Team', color: '#B5D84B', color2: '', icon: '🎉' },
    creator: { name: 'Content Creator', color: '#D9A066', color2: '', icon: '🎥' },
    verified: { name: 'Verified Member', color: '#A9B4C2', color2: '', icon: '' },
    unverified: { name: 'Unverified', color: '#6D7683', color2: '', icon: '' },
  },

  minimumRank: {
    staffManage: 'admin',
    staffView: 'helper',
    permissionsCheck: 'moderator',
    permissionsSync: 'admin',
    playerLookup: 'moderator',
    identifiersView: 'admin',
    serverAnnounce: 'admin',
    ticketsHandle: 'helper',
    reportsHandle: 'helper',
    applicationsReview: 'admin',
  },

  permissions: {
    outageMinutes: 10,
    showLinkingHint: true,
    linkingSteps:
      'Staff access needs a linked Discord. 1) Open the Discord desktop app and sign in. 2) Fully close FiveM. 3) Open FiveM again and rejoin.',
  },

  duty: {
    automatic: true,
    requireInGame: true,
  },

  tickets: {
    maxOpenPerPerson: 2,
    categories: [
      { id: 'support', label: 'General support', description: 'Questions and help' },
      { id: 'bug', label: 'Bug report', description: 'Something is broken' },
      { id: 'player', label: 'Player issue', description: 'A problem with another player' },
      { id: 'appeal', label: 'Appeal', description: 'Ask staff to review a punishment' },
    ],
  },

  applications: {
    cooldownDays: 14,
    staff: {
      label: 'Staff',
      questions: [
        'How old are you, and your time zone?',
        'What staff experience do you have?',
        'Why do you want to join the staff team?',
        'A friend breaks a rule. What do you do?',
        'How many hours can you give each week?',
      ],
    },
    police: {
      label: 'Police',
      questions: [
        'What is your character name?',
        'What police roleplay experience do you have?',
        'Describe how you run a traffic stop.',
        'When is force justified?',
      ],
    },
    ems: {
      label: 'EMS',
      questions: [
        'What is your character name?',
        'What medical roleplay experience do you have?',
        'How do you treat an unconscious patient?',
        'When can you play each week?',
      ],
    },
  },

  reports: {
    cooldownSeconds: 120,
    maxOpenPerPlayer: 3,
    categories: ['Cheating', 'Rule break', 'Harassment', 'Bug', 'Other'],
  },

  status: {
    updateSeconds: 60,
  },
  logs: {
    flushSeconds: 3,
  },

  text: {
    welcome: 'Good to have you here. This is the home of our FiveM community. Three quick steps and the whole server is yours.',
    rules: [
      { title: 'Respect everyone', text: 'No harassment, hate speech, threats or discrimination, in the game or in Discord.' },
      { title: 'Play fair', text: 'No cheating, exploiting or using bugs. Found a bug? Report it.' },
      { title: 'Protect privacy', text: 'Never share personal information, yours or anyone else\'s.' },
      { title: 'Keep it clean', text: 'No spam, advertising, or shocking or sexual content.' },
      { title: 'Use the right channel', text: 'Read the line at the top of a channel before you post.' },
      { title: 'Settle things in private', text: 'Do not argue about staff decisions in public channels. Open a ticket instead.' },
      { title: 'Listen to staff', text: 'Staff have the final say when the rules do not cover a situation.' },
    ],
    ruleBreaks: 'Staff choose what fits: a reminder, a warning, a kick or a ban. If you think it was wrong, open a ticket and choose Appeal.',
    verify: 'One click opens the rest of the server for you.',
    tickets: 'Need help from staff? Choose a category below. A private channel opens for you, and only you and the staff team can see it.',
    applications: 'Want to do more than play? Pick a team below. A real person reads every application, so take your time.',
    questions: [
      { question: 'How do I report a player?', answer: 'Type /report in the game. You can follow it with /myreports. Not in the game? Open a ticket in {create_ticket}.' },
      { question: 'How do I join the police, EMS or the staff team?', answer: 'Open the Applications category. Every team has its own channel with a form, for example {applications} for staff. You get a message with the decision.' },
      { question: 'I am staff, but I have no access in the game.', answer: 'Link Discord to FiveM: open the Discord desktop app and sign in, close FiveM completely, then start FiveM and join again.' },
      { question: 'I was punished and think it was wrong.', answer: 'Open a ticket in {create_ticket} and choose Appeal.' },
      { question: 'I have an idea for the server.', answer: 'Post it in {suggestions}. One idea per message.' },
    ],
  },
};
