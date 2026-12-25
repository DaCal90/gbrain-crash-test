// gbrain-crash-test: tries to make a brain lose something. See README.md.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { killBelow, stopAll } from './agent.ts';
import { backup } from './cases/backup.ts';
import { clock, clockNeeds } from './cases/clock.ts';
import { cutShort } from './cases/cut-short.ts';
import { diskNeeds, fullDisk } from './cases/full-disk.ts';
import { kill } from './cases/kill.ts';
import { move } from './cases/move.ts';
import { renames } from './cases/renames.ts';
import { revert } from './cases/revert.ts';
import { rewrite } from './cases/rewrite.ts';
import { threeWriters } from './cases/three-writers.ts';
import { twice } from './cases/twice.ts';
import { unreadable, userNeeds } from './cases/unreadable.ts';
import { upgrade } from './cases/upgrade.ts';
import { Database, Gbrain, RUN, type Brain, type Kind } from './gbrain.ts';
import type { Kept } from './journal.ts';
import { RustBrain } from './rust.ts';
import { hide, withoutAddresses } from './text.ts';
import { NotTested, Trial } from './trial.ts';

const OPTIONS = {
  checkout: { type: 'string' }, engines: { type: 'string', default: 'pglite' }, cases: { type: 'string' }, seeds: { type: 'string', default: '1-3' },
  lanes: { type: 'string', default: '3' },   // on Postgres a lane takes up to 30 connections, and a server allows 100 unless told otherwise
  postgres: { type: 'string', default: process.env.CRASHTEST_PG }, 'gbrain-next': { type: 'string' }, from: { type: 'string' }, 'small-disk': { type: 'string' },
  report: { type: 'string' }, help: { type: 'boolean', short: 'h' }, verbose: { type: 'boolean', default: false },
} as const;
type Options = { [K in 'checkout' | 'postgres' | 'gbrain-next' | 'from' | 'small-disk']?: string };
type Engine = 'pglite' | 'postgres' | 'rust';
interface Case {
  run(trial: Trial): Promise<void>; brain: Kind; smallDisk?: true;
  /** What it keeps beside pages. A run in which gbrain never kept one of these tested only a part. */
  keeps?: readonly Kept[]; onPostgres?: 'text only';
  /** Engines that can't do this, and why. */
  not?: Partial<Record<Engine, string>>;
  /** What is missing on this machine or this command line. */
  needs?(options: Options): string | undefined;
}
const NO_SYNC = { rust: 'gbrain-next has no sync yet' }, NO_FACTS = { rust: 'gbrain-next keeps no takes and dates yet' };
const ALL: readonly Kept[] = ['fact', 'take', 'grade', 'date'];
export const CASES: Record<string, Case> = {
  unreadable: { run: unreadable, brain: 'unmanaged', not: NO_SYNC, needs: userNeeds },
  'cut-short': { run: cutShort, brain: 'unmanaged', not: NO_SYNC },
  'full-disk': { run: fullDisk, brain: 'managed', smallDisk: true, needs: o => diskNeeds(o['small-disk']) },
  twice: { run: twice, brain: 'managed', keeps: ALL, not: NO_FACTS },
  'twice-unmanaged': { run: twice, brain: 'unmanaged', keeps: ALL, not: NO_FACTS },
  renames: { run: renames, brain: 'managed', keeps: ALL, not: NO_SYNC },
  'renames-unmanaged': { run: renames, brain: 'unmanaged', keeps: ALL, onPostgres: 'text only', not: NO_SYNC },
  rewrite: { run: rewrite, brain: 'managed', keeps: ALL, not: NO_FACTS },
  revert: { run: revert, brain: 'managed', keeps: ALL, not: NO_FACTS },
  'three-writers': { run: threeWriters, brain: 'managed' },
  kill: { run: kill, brain: 'managed' },
  clock: { run: clock, brain: 'managed', keeps: ['fact', 'grade', 'date'], not: { rust: 'gbrain-next has no nightly cleanup yet' }, needs: clockNeeds },
  backup: { run: backup, brain: 'managed', keeps: ['fact', 'grade', 'date'], not: { postgres: 'gbrain leaves this to pg_dump', rust: 'gbrain-next has no backup yet' } },
  upgrade: { run: upgrade, brain: 'older', keeps: ['fact', 'date'], not: { rust: 'there is no older one' }, needs: o => o.from ? undefined : '--from <older gbrain checkout>' },
  move: {
    run: move, brain: 'managed', keeps: ['fact', 'grade', 'date'], not: { postgres: 'the move starts on PGLite', rust: 'gbrain-next has no move to Postgres' },
    needs: o => o.postgres ? undefined : '--postgres URL',
  },
};

/** One case with one seed on a new brain: gbrain notices, and refuses, a managed brain that was copied. */
async function runOne(engine: Engine, name: string, seed: string, folder: string, o: Options) {
  const it = CASES[name]!, began = performance.now(), leftovers: (() => Promise<void> | void)[] = [];
  let trial: Trial | undefined, broke: string | undefined, untested: string | undefined, cleanupError: string | undefined;
  try {
    const unfit = it.smallDisk && diskNeeds(o['small-disk']); if (unfit) throw new Error(`the small disk has changed: it needs ${unfit}`);
    const place = it.smallDisk ? mkdtempSync(join(o['small-disk']!, `crash-test-${RUN}-`)) : folder, home = join(place, `${engine}-${name}-${seed}`);
    leftovers.push(() => { killBelow(home); rmSync(it.smallDisk ? place : home, { recursive: true, force: true }); });
    const database = engine === 'postgres' ? new Database(o.postgres!) : undefined; if (database) { leftovers.push(() => database.drop()); await database.create(); }
    const brain: Brain = engine === 'rust' ? await RustBrain.create(o['gbrain-next']!, home)
      : await Gbrain.create(engine, it.brain === 'older' ? o.from! : o.checkout!, home, it.brain, database);
    trial = new Trial(brain, name, seed, folder, { checkout: o.checkout!, postgres: o.postgres }, leftovers);
    await it.run(trial); await trial.search();
    const { entries } = trial.journal, changes = entries.filter(entry => !entry.record), did = changes.filter(entry => entry.answer === 'ok').length;
    if (!did || (!it.smallDisk && did < changes.length / 2)) throw new NotTested(`gbrain did only ${did} of ${changes.length} changes to pages`);
    const missing = engine === 'postgres' && it.onPostgres ? [] : it.keeps?.filter(kind => !entries.some(entry => entry.record === kind && entry.answer === 'ok')) ?? [];
    if (missing.length) throw new NotTested(`gbrain never kept a ${missing.join(' or a ')}`);
  } catch (error) { if (error instanceof NotTested) untested = error.message; else broke = withoutAddresses(String((error as Error).stack ?? error)); }
  finally { trial?.journal.close(); for (const clear of leftovers) try { await clear(); } catch (error) { cleanupError = withoutAddresses(`couldn't clear up: ${error}`); } }
  const entries = trial?.journal.entries ?? [], refused = entries.filter(entry => entry.answer === 'refused');
  const done = new Set(entries.filter(entry => entry.answer === 'ok').map(entry => entry.op));
  return {
    engine, case: name, seed, seconds: Math.round((performance.now() - began) / 100) / 10, findings: trial?.findings ?? [], broke: broke ?? cleanupError, untested, cleanupError,
    requests: entries.length, never: [...new Set(entries.map(entry => entry.op))].filter(op => !done.has(op)),
    refused: refused.length, unanswered: entries.filter(entry => !entry.answer || entry.answer === 'unknown').length,
    said: [...trial?.said ?? [], ...refused.map(({ op, slug, said }) => `refused: ${op} ${slug}: ${said?.slice(0, 200)}`)],
  };
}
type Row = Awaited<ReturnType<typeof runOne>>;
const USAGE = `usage: bun crash-test.ts --checkout <gbrain folder> [--engines pglite,postgres,rust] [--seeds 1-20] [--lanes 3] [--report FILE] [--verbose]
  [--postgres URL] [--gbrain-next PROGRAM] [--from <older gbrain folder>] [--small-disk FOLDER]
  [--cases ${Object.keys(CASES).join(',')}]`;

if (import.meta.main) {
  const stop = (why: string): never => { console.error(`${why}\n${USAGE}`); process.exit(2); };
  const { values: o } = (() => { try { return parseArgs({ options: OPTIONS }); } catch (error) { return stop((error as Error).message); } })();
  if (o.help) stop('gbrain-crash-test');
  const engines = [...new Set(o.engines.split(','))] as Engine[], names = [...new Set(o.cases?.split(',') ?? Object.keys(CASES))];
  const [first, last = first] = o.seeds.split('-').map(Number) as [number, number?];
  for (const engine of engines) if (!['pglite', 'postgres', 'rust'].includes(engine)) stop(`no engine "${engine}"`);
  for (const name of names) if (!CASES[name]) stop(`no case "${name}"`);
  if (!(Number(o.lanes) >= 1)) stop(`lanes are a number from 1, not "${o.lanes}"`);
  if (!(first >= 0 && last >= first)) stop(`seeds are a number or two, like 1-20, not "${o.seeds}"`);
  if (engines.some(engine => engine !== 'rust') && !o.checkout) stop('give a gbrain folder with --checkout');
  if (engines.includes('postgres') && !o.postgres) stop('postgres: give a server with --postgres');
  if (o.report && existsSync(o.report)) stop(`${o.report} is there already`);
  if (engines.includes('rust') && !o['gbrain-next']) stop('rust: give the built program with --gbrain-next');
  for (const key of ['checkout', 'from', 'gbrain-next', 'small-disk'] as const) if (o[key]) o[key] = resolve(o[key]);

  for (const key of ['checkout', 'from'] as const) if (o[key] && !existsSync(join(o[key], 'src/cli.ts'))) stop(`${o[key]} is no gbrain checkout: it has no src/cli.ts`);
  if (o['gbrain-next'] && !existsSync(o['gbrain-next'])) stop(`there is no ${o['gbrain-next']}`);

  if (o.postgres) hide(o.postgres);
  const root = join(tmpdir(), `crash-test-${RUN}`); mkdirSync(root);
  console.log(`working in ${root}${o.postgres ? `, and in databases crashtest_${RUN}_*` : ''}`);
  const rows: Row[] = [], skipped: { engine: Engine; case: string; why: string }[] = [];
  const jobs = engines.flatMap(engine => names.flatMap(name => {
    const never = CASES[name]!.not?.[engine], missing = CASES[name]!.needs?.(o);
    if (!never && !missing) return Array.from({ length: last - first + 1 }, (_, i) => ({ engine, name, seed: String(first + i) }));
    skipped.push({ engine, case: name, why: never ? `not supported: ${never}` : `not tested: it needs ${missing}` }); return [];
  }));
  for (const one of skipped) console.log(`skip  ${one.engine} ${one.case} ${one.why}`);
  // Without the address of the Postgres server: it may hold a password.
  const quoted = (word: string) => /^[\w./:=@,-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
  const again = ({ engine, case: name, seed }: Row) => {
    const { brain, smallDisk } = CASES[name]!, words = ['bun', 'crash-test.ts', '--engines', engine, '--cases', name, '--seeds', seed, '--verbose'];
    words.push(...(engine === 'rust' ? ['--gbrain-next', o['gbrain-next']!] : ['--checkout', o.checkout!]));
    if (brain === 'older') words.push('--from', o.from!); if (smallDisk) words.push('--small-disk', o['small-disk']!);
    return words.map(quoted).join(' ') + (engine === 'postgres' || name === 'move' ? ' --postgres "$CRASHTEST_PG"' : '');
  };
  const tell = (row: Row) => {
    const how = row.broke ? 'BROKE' : row.findings.length ? 'FAIL ' : row.untested ? 'void ' : 'ok   ';
    console.log(`${how} ${row.engine} ${row.case} seed ${row.seed}: ${row.requests} requests, ${row.refused} refused, ${row.unanswered} without an answer, ${row.seconds} s`
      + (row.never.length ? `; never done: ${row.never.join(', ')}` : ''));
    for (const one of row.findings.slice(0, 8)) console.log(`        ${one.check}: ${one.slug} ${one.what} (${one.during})`);
    if (row.findings.length > 8) console.log(`        and ${row.findings.length - 8} more`);
    if (row.untested) console.log(`        ${row.findings.length ? 'ended early' : 'nothing tested'}: ${row.untested}`);
    if (row.broke) console.log(`        ${row.broke.split('\n').slice(0, 4).join('\n        ')}`);
    if (o.verbose) for (const line of row.said) console.log(`        . ${line}`);
    if (row.broke || row.findings.length) console.log(`        again: ${again(row)}`);
  };
  let stopped = false;
  const work = async (queue: typeof jobs) => {
    for (let job; (job = queue.shift());) { const row = await runOne(job.engine, job.name, job.seed, root, o);
      if (stopped) { if (row.cleanupError) console.error(`${row.engine} ${row.case} seed ${row.seed}: ${row.cleanupError}`); return; }
      rows.push(row); tell(row);
    }
  };
  const alone = jobs.filter(job => CASES[job.name]!.smallDisk), others = jobs.filter(job => !CASES[job.name]!.smallDisk);   // one run at a time may fill a disk
  // The runs that are going on notice that their programs are gone, clear up after themselves and end. A second Ctrl-C doesn't wait.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => { stopped = true; alone.length = others.length = 0; stopAll(); });
  await Promise.all(Array.from({ length: Number(o.lanes) }, () => work(others))); await work(alone);
  if (stopped) { rmSync(root, { recursive: true, force: true }); process.exit(130); }
  const failed = rows.filter(row => row.broke || row.findings.length).length;
  if (o.report) writeFileSync(o.report, JSON.stringify({ rows, skipped }, null, 1), { flag: 'wx' });
  if (failed) console.log(`journals: ${root}`); else rmSync(root, { recursive: true, force: true });
  const tested = (row: Row) => !row.untested || row.findings.length > 0, never = new Set(rows.map(row => `${row.engine} ${row.case}`));
  for (const row of rows) if (tested(row)) never.delete(`${row.engine} ${row.case}`);
  if (never.size) console.log(`never really tested: ${[...never].join(', ')}`);
  console.log(`${rows.length} runs, ${failed} with something wrong, ${rows.filter(row => !tested(row)).length} void, ${skipped.length} cases skipped`);
  process.exit(failed || never.size || !rows.length ? 1 : 0);
}
