import { EmbedBuilder } from 'discord.js';
import { accentColor, type Config } from '../config/config';
import { describeError, log } from '../core/log';
import type { LogChannel } from '../core/types';
import type { Timers } from '../core/util';

export interface LogEntry {
  title: string;
  lines?: [label: string, value: string][];
  text?: string;
  level?: 'info' | 'warn' | 'error';
}

const COLORS = { warn: 0xffb224, error: 0xe5484d };
const MAX_QUEUE = 300;

export class LogSink {
  private readonly queues = new Map<LogChannel, { embed: EmbedBuilder; tries: number }[]>();
  private flushing = false;
  private dropped = 0;

  constructor(
    private readonly config: Config,
    private readonly send: (channel: LogChannel, embeds: EmbedBuilder[]) => Promise<boolean>,
    timers: Timers,
  ) {
    timers.every(config.logs.flushSeconds * 1000, () => void this.flush());
  }

  push(channel: LogChannel, entry: LogEntry): void {
    const queue = this.queues.get(channel) ?? [];
    this.queues.set(channel, queue);
    if (queue.length >= MAX_QUEUE) {
      queue.shift();
      this.dropped++;
    }
    const embed = new EmbedBuilder()
      .setColor(entry.level && entry.level !== 'info' ? COLORS[entry.level] : accentColor(this.config))
      .setTitle(entry.title.slice(0, 200))
      .setTimestamp(new Date());
    const body = [entry.text ?? '', ...(entry.lines ?? []).filter(([, v]) => v).map(([k, v]) => `**${k}:** ${v}`)].filter(Boolean).join('\n');
    if (body) embed.setDescription(body.slice(0, 1500));
    queue.push({ embed, tries: 0 });
  }

  async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      for (const [channel, queue] of this.queues) {
        while (queue.length) {
          const batch: typeof queue = [];
          let size = 0;
          while (queue.length && batch.length < 10) {
            const length = queue[0]!.embed.length;
            if (batch.length && size + length > 5500) break;
            size += length;
            batch.push(queue.shift()!);
          }
          let sent = false;
          try {
            sent = await this.send(channel, batch.map((b) => b.embed));
          } catch (error) {
            log.warn(`Could not write to the ${channel} channel: ${describeError(error)}`);
            for (const item of batch) item.tries++;
          }
          if (!sent) {
            queue.unshift(...batch.filter((b) => b.tries < 3));
            break;
          }
        }
      }
      if (this.dropped) {
        log.warn(`${this.dropped} Discord log messages were skipped because the queue was full. The database audit log is complete.`);
        this.dropped = 0;
      }
    } finally {
      this.flushing = false;
    }
  }
}
