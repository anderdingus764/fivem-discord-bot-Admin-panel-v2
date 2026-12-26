import { redact } from '../core/log';

type Level = 'PASS' | 'WARN' | 'FAIL';

const ORDER = [
  'Resource name',
  'FXServer version',
  'Node.js version',
  'Configuration',
  'oxmysql',
  'ox_lib',
  'ox_core',
  'ox_inventory',
  'vMenu',
  'Database',
  'ACE permissions',
  'Permission file',
  'Bot token',
  'Server Members intent',
  'Bot login',
  'Discord server',
  'Bot permissions',
  'Bot role position',
  'Extra bot permissions',
  'Setup',
  'Commands',
  'Automatic duty',
  'Department hours',
  'Players',
  'Access outside Discord',
];

const COLOR: Record<Level, string> = { PASS: '^2', WARN: '^3', FAIL: '^1' };

export class SelfCheck {
  private readonly results = new Map<string, { level: Level; detail: string; fix?: string }>();

  pass(name: string, detail: string): void {
    this.results.set(name, { level: 'PASS', detail });
  }

  warn(name: string, detail: string, fix: string): void {
    this.results.set(name, { level: 'WARN', detail, fix });
  }

  fail(name: string, detail: string, fix: string): void {
    this.results.set(name, { level: 'FAIL', detail, fix });
  }

  level(name: string): Level | undefined {
    return this.results.get(name)?.level;
  }

  lines(color: boolean): string[] {
    const paint = (code: string, text: string): string => (color ? `${code}${text}^7` : text);
    const names = [...ORDER.filter((n) => this.results.has(n)), ...[...this.results.keys()].filter((n) => !ORDER.includes(n))];
    const out = ['================ dev_discord report ================'];
    for (const name of names) {
      const r = this.results.get(name)!;
      out.push(`${paint(COLOR[r.level], r.level)}  ${name}: ${redact(r.detail)}`);
      if (r.fix) out.push(`      Fix: ${redact(r.fix)}`);
    }
    const count = (level: Level): number => [...this.results.values()].filter((r) => r.level === level).length;
    out.push(`${count('PASS')} passed, ${count('WARN')} warnings, ${count('FAIL')} failed`);
    out.push('====================================================');
    return out;
  }

  print(): void {
    for (const line of this.lines(true)) console.log(line);
  }
}
