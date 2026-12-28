// gbrain-crash-test: tries to make a brain lose something. See README.md.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { same } from './cases/same.ts';
import { threeWriters } from './cases/three-writers.ts';
import { toRust } from './cases/to-rust.ts';
import { twice } from './cases/twice.ts';
import { unreadable, userNeeds } from './cases/unreadable.ts';
import { upgrade } from './cases/upgrade.ts';
import { Database, Gbrain, ROOT, RUN, type Brain, type Kind, type Skill } from './gbrain.ts';
import type { Beside } from './journal.ts';
import { judge } from './judge.ts';
import { RustBrain } from './rust.ts';
import { RustNextBrain } from './rust-next.ts';
import { hide, withoutAddresses } from './text.ts';
import { allOf, NotTested, Trial } from './trial.ts';

const OPTIONS = {
  checkout: { type: 'string' }, engines: { type: 'string', default: 'pglite' }, cases: { type: 'string' }, seeds: { type: 'string', default: '1-3' },
  lanes: { type: 'string', default: '3' },   // on Postgres a lane takes up to 30 connections, and a server allows 100 unless told otherwise
  postgres: { type: 'string', default: process.env.CRASHTEST_PG }, 'gbrain-next': { type: 'string' }, 'gbrain-engine': { type: 'string' }, from: { type: 'string' }, 'small-disk': { type: 'string' },
  report: { type: 'string' }, help: { type: 'boolean', short: 'h' }, verbose: { type: 'boolean', default: false },
} as const;
type Options = { [K in 'checkout' | 'postgres' | 'gbrain-next' | 'gbrain-engine' | 'from' | 'small-disk']?: string };
const ENGINES = ['pglite', 'postgres', 'rust', 'rust-next'] as const;
type Engine = typeof ENGINES[number];
interface Case {
  run(trial: Trial, ...others: Trial[]): Promise<void>; brain: Kind; smallDisk?: true;
  /** One run on all the engines given, to compare them. */
  together?: true;
  /** What it needs besides pages, if the engine has it. A run in which gbrain never acknowledged one of these tested only a part. */
  keeps?: readonly Beside[]; onPostgres?: 'text only';
  /** What else it does where the engine can. */
  uses?: readonly Skill[];
  /** Engines that can't do this, and why. */
  not?: Partial<Record<Engine, string>>;
  /** What is missing on this machine or this command line. */
  needs?(options: Options): string | undefined;
}
const NO_SYNC = { rust: 'gbrain-next has no sync yet', 'rust-next': 'gbrain has no sync on it yet' }, NO_IMPORT = 'gbrain has no import on it yet', NO_FACTS = 'gbrain shows no facts on it yet', NO_CLEANUP = 'gbrain has no nightly cleanup on it yet';
const ALL: readonly Beside[] = ['fact', 'take', 'grade', 'date'];
export const CASES: Record<string, Case> = {
  unreadable: { run: unreadable, brain: 'unmanaged', uses: ['sync'], not: { 'rust-next': NO_IMPORT }, needs: userNeeds },
  'cut-short': { run: cutShort, brain: 'unmanaged', uses: ['sync'], not: { 'rust-next': NO_IMPORT } },
  'full-disk': { run: fullDisk, brain: 'managed', smallDisk: true, needs: o => diskNeeds(o['small-disk']) },
  twice: { run: twice, brain: 'managed', keeps: ALL, not: { 'rust-next': NO_IMPORT } },
  'twice-unmanaged': { run: twice, brain: 'unmanaged', keeps: ALL, not: { rust: 'gbrain-next has one kind of brain', 'rust-next': NO_IMPORT } },
  renames: { run: renames, brain: 'managed', keeps: ALL, not: NO_SYNC },
  'renames-unmanaged': { run: renames, brain: 'unmanaged', keeps: ALL, onPostgres: 'text only', not: NO_SYNC },
  rewrite: { run: rewrite, brain: 'managed', keeps: ALL, uses: ['quotes'], not: { 'rust-next': NO_FACTS } },
  revert: { run: revert, brain: 'managed', keeps: ALL, not: { rust: 'gbrain-next keeps no earlier versions yet', 'rust-next': 'gbrain shows no earlier versions on it yet' } },
  'three-writers': { run: threeWriters, brain: 'managed', keeps: ['fact', 'date'] },
  kill: { run: kill, brain: 'managed' },
  clock: { run: clock, brain: 'managed', keeps: ['fact', 'grade', 'date'], not: { 'rust-next': NO_CLEANUP }, needs: clockNeeds },
  backup: { run: backup, brain: 'managed', keeps: ['fact', 'grade', 'date'], not: { postgres: 'gbrain leaves this to pg_dump', rust: 'gbrain-next has no backup yet', 'rust-next': 'gbrain has no backup of it yet' } },
  upgrade: { run: upgrade, brain: 'older', keeps: ['fact', 'date'], not: { rust: 'there is no older one', 'rust-next': 'there is no older one' }, needs: o => o.from ? undefined : '--from <older gbrain checkout>' },
  same: { run: same, brain: 'managed', together: true, keeps: [...ALL, 'link', 'tag'], uses: ['header', 'import', 'cleanup'] },
  'to-rust': {
    run: toRust, brain: 'managed', keeps: ALL, not: { rust: 'the move ends there', 'rust-next': 'gbrain-next takes only what gbrain exports' },
    needs: o => o['gbrain-next'] ? undefined : '--gbrain-next PROGRAM',
  },
  move: {
    run: move, brain: 'managed', keeps: ['fact', 'grade', 'date'], not: { postgres: 'the move starts on PGLite', rust: 'gbrain-next has no move to Postgres', 'rust-next': 'gbrain has no move from it yet' },
    needs: o => o.postgres ? undefined : '--postgres URL',
  },
};

let homes = 0;
/** One case with one seed on a new brain, or on one of each engine: gbrain notices, and refuses, a managed brain that was copied. */
async function runOne(engines: readonly Engine[], name: string, seed: string, folder: string, o: Options) {
  const it = CASES[name]!, began = performance.now(), leftovers: (() => Promise<void> | void)[] = [], trials: Trial[] = [];
  let broke: string | undefined, untested: string | undefined; const left: string[] = [];
  try {
    const unfit = it.smallDisk && diskNeeds(o['small-disk']); if (unfit) throw new Error(`the small disk has changed: it needs ${unfit}`);
    const place = it.smallDisk ? mkdtempSync(join(o['small-disk']!, `crash-test-${RUN}-`)) : folder;
    const brains = await allOf(engines.map(async (engine): Promise<Brain> => {
      // A short name: the Rust engines have a socket in there, and its whole path may be 103 characters long.
      const home = join(place, String(++homes)), all = it.smallDisk ? place : home; leftovers.push(() => { killBelow(home); try { rmSync(all, { recursive: true, force: true }); } catch (error) { throw new Error(`${all} is still there: ${(error as Error).message}`); } });
      const database = engine === 'postgres' ? new Database(o.postgres!) : undefined; if (database) { leftovers.push(() => database.drop()); await database.create(); }
      if (engine === 'rust') return RustBrain.create(o['gbrain-next']!, home);
      if (engine === 'rust-next') return RustNextBrain.create(o.checkout!, o['gbrain-engine']!, home);
      return Gbrain.create(engine, it.brain === 'older' ? o.from! : o.checkout!, home, it.brain, database);
    }));
    for (const brain of brains) {
      const trial = new Trial(brain, name, seed, folder, { checkout: o.checkout!, postgres: o.postgres, next: o['gbrain-next'] }, leftovers), { journal } = trial; trials.push(trial);
      leftovers.push(() => { try { journal.close(); } catch (error) { throw new Error(`the journal ${journal.path} may lack its last lines: ${(error as Error).message}`); } });
    }
    const [first, ...others] = trials as [Trial, ...Trial[]]; await it.run(first, ...others);
    if (!it.together) await first.search();   // `same` reads and searches by itself: it compares more
    for (const trial of trials) {
      const { brain, journal: { entries } } = trial, changes = entries.filter(entry => !entry.record), did = changes.filter(entry => entry.answer === 'ok').length;
      const what = engines.length > 1 ? `gbrain on ${brain.engine}` : 'gbrain';
      if (!did || (!it.smallDisk && did < changes.length / 2)) throw new NotTested(`${what} acknowledged only ${did} of ${changes.length} changes to pages`);
      const missing = brain.engine === 'postgres' && it.onPostgres ? [] : it.keeps?.filter(kind => brain.can.includes(kind) && !entries.some(entry => entry.record === kind && entry.answer === 'ok')) ?? [];
      if (missing.length) throw new NotTested(`${what} never acknowledged a ${missing.join(' or a ')}`);
    }
  } catch (error) { if (error instanceof NotTested) untested = error.message; else broke = withoutAddresses(String((error as Error).stack ?? error)); }
  finally { for (const clear of leftovers) try { await clear(); } catch (error) { left.push(withoutAddresses(`couldn't clear up: ${(error as Error).message}`)); } }
  // An answer that came after the last reading of a page, a refusal for example, can show that what was read then can't be right.
  for (const trial of trials) trial.add('at the end', judge(trial.journal));
  const entries = trials.flatMap(trial => trial.journal.entries), refused = entries.filter(entry => entry.answer === 'refused'), open = entries.filter(entry => !entry.answer || entry.answer === 'unknown');
  const acknowledged = new Set(entries.filter(entry => entry.answer === 'ok').map(entry => entry.op)), cleanupError = left.length ? left.join('\n') : undefined;
  const lacks = (brains: Iterable<Brain>) => [...brains].flatMap(brain => { const skills = [...it.keeps ?? [], ...it.uses ?? []].filter(skill => !brain.can.includes(skill)); return skills.length ? [`${skills.join(', ')} on ${brain.engine}`] : []; });
  return {
    engine: engines.join(','), case: name, seed, seconds: Math.round((performance.now() - began) / 100) / 10,
    findings: trials.flatMap(({ findings }) => findings), broke: broke ?? cleanupError, untested, cleanupError,
    /** What is still there of this run, because it couldn't be cleared away, one by one. */
    left,
    /** What the case would do, and an engine can't; and what wasn't looked at in the brain that another one became. */
    without: lacks(trials.map(trial => trial.brain)), unchecked: lacks(trials.flatMap(trial => [...trial.looked.values()])),
    only: trials.some(trial => trial.brain.engine === 'postgres') ? it.onPostgres : undefined,
    apart: trials.flatMap(trial => trial.apart),
    requests: entries.length, never: [...new Set(entries.map(entry => entry.op))].filter(op => !acknowledged.has(op)),   // a reading may have shown it all the same
    refused: refused.length, unanswered: open.length,
    said: [...trials.flatMap(trial => trial.said), ...[...refused, ...open.slice(0, 5)].map(({ op, slug, said, answer }) => `${answer === 'refused' ? answer : 'no answer'}: ${op} ${slug}: ${said?.slice(0, 200) ?? 'it said nothing'}`)],
  };
}
type Row = Awaited<ReturnType<typeof runOne>>;
const USAGE = `usage: bun crash-test.ts --checkout <gbrain folder> [--engines ${ENGINES.join(',')}] [--seeds 1-20] [--lanes 3] [--report FILE] [--verbose]
  [--postgres URL] [--gbrain-next PROGRAM] [--gbrain-engine PROGRAM] [--from <older gbrain folder>] [--small-disk FOLDER]
  [--cases ${Object.keys(CASES).join(',')}]`;

if (import.meta.main) {
  const stop = (why: string): never => { console.error(`${why}\n${USAGE}`); process.exit(2); };
  const { values: o } = (() => { try { return parseArgs({ options: OPTIONS }); } catch (error) { return stop((error as Error).message); } })();
  if (o.help) stop('gbrain-crash-test');
  const engines = [...new Set(o.engines.split(','))] as Engine[], names = [...new Set(o.cases?.split(',') ?? Object.keys(CASES))];
  const [first, last = first] = o.seeds.split('-').map(Number) as [number, number?];
  for (const engine of engines) if (!ENGINES.includes(engine)) stop(`no engine "${engine}"`);
  for (const name of names) if (!CASES[name]) stop(`no case "${name}"`);
  if (!(Number(o.lanes) >= 1)) stop(`lanes are a number from 1, not "${o.lanes}"`);
  if (!(first >= 0 && last >= first)) stop(`seeds are a number or two, like 1-20, not "${o.seeds}"`);
  if (engines.some(engine => engine !== 'rust') && !o.checkout) stop('give a gbrain folder with --checkout');
  if (engines.includes('postgres') && !o.postgres) stop('postgres: give a server with --postgres');
  if (o.report && existsSync(o.report)) stop(`${o.report} is there already`);
  for (const [engine, key] of [['rust', 'gbrain-next'], ['rust-next', 'gbrain-engine']] as const) if (engines.includes(engine) && !o[key]) stop(`${engine}: give the built program with --${key}`);
  for (const key of ['checkout', 'from', 'gbrain-next', 'gbrain-engine', 'small-disk'] as const) if (o[key]) o[key] = resolve(o[key]);

  for (const key of ['checkout', 'from'] as const) if (o[key] && !existsSync(join(o[key], 'src/cli.ts'))) stop(`${o[key]} is no gbrain checkout: it has no src/cli.ts`);
  for (const key of ['gbrain-next', 'gbrain-engine'] as const) if (o[key] && !existsSync(o[key])) stop(`there is no ${o[key]}`);

  if (o.postgres) hide(o.postgres);
  const root = ROOT; mkdirSync(root);
  console.log(`working in ${root}${o.postgres ? `, and in databases crashtest_${RUN}_*` : ''}`);
  const rows: Row[] = [], skipped: { engine: string; case: string; why: string }[] = [], one = (name: string) => !CASES[name]!.together;
  const jobs = [...engines.flatMap(engine => names.filter(one).map(name => ({ engines: [engine], name }))), ...names.filter(name => !one(name)).map(name => ({ engines, name }))].flatMap(({ engines, name }) => {
    const never = CASES[name]!.not?.[engines[0]!], missing = CASES[name]!.together && engines.length < 2 ? 'two engines or more in --engines' : CASES[name]!.needs?.(o);
    if (!never && !missing) return Array.from({ length: last - first + 1 }, (_, i) => ({ engines, name, seed: String(first + i) }));
    skipped.push({ engine: engines.join(','), case: name, why: never ? `not supported: ${never}` : `not tested: it needs ${missing}` }); return [];
  });
  for (const one of skipped) console.log(`skip  ${one.engine} ${one.case} ${one.why}`);
  // Without the address of the Postgres server: it may hold a password.
  const quoted = (word: string) => /^[\w./:=@,-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
  const again = ({ engine, case: name, seed }: Row) => {
    const { brain, smallDisk } = CASES[name]!, words = ['bun', 'crash-test.ts', '--engines', engine, '--cases', name, '--seeds', seed, '--verbose'];
    const on = engine.split(','); if (on.some(one => one !== 'rust')) words.push('--checkout', o.checkout!); if (on.includes('rust') || name === 'to-rust') words.push('--gbrain-next', o['gbrain-next']!); if (on.includes('rust-next')) words.push('--gbrain-engine', o['gbrain-engine']!);
    if (brain === 'older') words.push('--from', o.from!); if (smallDisk) words.push('--small-disk', o['small-disk']!);
    return words.map(quoted).join(' ') + (on.includes('postgres') || name === 'move' ? ' --postgres "$CRASHTEST_PG"' : '');
  };
  const wrong = (row: Row) => !!row.broke || row.findings.length > 0;
  const tell = (row: Row) => {
    const how = row.broke ? 'BROKE' : row.findings.length ? 'FAIL ' : row.untested ? 'void ' : 'ok   ';
    console.log(`${how} ${row.engine} ${row.case} seed ${row.seed}: ${row.requests} requests, ${row.refused} refused, ${row.unanswered} without an answer, ${row.seconds} s`
      + (row.never.length ? `; never acknowledged: ${row.never.join(', ')}` : '') + (row.without.length ? `; not supported: ${row.without.join('; ')}` : '') + (row.unchecked.length ? `; not checked: ${row.unchecked.join('; ')}` : '') + (row.only ? `; ${row.only} on postgres` : ''));
    for (const one of row.findings.slice(0, 8)) console.log(`        ${one.check}: ${one.slug} ${one.what} (${one.during})`);
    if (row.findings.length > 8) console.log(`        and ${row.findings.length - 8} more`);
    for (const one of row.apart.slice(0, 5)) console.log(`        (${one})`);
    if (row.untested) console.log(`        ${row.findings.length ? 'ended early' : 'nothing tested'}: ${row.untested}`);
    if (row.broke && row.broke !== row.cleanupError) console.log(`        ${row.broke.split('\n').slice(0, 4).join('\n        ')}`);
    for (const one of row.left) console.log(`        ${one}`);
    if (o.verbose) for (const line of row.said) console.log(`        . ${line}`);
    if (wrong(row)) console.log(`        again: ${again(row)}`);
  };
  let stopped = false;
  const work = async (queue: typeof jobs) => {
    for (let job; (job = queue.shift());) { const row = await runOne(job.engines, job.name, job.seed, root, o);
      if (stopped) { for (const one of row.left) console.error(`${row.engine} ${row.case} seed ${row.seed}: ${one}`); return; }
      rows.push(row); tell(row);
    }
  };
  const alone = jobs.filter(job => CASES[job.name]!.smallDisk), others = jobs.filter(job => !CASES[job.name]!.smallDisk);   // one run at a time may fill a disk
  // The runs that are going on notice that their programs are gone, clear up after themselves and end. A second Ctrl-C doesn't wait.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => { stopped = true; alone.length = others.length = 0; stopAll(); });
  await Promise.all(Array.from({ length: Number(o.lanes) }, () => work(others))); await work(alone);
  if (stopped) { rmSync(root, { recursive: true, force: true }); process.exit(130); }
  const failed = rows.filter(wrong).length;
  if (o.report) writeFileSync(o.report, JSON.stringify({ rows, skipped }, null, 1), { flag: 'wx' });
  if (failed) console.log(`journals: ${root}`); else rmSync(root, { recursive: true, force: true });
  const tested = (row: Row) => !row.untested || row.findings.length > 0, never = new Set(rows.map(row => `${row.engine} ${row.case}`));
  for (const row of rows) if (tested(row)) never.delete(`${row.engine} ${row.case}`);
  if (never.size) console.log(`never really tested: ${[...never].join(', ')}`);
  console.log(`runs: ${rows.length}; with something wrong: ${failed}; void: ${rows.filter(row => !tested(row)).length}; cases skipped: ${skipped.length}`);
  process.exit(failed || never.size || !rows.length ? 1 : 0);
}
