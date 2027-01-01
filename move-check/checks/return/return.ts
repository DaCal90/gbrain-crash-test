// Did the brain really come back, and could it be got back again after that? Real commands, no network, no keys, made-up notes only. It writes the JSON of kit/INTERFACE.md.
//   as a check on the brain of a run:   bun kit/release-proof/release-proof.ts ... --check "return=bun checks/return/return.ts"
//   as a rehearsal of its own:          bun return.ts --checkout GBRAIN --engine GBRAIN_ENGINE --revision HEX --out STAGES.json [--postgres-env NAME]
// The rehearsal also loses the folder of the Rust engine before the way back, makes it again from `gbrain engine backup`, and comes back from that.
//   --backup FILE   (or RETURN_BACKUP) a backup that somebody relies on: is it one of this brain, or of an earlier one?
//   --keep FOLDER   (or RETURN_KEEP) keeps the four moments and the backups
// Exit code as release-proof.ts: 0 verified, 1 failed, 2 wrong command, 3 nobody knows, 4 unsupported.
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { killBelow, stopAll } from '../../kit/release-proof/agent.ts';
import { Database, files, Gbrain, run } from '../../kit/release-proof/gbrain.ts';
import { EXIT, SCHEMA, verdictOf, type Finding, type Stage } from '../../kit/release-proof/proof.ts';
import { Way, type Plan } from '../../kit/release-proof/release-proof.ts';
import { cut, withoutAddresses } from '../../kit/release-proof/text.ts';
import { backupIs, differing, markOf, RECOVERED, THIS_WAY, wayBack, type Moment, type Moments, type Rows } from './judge.ts';

const HERE = import.meta.dir, KIT = join(HERE, '../../kit'), env = process.env;
const { values: o } = parseArgs({ options: { checkout: { type: 'string', default: env.PROOF_CHECKOUT }, engine: { type: 'string', default: env.PROOF_ENGINE }, revision: { type: 'string', default: env.PROOF_REVISION }, out: { type: 'string', default: env.PROOF_STAGES },
  states: { type: 'string', default: env.PROOF_STATES }, backup: { type: 'string', default: env.RETURN_BACKUP }, keep: { type: 'string', default: env.RETURN_KEEP }, 'postgres-env': { type: 'string' } } });
if (!o.checkout || !o.engine || !o.revision || !o.out) { console.error('usage: bun return.ts --checkout GBRAIN --engine GBRAIN_ENGINE --revision HEX --out STAGES.json [--states FOLDER] [--backup FILE] [--keep FOLDER] [--postgres-env NAME]'); process.exit(2); }
const PAGES = join(HERE, 'pages'), checkout = resolve(o.checkout), engine = resolve(o.engine), sha = (file: string) => new Bun.CryptoHasher('sha256').update(readFileSync(file)).digest('hex'), work = mkdtempSync(join(tmpdir(), 'release-proof-')), keep = o.keep ? resolve(o.keep) : undefined;
if (keep && existsSync(keep)) { console.error(`${keep} is there already`); process.exit(2); } if (keep) mkdirSync(keep, { recursive: true });
const databases: Database[] = [], stages: Stage[] = [];
/** What stops a stage. Without a status of its own nobody knows how it would have ended. */
class Ended extends Error { constructor(readonly status: 'failed' | 'blocked' | 'unsupported', message: string, readonly findings: Finding[] = [], readonly evidence: Record<string, unknown> = {}) { super(message); } }
type Done = Partial<Omit<Stage, 'stage'>>; let ended = false;
/** `own`: a stage that says something also when one before it ended the way. */
async function stage(name: string, work: () => Promise<Done>, own = false): Promise<void> {
  if (over || (ended && !own)) { stages.push({ stage: name, status: 'not_run', why: 'a stage before this one ended the way' }); return; } const from = performance.now(); let one: Done;
  try { one = await work(); } catch (error) { if (!own) ended = true; const { status = 'blocked', findings = [], evidence = {} } = error as Partial<Ended>; one = { status: typeof status === 'string' ? status : 'blocked', why: cut(withoutAddresses(String(error instanceof Error && (error as Partial<Ended>).status ? error.message : (error as Error).stack ?? error)), 900), findings: [...findings], evidence }; }
  if (over) return; const findings = one.findings ?? []; stages.push({ stage: name, status: one.status ?? (findings.length ? 'failed' : 'verified'), ...(one.why ? { why: one.why } : {}), seconds: Math.round((performance.now() - from) / 100) / 10, findings, evidence: { ...one.evidence, rehearsal: o.states ? 'this one' : 'one of its own, in this run' } });
  const last = stages.at(-1)!; console.error(`${last.status.padEnd(11)} ${name}, ${last.seconds} s${last.why ? `: ${last.why}` : ''}`); for (const { kind, name, what } of findings) console.error(`              ${kind}: ${name}: ${what}`);
}

const json = (out: string): any => { for (const line of out.split('\n')) if (line.startsWith('{')) try { return JSON.parse(line); } catch { /* not this one */ } return undefined; };
const settings = (home: string) => JSON.parse(readFileSync(join(home, '.gbrain/config.json'), 'utf8')) as { engine: string; database_path?: string; moved_from?: { database_path?: string } };
/** gbrain in that folder. */
const at = (home: string): Gbrain => { const brain = new Gbrain('pglite', 'managed', checkout, home); brain.env.GBRAIN_RUST_NEXT_BIN = engine; brain.env.GIT_CONFIG_GLOBAL = '/dev/null'; return brain; };
async function gbrain(brain: { run(args: readonly string[]): Promise<{ code: number | null; out: string; ms: number }> }, ...args: string[]): Promise<{ said: any; seconds: number }> {
  const { code, out, ms } = await brain.run(args), said = json(out); const why = String(said?.message ?? said?.error?.message ?? out);
  // A full disk here says nothing about the brain.
  if (code !== 0) throw new Ended(/nearly full|no space left|ENOSPC/i.test(why) ? 'blocked' : 'failed', `gbrain ${args.slice(0, 2).join(' ')} ended with ${code}: ${cut(why, 500)}`); return { said, seconds: Math.round(ms / 100) / 10 };
}
async function tool(command: string[], more: Record<string, string> = {}): Promise<string> { const { code, out } = await run(command, { ...env as Record<string, string>, HOME: work, TMPDIR: work, ...more }, work); if (code !== 0) throw new Ended('blocked', `${basename(command[1] ?? command[0]!)} ended with ${code}: ${cut(withoutAddresses(out), -500)}`); return out; }

const DATA = '.gbrain/brain.pglite', LIST = (all: string) => new Set(all.split(/\s+/));
/** gbrain backup restore makes "a new independent brain": who it is, who may write into it or sign in, its settings, its requests and the files it still had to write. These are the tables that src/core/shared-skills/restore.ts and src/core/backup/quarantine.ts change on purpose. Everything else has to be as it was. */
const MADE_NEW = LIST(`config persistence_brain persistence_host_bindings persistence_source_bindings persistence_local_writers persistence_worktrees persistence_writer_protocols persistence_requests persistence_effects
  shared_skill_policies shared_skill_state shared_skill_members shared_skill_revision_leases access_tokens oauth_clients oauth_codes oauth_tokens`);
/** A row for each time that somebody read a page. Whoever looks at a brain after its backup adds some, and nothing was saved. The backup that this tool makes itself has to have these too: nobody reads in between. */
const READS = LIST('page_retrievals');
/** Where an old brain's rows are: a folder, or the name of a variable with the address of a database. */
type Where = { data: string } | { address: string };
const source = (where: Where): { args: string[]; more: Record<string, string> } => 'data' in where ? { args: ['--pglite', where.data], more: {} } : { args: ['--postgres-env', 'RETURN_DATABASE'], more: { RETURN_DATABASE: where.address } };
async function rowsOf(where: Where, name: string): Promise<Rows> {
  const file = join(work, `${name}.jsonl`), { args, more } = source(where); rmSync(file, { force: true }); await tool([process.execPath, join(KIT, 'checks/parity/exporters/export-old.ts'), '--checkout', checkout, ...args, '--state', 'returned', '--revision', o.revision!, '--rehearsal', name, '--out', file], more);
  const tables = new Map<string, Map<string, number>>(), lines = readFileSync(file, 'utf8').trim().split('\n'); if (!lines.at(-1)!.startsWith('{"end"')) throw new Ended('blocked', `the rows of ${name} were cut short`);
  for (const line of lines.slice(1, -1)) { const table = line.slice(10, line.indexOf('"', 10)), rows = tables.get(table) ?? new Map<string, number>(); tables.set(table, rows); rows.set(line, (rows.get(line) ?? 0) + 1); } rmSync(file); return tables;
}
async function look(home: string, where?: Where): Promise<Moment> {
  const rust = join(home, 'rust'), copy = join(rust, 'copy.json'), mark = join(rust, 'moved-back.json'), is = markOf(existsSync(mark) ? readFileSync(mark, 'utf8') : undefined);
  return { engine: settings(home).engine, ...is as Pick<Moment, 'marked' | 'says'>, ...(is.marked ? { marked_at: statSync(mark).mtime.toISOString() } : {}), ...(existsSync(copy) ? { copy_of: (JSON.parse(readFileSync(copy, 'utf8')) as { from?: { brain?: string } }).from?.brain } : {}), ...(where ? json(await (async () => { const { args, more } = source(where); return tool([process.execPath, join(HERE, 'moment.ts'), '--checkout', checkout, ...args], more); })()) : {}) };
}
/** `old`: where the old brain's rows were before the move, and after the way back. */
async function moments(states: string, old: (moment: 'before' | 'returned') => Where): Promise<Moments> {
  const all: Moments = {}; for (const name of ['before', 'moved', 'before_return', 'returned'] as const) { const home = join(states, name); if (existsSync(join(home, '.gbrain/config.json'))) all[name] = await look(home, name === 'before' || name === 'returned' ? old(name) : undefined); } return all;
}
const told = (all: Moments): Done => { const { way, status, why } = wayBack(all); return { status, ...(why ? { why } : {}), evidence: { way, came_back_at: all.returned?.marked_at, moments: all } }; };

/** Backs up, restores into a new folder, and holds every row and every exported page of the two against each other. */
async function recovered(brain: Gbrain, came_back_at: string | undefined, planted = false): Promise<Done & { archive: string; restored: string }> {
  const archive = join(work, 'came-back.gbrain-backup'), restored = join(work, 'restored'), made = await gbrain(brain, 'backup', 'create', '--output', archive, '--json'), made_at = String(made.said?.manifest?.created_at), blockers = (made.said?.restore_blockers ?? []) as string[];
  if (came_back_at && !(Date.parse(made_at) >= Date.parse(came_back_at))) throw new Ended('blocked', `the backup says that it is from ${made_at}, and the brain came back at ${came_back_at}`);
  const given = await gbrain(brain, 'backup', 'restore', archive, '--into', restored, '--json'); if (planted) await tool([process.execPath, join(HERE, 'take-away.ts'), checkout, join(restored, DATA)]);
  const set_aside = Number(given.said?.quarantined_jobs ?? 0), found = await held(brain, restored, set_aside); return { archive, restored, findings: [...found.findings, ...blockers.map((what): Finding => ({ kind: 'blocks_the_restore', name: 'gbrain backup create', what }))], evidence: { made_at, came_back_at, archive_sha256: sha(archive), bytes: statSync(archive).size, seconds: { backup: made.seconds, restore: given.seconds }, ...found.evidence } };
}
async function held(brain: Gbrain, restored: string, set_aside: number, new_there: ReadonlySet<string> = MADE_NEW): Promise<{ findings: Finding[]; evidence: Record<string, unknown> }> {
  const { findings, same, rows, new_here } = differing(await rowsOf({ data: join(brain.home, DATA) }, 'came-back'), await rowsOf({ data: join(restored, DATA) }, 'restored'), new_there, set_aside); if (!rows) throw new Ended('blocked', 'the brain that came back has no rows, so this shows nothing');
  const [a, b] = [['came-back', brain], ['restored', at(restored)]].map(([name, one]) => ({ folder: join(work, `export-${name as string}`), one: one as Gbrain })) as [{ folder: string; one: Gbrain }, { folder: string; one: Gbrain }];
  for (const { folder, one } of [a, b]) { rmSync(folder, { recursive: true, force: true }); await gbrain(one, 'export', '--dir', folder); } const names = (folder: string) => files(folder).filter(file => file.endsWith('.md')).map(file => relative(folder, file)), [pages, there] = [names(a.folder), new Set(names(b.folder))];
  for (const page of pages) if (!there.has(page)) findings.push({ kind: 'missing', name: page.slice(0, -3), what: 'gbrain export of the restored brain doesn\'t have it' }); else if (sha(join(a.folder, page)) !== sha(join(b.folder, page))) findings.push({ kind: 'changed', name: page.slice(0, -3), what: 'gbrain export of the restored brain has another text' });
  return { findings, evidence: { rows, tables: same, exported_pages: pages.length, new_in_a_restored_brain: new_here } };
}
/** A backup that somebody relies on, held against what came back. */
async function given(brain: Gbrain, archive: string, came_back_at: string): Promise<Done> {
  const restored = join(work, 'given'), manifest = await tool([process.execPath, '-e', `const { readBackupManifest } = await import(${JSON.stringify(join(checkout, 'src/core/backup/archive.ts'))}); const { created_at, gbrain_version } = readBackupManifest(process.argv[1]); console.log(JSON.stringify({ created_at, gbrain_version }))`, archive]), { created_at } = json(manifest) as { created_at: string };
  const { said } = await gbrain(brain, 'backup', 'restore', archive, '--into', restored, '--json'), { findings, evidence } = await held(brain, restored, Number(said?.quarantined_jobs ?? 0), new Set([...MADE_NEW, ...READS])); rmSync(restored, { recursive: true, force: true }); return { ...backupIs(created_at, came_back_at, findings), evidence: { made_at: created_at, came_back_at, archive_sha256: sha(archive), ...evidence } };
}
/** Postgres has no gbrain backup: gbrain names pg_dump. */
async function dumped(address: string): Promise<Done> {
  const file = join(work, 'came-back.dump'), copy = new Database(address), made_at = new Date().toISOString(); databases.push(copy); await tool(['pg_dump', '--format=custom', '--no-owner', '--file', file, address]); await copy.create(); await tool(['pg_restore', '--no-owner', '--exit-on-error', '--dbname', copy.url, file]);
  const was = await rowsOf({ address }, 'came-back'), is = await rowsOf({ address: copy.url }, 'restored'), { findings, same, rows, new_here } = differing(was, is, new Set()); await copy.drop(); return { findings, evidence: { by: 'pg_dump and pg_restore, which gbrain names for Postgres', made_at, archive_sha256: sha(file), rows, tables: same, new_in_a_restored_brain: new_here } };
}

/** The states of a run lie beside where they were. A brain's folder knows its own place, so one is put back there while it is asked, and what is there now waits meanwhile. Only a folder that the kit made is touched. */
async function inPlace<T>(states: string, moment: string, ask: (home: string) => Promise<T>): Promise<T> {
  const home = dirname(String(settings(join(states, 'moved')).database_path)), aside = `${home}.aside`; if (!/\/release-proof-[^/]+\/[\w-]+$/.test(home) || (existsSync(home) && lstatSync(home).uid !== process.getuid!())) throw new Ended('blocked', `${home} isn't a folder that this tool made, so it wasn't touched`); if (existsSync(aside)) throw new Ended('blocked', `${aside} is there already`);
  const had = existsSync(home); if (had) renameSync(home, aside); else mkdirSync(dirname(home), { recursive: true }); try { cpSync(join(states, moment), home, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true }); return await ask(home); } finally { killBelow(home); rmSync(home, { recursive: true, force: true }); if (had) renameSync(aside, home); else try { rmdirSync(dirname(home)); } catch { /* somebody else has something there */ } }
}
async function onThisRun(states: string): Promise<void> {
  const { PROOF_POSTGRES_BEFORE: before, PROOF_POSTGRES_RETURNED: returned } = env, old = (moment: 'before' | 'returned'): Where => before && returned ? { address: moment === 'before' ? before : returned } : { data: join(states, moment, DATA) }; let all: Moments = {};
  await stage(THIS_WAY, async () => { all = await moments(states, old); return told(all); }, true); const came = stages[0]!.status === 'verified', at_ = all.returned?.marked_at;
  // A backup of a brain that didn't come back, or of which nobody knows whether it did, is no answer to the question.
  if (!came) { stages.push({ stage: RECOVERED, status: 'not_run', why: 'nothing shows that this brain came back', evidence: { rehearsal: 'this one' } }); return; }
  await stage(RECOVERED, async () => returned ? dumped(returned) : inPlace(states, 'returned', async home => { const { archive, restored, ...done } = await recovered(at(home), at_, env.RETURN_BREAK === 'row'); if (keep) cpSync(archive, join(keep, basename(archive))); rmSync(restored, { recursive: true, force: true }); return done; }), true);
  if (o.backup) await stage('the backup that was given is of what came back', async () => inPlace(states, 'returned', home => given(at(home), resolve(o.backup!), at_!)), true);
}

/** Made-up notes in several languages, with a table, a list, a quotation and code. None has tags or an accent in its name: known faults are about these, and what is wrong here is about losing and getting back. */
const plan = JSON.parse(readFileSync(join(PAGES, 'plan.json'), 'utf8')) as Plan;
async function ofItsOwn(): Promise<void> {
  const server = o['postgres-env'] ? env[o['postgres-env']] : undefined; if (o['postgres-env'] && !server) throw new Error(`${o['postgres-env']} is empty`);
  const home = join(work, 'a'), states = join(work, 'states'), kept = join(work, 'rust-backups'), early = join(work, 'before-the-move.gbrain-backup'), another = () => { const one = new Database(server!); databases.push(one); return one; }, rust = join(home, 'rust'); let way!: Way, all: Moments = {};
  const more = async (name: string, seen: Done): Promise<Done> => ({ ...seen, evidence: { ...seen.evidence, looked: name } });
  await stage('the brain before', async () => { const database = server ? another() : undefined; await database?.create(); const brain = await Gbrain.create(database ? 'postgres' : 'pglite', checkout, home, 'managed', database); brain.env.GIT_CONFIG_GLOBAL = '/dev/null'; way = new Way(brain, engine, PAGES, plan, [], states, database, another); const seen = await way.load(); if (!server) await gbrain(brain, 'backup', 'create', '--output', early, '--json'); return seen; });
  await stage('move', async () => { const { said: _, ...done } = await way.move(['proposals'], []); return done; });
  await stage('work on the Rust engine', () => way.work(plan.on_rust, 'rust-next'));
  await stage('a lost folder of the Rust engine comes back from its backup', async () => {
    const made = await gbrain(way.brain, 'engine', 'backup', '--to', kept, '--json'); await run([engine, 'stop', rust], way.brain.env, home); rmSync(rust, { recursive: true });
    const again = await gbrain(way.brain, 'engine', 'restore', rust, '--from', kept, '--json'), seen = await way.look('rust-next'); return more('after the restore', { ...seen, evidence: { ...seen.evidence, backup: made.said?.backup, restored_from: again.said?.from, seconds: { backup: made.seconds, restore: again.seconds } } });
  });
  await stage('back', () => way.back([]));
  await stage(THIS_WAY, async () => { all = await moments(states, moment => server ? { address: way.copies.get(moment)!.url } : { data: join(states, moment, DATA) }); return told(all); }, true); if (stages.at(-1)!.status !== 'verified') ended = true;
  await stage('the same after the way back', () => way.look(way.old));
  await stage(RECOVERED, async () => {
    if (server) return dumped(way.copies.get('returned')!.url); const { archive, restored, ...done } = await recovered(way.brain as Gbrain, all.returned?.marked_at), copy = new Way(at(restored), engine, PAGES, plan, []); for (const [slug, text] of way.expected) copy.expected.set(slug, text);
    const seen = await copy.look('pglite'); if (keep) cpSync(archive, join(keep, basename(archive))); return { findings: [...done.findings!, ...seen.findings!], evidence: { ...done.evidence, pages_read_there: seen.evidence!.pages, pages_right_there: seen.evidence!.same } };
  });
  // The control: the backup from before the move is a whole one, and it isn't this brain. A tool that takes it for one can't tell.
  if (!server) await stage('the backup from before the move is told apart', async () => { const { status, why, findings = [], evidence } = await given(way.brain as Gbrain, early, all.returned!.marked_at!); return status === 'blocked' && findings.length ? { evidence: { ...evidence, told_apart_by: why, lacks: findings.length } } : { status: 'failed', why: 'this tool takes a backup from before the move for one of what came back', evidence }; });
  if (keep && existsSync(early)) cpSync(early, join(keep, basename(early))); if (keep && existsSync(states)) cpSync(states, join(keep, 'states'), { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
}

/** Stopped: every program ends, so each step that is waiting ends too, and what this made is cleared away below. Nothing is written then: a part of an answer looks like one. */
let over = false; for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => { if (over) return; over = ended = true; stopAll(); setTimeout(() => process.exit(130), 90_000).unref(); });
try { if (o.states) await onThisRun(resolve(o.states)); else await ofItsOwn(); }
// The last one first: a copy is reached through the database that it was made from.
finally { killBelow(work); for (const one of databases.reverse()) await one.drop().catch(error => console.error((error as Error).message)); rmSync(work, { recursive: true, force: true }); }
if (over) process.exit(130);
writeFileSync(o.out, `${JSON.stringify({ schema: SCHEMA, subject: { revision: o.revision, engine_sha256: sha(engine) }, stages }, null, 1)}\n`); const verdict = verdictOf(stages); console.error(`${verdict}: ${stages.filter(({ status }) => status === 'verified').length} of ${stages.length} stages are right`); process.exit(EXIT[verdict]);
