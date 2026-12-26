import { escapeMarkdown } from 'discord.js';

export class KeyedQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const next = previous.then(fn, fn);
    const settled = next.catch(() => undefined);
    this.tails.set(key, settled);
    void settled.then(() => {
      if (this.tails.get(key) === settled) this.tails.delete(key);
    });
    return next;
  }
}

export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly max: number, private readonly windowMs: number) {}

  allow(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 2000) this.prune(now);
    return true;
  }

  private prune(now: number): void {
    for (const [key, times] of this.hits) {
      if (times.every((t) => now - t >= this.windowMs)) this.hits.delete(key);
    }
  }
}

export class Timers {
  private readonly intervals = new Set<ReturnType<typeof setInterval>>();
  private readonly timeouts = new Set<ReturnType<typeof setTimeout>>();
  private closed = false;

  every(ms: number, fn: () => void): void {
    if (this.closed) return;
    this.intervals.add(setInterval(fn, ms));
  }

  after(ms: number, fn: () => void): void {
    if (this.closed) return;
    const handle = setTimeout(() => {
      this.timeouts.delete(handle);
      fn();
    }, ms);
    this.timeouts.add(handle);
  }

  clear(): void {
    this.closed = true;
    for (const t of this.intervals) clearInterval(t);
    for (const t of this.timeouts) clearTimeout(t);
    this.intervals.clear();
    this.timeouts.clear();
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let handle: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        handle = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (handle) clearTimeout(handle);
  }
}

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

export function md(value: unknown, max = 1000): string {
  const text = escapeMarkdown(cleanText(value, max), { heading: true, bulletedList: true, numberedList: true, maskedLink: true });
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

export function maskIdentifier(value: string | null): string {
  if (!value) return 'none';
  const at = value.indexOf(':');
  const prefix = at >= 0 ? value.slice(0, at + 1) : '';
  const body = at >= 0 ? value.slice(at + 1) : value;
  return body.length <= 8 ? `${prefix}****` : `${prefix}${body.slice(0, 4)}...${body.slice(-4)}`;
}

export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days) return `${days}d ${hours}h ${mins}m`;
  return hours ? `${hours}h ${mins}m` : `${mins}m`;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const discordTime = (ms: number, style: 'R' | 'f' = 'R'): string => `<t:${Math.floor(ms / 1000)}:${style}>`;

export const isSnowflake = (value: unknown): value is string => typeof value === 'string' && /^\d{15,21}$/.test(value);
