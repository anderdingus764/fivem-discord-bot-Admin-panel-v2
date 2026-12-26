import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));
const filter = process.argv.slice(2).find((a) => !a.startsWith('--'))?.toLowerCase();
const jobs = [];
for (const file of readdirSync(dir).filter((f) => f.endsWith('.test.mjs'))) {
  const source = readFileSync(dir + file, 'utf8');
  const names = [...source.matchAll(/^test\((['"])(.+?)\1/gm)].map((m) => m[2]);
  const templates = [...source.matchAll(/for \(const at of \[([\d, ]+)\]\)/g)].flatMap((m) => m[1].split(',').map((n) => `stopped at step ${n.trim()},`));
  for (const name of [...names, ...templates]) if (!filter || `${file} ${name}`.toLowerCase().includes(filter)) jobs.push({ file, name });
}

const SLOW = /test mode refuses|15 minutes|outage|connection loss|setup problems|database down|reports work|upgrade|verification|staff ranks/i;
jobs.sort((a, b) => Number(SLOW.test(b.name)) - Number(SLOW.test(a.name)));

const results = [];
const frozen = [];
async function worker() {
  for (let job; (job = jobs.shift()); ) {
    const pattern = `^${job.name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`;
    const child = spawn(process.execPath, ['--no-warnings', '--test-force-exit', '--test-reporter=spec', '--test-timeout=60000', `--test-name-pattern=${pattern}`, dir + job.file], { cwd: dir });
    const began = Date.now();
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    let stuck = false;
    const watchdog = setTimeout(() => { stuck = true; child.kill(); }, 75_000);
    const code = await new Promise((r) => child.on('close', r));
    clearTimeout(watchdog);
    if (stuck && !job.again) {
      frozen.push(job.name);
      jobs.unshift({ ...job, again: true });
      continue;
    }
    const passed = Number(/^\S+ pass (\d+)/m.exec(out)?.[1] ?? 0);
    results.push({ ...job, ok: code === 0 && passed >= 1, out, seconds: (Date.now() - began) / 1000 });
  }
}
const started = Date.now();
await Promise.all(Array.from({ length: Math.max(2, Math.min(6, Math.floor(availableParallelism() / 2))) }, worker));
for (const r of results.filter((x) => !x.ok)) console.log(`\n######## FAILED ${r.file}: ${r.name}\n${r.out.split('failing tests:').pop().split('\n').filter((l) => !/node:internal/.test(l)).slice(0, 60).join('\n')}`);
for (const name of frozen) console.log(`FROZEN and started a second time: ${name}`);
if (process.argv.includes('--times')) for (const r of [...results].sort((a, b) => b.seconds - a.seconds).slice(0, 8)) console.log(`${r.seconds.toFixed(1)} s  ${r.name}`);
console.log(`\n${results.filter((r) => r.ok).length} passed, ${results.filter((r) => !r.ok).length} failed, ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exit(results.length && results.every((r) => r.ok) ? 0 : 1);
