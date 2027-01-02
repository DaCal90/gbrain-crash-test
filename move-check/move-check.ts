#!/usr/bin/env bun
// One command, one answer: can this revision of gbrain take a brain to the Rust engine and back without losing anything?
//   cd ~/gbrain && bun /path/to/move-check.ts
// It proves what is tested, runs the checks of kit/ on new brains of its own with the pages of a made-up company, puts what they found together in the words of kit/INTERFACE.md, and says what to do about the worst of it.
import { Database } from 'bun:sqlite';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { EXIT, handedIn, openIn, SCHEMA, type Stage, type Subject } from './kit/release-proof/proof.ts';
import { OF_RETURN, returnOf } from './checks/return/judge.ts';
import { besideLine, besideOf, checksIn, counted, differing, fileOf, filesIn, grownTo, linesOf, others, ranLines, returnsBefore, runsIn, stagesIn, stillToWrite, stopHere, toolOf, type About, type Run } from './evidence.ts';
import { leftOut, limited, limitedSoFar, newLine, outcomeOf, SETUP, testedOf, type Answer } from './outcome.ts';
import { replay } from './replay.ts';
import { compare, comparedLines, serverOf, takeIn, type TakenIn } from './postgres.ts';
import { answerOf, HALF, keptAs, lastRelease, makeRoom, PARTS as PART, partsIn, roomFor, stageOf, steps, told as toldOf, tookTooLong } from './release.ts';
import { build, commitOf, dropOwn, endBelow, heard, kitIsWhole, listOf, packages, rootOf, run, shaOf, Stop, stopAll, stopped, unpack, type Engine } from './setup.ts';

const HERE = import.meta.dir, KIT = join(HERE, 'kit');
const USAGE = `usage, in a GBrain checkout with its dependencies installed: bun move-check.ts
It moves new test brains to the Rust engine and back, and says in its first line whether anything is lost. It tests the commit that is checked out, and leaves the checkout as it is.
Without options it is the release check, from PGLite. README.md says how long it took on which machine. More, when you need it:
  --full               everything: also the answers while the brain is on the Rust engine, random histories, nightly runs and backups. An hour. The options marked * belong to it and ask for it
  --minutes N          how long each part of the release check may take before it is ended, and the answer says that it wasn't finished. Without it: 45
  --input WHERE        another Git checkout, or an archive that git archive made (.tar, .tar.gz, .tgz)
  --revision COMMIT    another commit of that checkout, or the one that the archive has to be of. 12 to 40 digits
  --out FOLDER         where the result goes. Without it: move-check-COMMIT in the temporary folder. The same command again goes on after a stop, or measures anew with the same engine
  --modules FOLDER     a node_modules to use. A checkout's own is used without this. Each package is held against bun.lock
  --packages FOLDER    packed packages (.tgz) for those that differ, each held against its digest in bun.lock
* --postgres-env NAME  also the way from Postgres. The variable NAME has the address of a server that is there for this test alone and can be thrown away. This makes databases of its own on it and deletes them. Needs psql
* --database NAME      pglite or postgres: only the way from that one. postgres needs --postgres-env. Without this: PGLite, and Postgres too if there is a server.
                       none: no way at all. It puts together what --evidence has, in a second
* --check NAME=COMMAND a program that looks at the very brains of this run, once they are back (kit/INTERFACE.md). As often as you like
  --replay FOLDER      judge the saves and the way back that an earlier run recorded there once more, each for the commit it is of. Nothing else runs, and it takes seconds
* --evidence NAME=FILE what another check found on the same revision and engine (kit/INTERFACE.md). As often as you like. An outcome.json of this command stands for a database that this run doesn't test
It needs bun, git, python3 (3.11) and cargo on the PATH, and no network once cargo has the crates of the Rust engine. TMPDIR has to allow programs to run and have 2 GB free. Exit code: 0 every check ran and found nothing wrong, 1 something is lost or wrong, 2 this command is wrong, 3 not proven, 4 gbrain says that it can't, 130 stopped.`;

// What this run started and made, and nothing else: replaced below, once there is something. Every check puts this number into the names of its databases.
let clearUp = async (): Promise<void> => {}; const NUMBER = process.env.MOVE_CHECK_NUMBER = crypto.randomUUID().slice(0, 8);
// 1 says that gbrain is wrong. When this tool breaks, nobody knows.
for (const name of ['uncaughtException', 'unhandledRejection'] as const) process.on(name, error => { console.error(`NOBODY KNOWS: this tool broke. ${(error as Error)?.stack ?? error}`); sayStopped(); void stopAll().then(clearUp).finally(() => process.exit(EXIT.blocked)); });
/** What there was until then. When that can't be said either, clearing up goes on all the same. */
const sayStopped = (): void => { try { (full ? tell : tellRelease)(true); } catch (error) { console.error(`what this run had found can't be put together: ${(error as Error).stack ?? error}. Its files stay`); } };
const usage = (why: string): never => { console.error(`${why}\n${USAGE}`); process.exit(2); };
const { values: o } = (() => { try { return parseArgs({ options: { input: { type: 'string' }, minutes: { type: 'string' }, revision: { type: 'string' }, out: { type: 'string' }, modules: { type: 'string' }, packages: { type: 'string' }, 'postgres-env': { type: 'string' }, database: { type: 'string' }, replay: { type: 'string' }, evidence: { type: 'string', multiple: true, default: [] }, check: { type: 'string', multiple: true, default: [] }, full: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h', default: false } } }); } catch (error) { return usage((error as Error).message); } })();
if (o.help) { console.log(USAGE); process.exit(0); }
if (o.replay !== undefined) { if (!existsSync(o.replay)) usage(`--replay is a folder or a file with recordings: ${o.replay}`); process.exit(await replay(resolve(o.replay), KIT)); }
if (o.revision !== undefined && !/^[0-9a-f]{12,40}$/.test(o.revision)) usage('--revision is 12 to 40 hexadecimal digits');
const server = o['postgres-env'] === undefined ? undefined : process.env[o['postgres-env']]; if (o['postgres-env'] !== undefined && !server) usage(`${o['postgres-env']} is empty`);
const given = o.evidence.map(one => { const at = one.indexOf('='); if (at < 1 || !existsSync(one.slice(at + 1))) usage(`--evidence is NAME=FILE, and the file has to be there: ${one}`); const file = resolve(one.slice(at + 1)), text = readFileSync(file, 'utf8'); return [one.slice(0, at), basename(file), text, besideOf(file, text)] as const; });
if (o.database !== undefined && !['pglite', 'postgres', 'none'].includes(o.database)) usage(`--database is pglite, postgres or none, not ${o.database}`); const joins = o.database === 'none'; if (joins && (!given.length || o.check.length)) usage(given.length ? '--check needs a brain, and --database none makes none' : '--database none needs --evidence with a finished result'); if (o.database === 'postgres' && !server) usage('--database postgres needs --postgres-env with a server');
const databases = (joins ? [] : o.database ? [o.database] : ['pglite', ...(server ? ['postgres'] : [])]) as ('pglite' | 'postgres')[];
for (const one of o.check) if (!/^[^=]+=./.test(one)) usage(`--check is NAME=COMMAND: ${one}`);
/** Without an option that asks for more it is the release check (release.ts). */
const full = o.full || server !== undefined || o.database !== undefined || o.check.length > 0 || given.length > 0;
if (o.minutes !== undefined && (!/^[1-9]\d{0,3}$/.test(o.minutes) || full)) usage('--minutes is a whole number, and only for the release check, not for --full');
// A Git hook in a second worktree hands on its own repository in these, and Git goes by them before it looks at a folder. So another commit was tested than the one of --input.
for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_NAMESPACE']) delete process.env[name];
const input = await rootOf(resolve(o.input ?? '.')), named = o.revision ?? await commitOf(input) ?? usage(o.input === undefined ? 'this folder isn\'t a Git checkout. Go to your GBrain checkout first, or name one with --input' : `${o.input} doesn't say which commit it is of`);
const out = resolve(o.out ?? join(tmpdir(), `move-check-${named.slice(0, 12)}`)), asked = join(out, 'asked.json'), question = JSON.stringify({ input, revision: named, ...(o.check.length ? { check: o.check } : {}) });
if (existsSync(out) && readdirSync(out).length) { if (!existsSync(asked)) usage(`${out} is there already, and isn't a result of this tool`); if (readFileSync(asked, 'utf8').trim() !== question) usage(`${out} has the result of another question: ${readFileSync(asked, 'utf8').trim()}`); }
mkdirSync(out, { recursive: true }); // A lock that the system lets go of when this process ends, however it ends.
const lock = new Database(join(out, 'running.db')); try { lock.run('BEGIN EXCLUSIVE'); } catch { usage(`${out} is in use by another run`); }
if (full) console.error(`testing commit ${named.slice(0, 12)} of ${input}, without anything that isn't committed. Result: ${out}`);
writeFileSync(asked, `${question}\n`);
// The tree and the engine stay for the next time. What was measured doesn't: a run that got to its end is followed by a new one, and one that was stopped goes on, when it is about the same program. Its folder is chosen once that is known.
let at = '', earlier: Run[] = [], told = false, unseenBy: string[] = [], elsewhere: Stage[] = [], subject: Subject = { revision: named, engine_sha256: '' }; const NIGHTS = 'a replaced fact still says what replaced it after `gbrain dream`', brought = new Map<string, TakenIn>();

const stages: Stage[] = [], answers: Record<string, Record<string, Answer>> = {}, began = performance.now(), took = (from: number) => Math.round((performance.now() - from) / 100) / 10, temporary = mkdtempSync(join(tmpdir().startsWith('/var/folders/') ? '/private/tmp' : tmpdir(), 'mc-'));   // the folder that macOS gives is too long for the engine's socket: 103 bytes at most
process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH = join(temporary, 'bun');   // what Bun keeps of each program that it reads: otherwise it stays in ~/.bun
process.once('exit', () => { rmSync(temporary, { recursive: true, force: true }); rmSync(join(out, 'here.json'), { force: true }); lock.close(); }); // Used here, so that nobody clears the lock away before.
// A full disk looks like many other things in a check: an answer that breaks off, a program that ends. So this looks itself, and says it. Postgres and PGLite take 16 MB at a time for their log, so with less than that free the next save can fail.
const full_: { folder: string; at: string }[] = [], look = (): void => { for (const folder of [tmpdir(), out]) try { const { bavail, bsize } = statfsSync(folder); if (bavail * bsize < 16 * 2 ** 20 && !full_.some(one => one.folder === folder)) full_.push({ folder, at: new Date().toISOString() }); } catch { /* the folder is gone, and whoever needs it says so */ } }; look(); setInterval(look, 500).unref();
clearUp = async () => {
  await endBelow(temporary); if (!server || stages.some(({ evidence }) => evidence?.nothing_made)) return;
  try { const left = await dropOwn(server, NUMBER); if (left.length) console.error(`the server didn't drop ${left.join(', ')}. Delete them by hand`); }
  catch (error) { console.error(`nobody knows whether databases are left: ${String((error as Error).message).replaceAll(server, 'DATABASE')}. They would begin with crashtest_${NUMBER}_`); }
};
// Once for all of them: `timeout` sends its signal to this program and then to its group, and a second one would end the clearing up halfway.
let ending = false; for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => { if (ending) return; ending = true; console.error('stopping. What this run started and made goes first, which can take half a minute'); void heard(true).then(() => { if (at) stopHere(at); }).then(stopAll).then(sayStopped).then(clearUp).then(() => { if (at) stillToWrite(at); }).finally(() => process.exit(130)); });
const put = (stage: Stage): void => { stages.push(stage); keep(); if (!full) { progress.end(stage.stage); return; } console.error(`${stage.status.padEnd(11)} ${stage.stage}${stage.seconds === undefined ? '' : `, ${stage.seconds} s`}${stage.why ? `: ${stage.why.replace(/\s+/g, ' ')}` : ''}`); };
const show = put, hide = (text: string) => server ? text.replaceAll(server, 'DATABASE') : text;
const write = (name: string, what: object): string | undefined => { const file = join(at, name); try { writeFileSync(`${file}.part`, hide(`${JSON.stringify(what, null, 1)}\n`)); renameSync(`${file}.part`, file); return undefined; } catch (error) { rmSync(`${file}.part`, { force: true }); return (error as Error).message; } };
/** What is known so far, for somebody who finds this run after a power cut or a kill -9, when nobody starts it again: the answer that Ctrl-C would have given, and never older than what the checks have written by half a second. The long part says its lines one by one and hands them over at its end, so this looks at them itself. It can't be taken for a proof: one stage in it wasn't run. */
/** The release check says where it is, and how long it has been at it, so that nobody takes it for hung. On a screen it is one line that changes and goes away: the first line that stays is the answer. */
const progress = (() => {
  const all = SETUP.length - 1 + 5, busy = new Map<string, number>(), onScreen = Boolean(process.stderr.isTTY), since = () => { const s = Math.round((performance.now() - began) / 1_000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; }; let n = 0, over = false;
  const line = () => { const [[title, at] = ['the answer', all], ...rest] = [...busy]; return `step ${at} of ${all}, ${since()}: ${title}${rest.length ? `, and ${rest.length} more beside it` : ''}`; }, show = (text: string) => { if (over) return; if (onScreen) process.stderr.write(`\r\x1b[K${text.slice(0, (process.stderr.columns || 100) - 1)}`); else console.error(text); };
  setInterval(() => { if (!over && busy.size) show(line()); }, onScreen ? 1_000 : 60_000).unref();
  return { begin: (title: string) => { busy.set(title, ++n); show(`step ${n} of ${all}, ${since()}: ${title}`); }, end: (title: string) => { const at = busy.get(title); if (!busy.delete(title)) return; if (!onScreen) show(`step ${at} of ${all} is done, ${since()}`); }, clear: () => { if (onScreen && !over) process.stderr.write('\r\x1b[K'); over = true; } };
})();
const ENDS: Stage = { stage: 'the run got to its end', status: 'not_run' }; let isNew = false, grown = ''; const keep = (): void => { isNew = true; };
setInterval(() => {
  if (!at || told || ending) return; const now = grownTo(at); if (!isNew && now === grown) return; grown = now;
  // A fault in here isn't worth a run of an hour. What is there from before stays.
  try { isNew = write('so-far.json', full ? resultOf(true, true).result : releaseResult(true).result) !== undefined; } catch (error) { isNew = false; console.error(`so-far.json can't be written: ${(error as Error).message}`); }
}, 500).unref();
// After a kill -9 the programs of that start go on, and would run beside this one. Nobody else has their folder or their number, and the lock says that their tool is gone. What they have written stays.
const here = join(out, 'here.json'); if (existsSync(here)) {
  const was = ((): { temporary: string; number: string; server?: true } | undefined => { try { return JSON.parse(readFileSync(here, 'utf8')); } catch { return undefined; } })();
  if (typeof was?.temporary === 'string' && /^mc-\w+$/.test(basename(was.temporary)) && /^[0-9a-f]{8}$/.test(was.number)) {
    console.error('the start before this one was killed. What it left running and made goes first'); const left = runsIn(out).findLast(({ ended }) => !ended); if (left) stopHere(join(out, left.run)); await endBelow(was.temporary); rmSync(was.temporary, { recursive: true, force: true });
    if (server) try { const left = await dropOwn(server, was.number); if (left.length) console.error(`the server didn't drop ${left.join(', ')}. Delete them by hand`); } catch (error) { console.error(`nobody knows whether databases are left: ${hide(String((error as Error).message))}. They would begin with crashtest_${was.number}_`); }
    else if (was.server) console.error(`that start had a Postgres server, and this one hasn't. Its databases may still be there. Their names begin with crashtest_${was.number}_. Delete them by hand`);
  }
}
writeFileSync(here, `${JSON.stringify({ temporary, number: NUMBER, ...(server ? { server: true } : {}) })}\n`);
/** The release check has to end by itself. Building the engine took 95 to 621 seconds in 38 runs on three busy processors. */
const SETUP_MINUTES = 20;
/** One step of the setup. The first that can't be made ends it: without it nobody knows what the rest would be about. */
const setup = async <T extends { stage: Stage }>(at: number, work: () => Promise<T> | T): Promise<T | undefined> => {
  const stage = SETUP[at]!; if (stages.some(({ status, evidence }) => status === 'blocked' && !evidence?.goes_on)) { show({ stage, status: 'not_run', why: 'a step before it couldn\'t be made' }); return undefined; }
  if (!full) progress.begin(stage); const from = performance.now(); try { const got = await (full ? work() : Promise.race([work(), Bun.sleep(SETUP_MINUTES * 60_000).then(() => { throw new Stop(`it took longer than ${SETUP_MINUTES} minutes and was ended`, 'Run it again, or on a machine that has less to do'); })])); show({ ...got.stage, stage, seconds: took(from) }); return got; } catch (error) { show({ ...stopped(stage, error), seconds: took(from) }); return undefined; }
};
/** The verifier puts these names into commands as they are, so they have to be without a space or a comma. */
const short = (name: string, target: string): string => { const at = join(temporary, name); if (!existsSync(at)) symlinkSync(target, at); return at; };
const canRun = async (): Promise<void> => { for (const [folder, todo] of [[temporary, 'Set TMPDIR to a folder where they can, with 2 GB free'], [out, 'Give a folder where they can with --out']] as const) { const probe = join(folder, 'probe'); writeFileSync(probe, '#!/bin/sh\nexit 0\n'); chmodSync(probe, 0o755); const { code } = await run([probe]); rmSync(probe); if (code !== 0) throw new Stop(`programs can't run in ${folder === out ? out : tmpdir()}`, todo); } if (/[\s,'"$`\\]/.test(temporary)) throw new Stop(`${tmpdir()} has a sign in its name that the verifier can't take`, 'Set TMPDIR to a folder without spaces, commas or quotes in its name'); };

const hasPython = async (): Promise<void> => { const { code, out } = await run(['python3', '-I', '-c', 'import sys; print(sys.version.split()[0]); sys.exit(sys.version_info < (3, 11))']); if (code !== 0) throw new Stop(out.trim() ? `python3 is Python ${out.trim()}, and the checks need 3.11 or newer` : 'python3 doesn\'t run, and the checks need it', 'Install Python 3.11 or newer, and put it first on the PATH as python3'); };
const hasPsql = async (): Promise<void> => { if (server && (await run(['psql', '--version'])).code !== 0) throw new Stop('psql doesn\'t run, and the checks of a Postgres brain need it', 'Install the PostgreSQL client, so that psql is on the PATH, or leave --postgres-env out'); };
if (!joins) await setup(0, async () => { await canRun(); await hasPython(); await hasPsql(); return { stage: kitIsWhole(KIT, join(HERE, 'kit.sha256.txt')) }; });
if (server && !joins) await setup(SETUP.length - 1, () => serverOf(server, NUMBER));
const source = joins ? undefined : await setup(1, () => unpack(input, named, out)), own = join(input, 'node_modules');
if (!joins) await setup(2, async () => ({ stage: await packages(source!.tree, o.modules ?? (existsSync(own) ? own : undefined), o.packages, out) }));
const built: Engine | undefined = joins ? undefined : await setup(3, () => build(source!.tree, KIT, out, temporary));
// Pin a short --revision to the first matching commit. Two full names can share its prefix.
// A broken first file still blocks the run, but cannot hide a loss in a later result.
function joinedSubject(): Subject {
  let revision = named, engine_sha256 = '';
  for (const [, , text] of given) {
    let item; try { item = JSON.parse(text); } catch { continue; } // handedIn reports the bad file
    const id = item?.subject;
    if (item?.schema !== SCHEMA || typeof id?.revision !== 'string' || !/^[0-9a-f]{12,40}$/.test(id.revision) ||
        typeof id.engine_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(id.engine_sha256)) continue;
    if (!(id.revision.startsWith(revision) || revision.startsWith(id.revision))) continue;
    engine_sha256 ||= id.engine_sha256;
    if (engine_sha256 === id.engine_sha256 && id.revision.length > revision.length) revision = id.revision;
  }
  return { revision, engine_sha256 };
}
subject = joins ? joinedSubject() : { revision: source?.revision ?? named, engine_sha256: built ? shaOf(built.engine) : '' };
{ // A run goes on only as the same program: commit, engine, packages, Bun and this tool. Measurements of two programs are never one proof.
  const about: About | undefined = source && built ? { ...subject, rows_sha256: shaOf(built.rows), packages_sha256: String(stages.find(({ stage }) => stage === SETUP[2])?.evidence?.installed_sha256), tool_sha256: toolOf(HERE), bun: Bun.version } : undefined;
  const before = full ? runsIn(out, about) : [], goesOn = about && before.findLast(({ ended, another }) => !ended && !another); at = full ? join(out, goesOn?.run ?? `run-${Number(before.at(-1)?.run.slice(4) ?? 0) + 1}`) : (() => { for (let n = 1; ; n++) if (!existsSync(join(out, `release-${n}`))) return join(out, `release-${n}`); })(); earlier = before.filter(({ run }) => run !== goesOn?.run);
  mkdirSync(at, { recursive: true }); if (about) write('about.json', about); appendFileSync(join(at, 'starts.txt'), `${new Date().toISOString()}\n`); keep();
}
/** A name that nothing in this run has yet. What an earlier start wrote stays. */
const unused = (name: (n: number) => string): string => { for (let n = 1; ; n++) if (!existsSync(join(at, name(n)))) return join(at, name(n)); };
const inFile = (file: string, stage: Stage): Stage => ({ ...stage, evidence: { file: relative(at, file), ...stage.evidence } });
// It may be older than this run, and it is of another brain: it can show a fault, and it never says that this one came back. A finished result of this command speaks for a database that this run doesn't test.
// It is said before the long part, so that nobody waits half an hour to hear that it is of another commit. This run keeps a copy.
const taken = given.flatMap(([name, called, text], i) => { mkdirSync(join(at, 'handed-in'), { recursive: true }); const file = join(at, 'handed-in', `${i + 1}-${called}`); writeFileSync(file, text); const one = takeIn(name, `handed-in/${i + 1}-${called}`, text, subject, [...databases, ...brought.keys()]); if (!Object.keys(one.answers).length) unseenBy.push(...openIn(name, text, subject)); for (const [database, said] of Object.entries(one.answers)) { brought.set(database, one); answers[database] = said; } return one.stages.map((stage): Stage => ({ ...stage, evidence: { ...stage.evidence, file: relative(at, file) } })); });
if (joins) for (const one of taken) {
  if (!one.evidence?.measured_in || one.status !== 'verified' || !one.stage.includes('rows, ')) continue;
  const checks = one.evidence.checks, entries = checks && typeof checks === 'object' && !Array.isArray(checks) ? Object.entries(checks) : [];
  const failed = entries.find(([, value]) => value === 'fail'), open = entries.find(([, value]) => value !== 'pass' && value !== 'empty');
  if (failed || open || !entries.some(([, value]) => value === 'pass')) {
    one.status = failed ? 'failed' : 'blocked';
    one.why = failed || open ? `the result called this verified, but ${(failed ?? open)![0]} did not pass` : 'no row comparison was reported';
  }
}
taken.forEach(show);
// Its answer was written about these files. When one of them is another one now, nobody knows which of the two is right.
for (const [name, , , beside] of given) if (beside?.changed.length) show({ stage: `the files of what was handed in as ${name} are as its run left them`, status: 'blocked', why: `${beside.changed.length} of ${beside.named} are other ones now: ${beside.changed.slice(0, 5).map(({ name }) => name).join(', ')}. Hand in the folder as the run left it, or test it again`, findings: beside.changed });
elsewhere = taken.filter(({ evidence }) => evidence?.measured_in === undefined);

const parts: Record<string, string> = {}, spent: Record<string, number> = {};   // of the release check: why one has no result, and how many seconds each took
/** What the release check knows by now. */
function releaseResult(stopped: boolean) {
  let version = '';
  if (source) {
    try { version = readFileSync(join(source.tree, 'VERSION'), 'utf8').trim(); } catch { /* a partial checkout must still produce an outcome */ }
    if (!version) parts['the checkout'] = 'No readable VERSION file. Run from a GBrain checkout with its dependencies installed.';
  }
  const open = stages.filter(({ status }) => status === 'blocked'), said = at && source && built ? partsIn(at, subject, source.tree, { ...parts }) : { broken: {}, namedLimit: false }, before = lastRelease(join(HERE, 'releases'), subject.revision), answer = answerOf({ ...said, broken: { ...Object.fromEntries(open.map(({ stage, why, evidence }) => [stage, `${why}${evidence?.do ? `. ${evidence.do}` : ''}`])), ...said.broken }, diskFull: full_.length > 0 }, before), seconds = Math.round((performance.now() - began) / 1_000);
  const verdict = answer.exit === 1 ? 'failed' : answer.exit === 4 ? 'unsupported' : answer.exit === 3 || stopped ? 'blocked' : 'verified', ran = { kind: 'release check', stopped, ended: new Date().toISOString(), tool_sha256: toolOf(HERE), bun: Bun.version, disk_full: full_, part_seconds: spent, files: at ? filesIn(at) : [] };
  return { result: { schema: SCHEMA, subject, verdict, exit: EXIT[verdict], release: answer, ran, stages: [...stages, stageOf(answer, verdict), ...(stopped ? [ENDS] : [])], seconds }, answer, before, version, seconds, exit: EXIT[verdict] };
}
/** The report of the release check goes to standard output, and its first line is the answer. */
function tellRelease(stopped: boolean): void {
  if (told) return; const { result, answer, before, version, seconds, exit } = releaseResult(stopped), name = stopped ? 'so-far.json' : 'outcome.json', failed = at ? write(name, result) : undefined; if (at && !stopped && !failed) {
    rmSync(join(at, 'so-far.json'), { force: true });
    // The short comparison record cannot describe unfinished work.
    // Always retain outcome.json, including every failure seen before a stop.
    if (version && !full_.length && (answer.exit === 0 || answer.exit === 1) && !answer.not_known.length) write('release.json', keptAs(answer, version, subject.revision));
  }
  progress.clear(); console.log(toldOf(answer, { version, revision: subject.revision, before, seconds, folder: at || out, spent: { ...Object.fromEntries(stages.filter(({ seconds }) => (seconds ?? 0) >= 1).map(({ stage, seconds }) => [stage, Math.round(seconds!)])), ...spent }, ...(stopped ? { stopped: 'STOPPED before its end.' } : {}) }) + (failed ? `\nThe whole result couldn't be written: ${failed}` : '') + full_.map(({ folder, at }) => `\nDisk: ${folder} was full at ${at}. What isn't known can come from that`).join('')); process.exitCode = exit; told = true;
}
if (!full) {
  if (built && source) {
    makeRoom(at); const all = steps(short('kit', KIT), at, source.tree, built.engine, listOf(source.tree, subject.revision, out), short('engine-rows', built.rows)), waiting = [...all];
    const one = async (): Promise<void> => { for (let step = waiting.shift(); step; step = waiting.shift()) {
      const { name, title, minutes, command, env, cwd } = step, limit = Number(o.minutes ?? minutes), folder = join(temporary, name); mkdirSync(folder, { recursive: true }); progress.begin(title); const from = performance.now();
      const ran = run(command, { cwd, log: join(at, `${name}.log`), env: { ...env, TMPDIR: folder, PROOF_CHECKOUT: source.tree, PROOF_ENGINE: built.engine, PROOF_REVISION: subject.revision, PROOF_OLD_BRAIN: 'pglite', PROOF_STAGES: join(at, name === 'beside' ? 'beside-stages.json' : `${name}.json`), TZ: 'UTC', NO_COLOR: '1', GIT_CONFIG_GLOBAL: '/dev/null' } }), got = await Promise.race([ran, Bun.sleep(limit * 60_000).then(() => undefined)]), result = join(at, name === 'beside' ? 'beside.json' : name === 'over' ? 'over/result.json' : `${name}.json`), left = existsSync(result) ? readFileSync(result, 'utf8') : undefined;
      if (!got) { parts[PART[name]!] = tookTooLong(limit); await heard(); stopHere(at, name); await endBelow(folder); } else if (left === undefined || left.includes(HALF)) parts[PART[name]!] = `it ended with ${got.code} and ${left === undefined ? 'left no result' : 'didn\'t get to its end'}: ${(got.err || got.out).trim().replace(/\s+/g, ' ').slice(-300)}. Its log is ${name}.log`;
      spent[PART[name]!] = Math.round((performance.now() - from) / 1_000); rmSync(folder, { recursive: true, force: true, maxRetries: 3 }); progress.end(title); keep();
    } };
    await Promise.all(Array.from({ length: roomFor(all.length) }, one)); const other = differing(readFileSync(join(out, 'tree.sha256'), 'utf8').trimEnd().split('\n'), linesOf(source.tree, ['node_modules'])); if (other.length) parts['the tested files'] = `${other.length} of them changed while this ran: ${other.slice(0, 5).map(({ name }) => name).join(', ')}`;
  }
  await clearUp(); tellRelease(false); process.exit();
}
/** What a rehearsal wrote, once it is whole. A folder without `exit` was stopped on the way: it stays, and the next one gets another number. */
const finished = (name: string): { folder: string; done: boolean } => { for (let i = 1; ; i++) { const folder = join(at, `${name}-${i}`); if (!existsSync(folder)) return { folder, done: false }; if (/^[0134]$/.test(existsSync(join(folder, 'exit')) ? readFileSync(join(folder, 'exit'), 'utf8').trim() : '')) return { folder, done: true }; } };
/** A rehearsal that didn't get to its end, by the guide of the tested commit. A report that can't be read leaves its stage as it is. */
const byGuide = (one: Stage, folder: string): Stage => { try { return limitedSoFar(one, folder, source!.tree); } catch { return one; } };
const notRun = (names: readonly string[]) => { for (const stage of names) show({ stage, status: 'not_run', why: 'the setup didn\'t get to its end' }); };
async function rehearse(database: 'pglite' | 'postgres'): Promise<void> {
  const { folder, done } = finished(database), file = join(folder, 'result.json'), from = performance.now(), bare = (all: Stage[]) => all.map(one => ({ ...one, stage: one.stage.slice(database.length + 2) }));
  if (!done) { console.error(`            the way over and back from ${database} begins, about half an hour`); await run(['bash', join(short('kit', KIT), 'run.sh'), database, folder, '--checkout', source!.tree, '--engine', built!.engine, '--rows', short('engine-rows', built!.rows), '--files', listOf(source!.tree, subject.revision, out), ...o.check.flatMap(one => ['--check', one])], { env: { TMPDIR: temporary, DATABASE_URL: database === 'postgres' ? server : undefined }, log: `${folder}.log` }); }
  if (!existsSync(file)) { show({ stage: `${database}: over and back`, status: 'blocked', why: `the verifier left no result. Its log is ${folder}.log`, seconds: took(from), evidence: { file: `${basename(folder)}.log` } }); others(at, database, '', [], subject, byGuide).forEach(show); return; }
  const got = handedIn(database, readFileSync(file, 'utf8'), subject), verdicts = join(folder, 'verdicts.json'), judged = await run(['python3', '-I', '-B', join(KIT, 'verdicts.py'), file, '--baseline', join(KIT, 'baseline.json'), '--guides', join(source!.tree, 'docs/guides'), '--out', verdicts]);
  const said = judged.code === 0 ? (JSON.parse(readFileSync(verdicts, 'utf8')) as { answers: Record<string, Answer> }).answers : undefined, judgedBy = said ? got.map(one => limited(one, said)) : got; for (const one of judgedBy) show(inFile(join(at, fileOf(basename(folder), one, relative(at, file))), one));
  // After the limits that the guide names are taken for what they are. Before that, the dates of the return make every run a failed one, and then nobody asks whether a check is missing.
  leftOut(bare(judgedBy), database).forEach(one => show(inFile(file, { ...one, stage: `${database}: ${one.stage}` })));
  // A race that lost a save in the rehearsal before a stop and not in this one is a loss all the same.
  others(at, database, got.every(({ status }) => status === 'blocked') ? '' : basename(folder), bare(got), subject, byGuide).forEach(show);
  if (!said) { show({ stage: `${database}: the nine questions`, status: 'blocked', why: `verdicts.py ended with ${judged.code}: ${judged.err.trim().slice(-300)}` }); return; }
  answers[database] = said;
}
/** checks/nightly.py, as a stage: a fact that was replaced on the Rust engine, after the way back and after two rounds of `gbrain dream`. */
async function nights(database: 'pglite' | 'postgres'): Promise<void> {
  const name = NIGHTS, stage = `${database}: ${name}`, file = join(at, `nights-${database}.txt`), from = performance.now(), show = (one: Stage, by = file) => put(inFile(by, one));
  if (!existsSync(file)) { const log = unused(n => `nights-${database}-${n}.log`), ran = await run(['python3', '-I', '-B', join(HERE, 'checks/nightly.py'), '--kit', KIT, '--side', `this=${short('tree', source!.tree)},${short('gbrain-engine', built!.engine)}`, ...(database === 'postgres' ? ['--postgres-env', o['postgres-env']!] : [])], { env: { TMPDIR: temporary }, log }); if (!/^NIGHT /m.test(ran.out)) { show({ stage, status: 'blocked', why: (ran.out.match(/^NOTHING .*/m)?.[0] ?? ran.err.trim()).slice(-400) || `it ended with ${ran.code}`, seconds: took(from) }, log); return; } writeFileSync(file, `${subject.revision} ${subject.engine_sha256}\n${ran.out}`); }
  const text = readFileSync(file, 'utf8'); if (!text.startsWith(`${subject.revision} ${subject.engine_sha256}\n`)) { show({ stage, status: 'blocked', why: `${file} is about another revision or engine` }); return; }
  const interrupted = text.match(/^DREAM ERROR .*$/m);
  if (interrupted) { show({ stage, status: 'blocked', why: 'At least one dream command did not finish successfully. ' + interrupted[0], seconds: took(from) }); return; }
  const all = [...text.matchAll(/^NIGHT (.*)$/gm)].map(([, one]) => JSON.parse(one!) as { old_fact: string; page: string; after_the_return: string; after_dream: string; after_dream_again: string }), bad = all.filter(one => [one.after_the_return, one.after_dream, one.after_dream_again].some(said => said !== 'named'));
  // A row of a facts table that isn't there before the way back is neither right nor a lost link. nightly.py prints the table, and the stage says so instead of `verified`.
  const missing = text.match(/^MISSING ROW .*$/m)?.[0].slice(0, 900);
  show({ stage, status: bad.length ? 'failed' : missing ? 'blocked' : 'verified', ...(missing ? { why: `one case wasn't asked: ${missing}` } : {}), seconds: took(from), findings: bad.map(one => ({ kind: 'link_lost', name: one.page, what: `${one.old_fact}: ${one.after_the_return} after the return, ${one.after_dream} after the first dream, ${one.after_dream_again} after the second` })), evidence: { facts: all.length, right: all.length - bad.length } });
  // What a dream brings back by itself is what `superseded_by` says already. This answer is about what stays lost.
  const lasting = bad.filter(one => one.after_dream_again !== 'named'), kinds = lasting.map(one => one.old_fact).join(', '); if (lasting.length) (answers[database] ??= {}).nights = { status: 'failed', answer: `${lasting.length} of ${all.length} replaced facts don't name the one that replaced them, also after two rounds of \`gbrain dream\` (${kinds})`, stages: [name] };
  else if (bad.length && answers[database]?.superseded_by?.status === 'failed') answers[database].superseded_by.stages?.push(name);
}
/** checks/return, as stages: whether the brain came back in this run, by what its folders say before and after and not by exit code 0, and whether a backup made then gives it back. */
async function comesBack(database: 'pglite' | 'postgres'): Promise<void> {
  const name = `${database}: ${OF_RETURN.slice(0, -2)}`, file = join(at, `return-${database}.json`), part = `${file}.part`, from = performance.now(), read = () => handedIn(name, readFileSync(file, 'utf8'), subject);
  // An answer stays when a stopped run goes on. An open question, such as a full disk leaves, is asked again.
  if (!existsSync(file) || read().some(({ status }) => status === 'blocked' || status === 'not_run')) {
    if (existsSync(file)) renameSync(file, unused(n => `return-${database}-${n}.json`)); rmSync(part, { force: true }); const log = unused(n => `return-${database}-${n}.log`), ran = await run([process.execPath, join(HERE, 'checks/return/return.ts'), '--checkout', source!.tree, '--engine', built!.engine, '--revision', subject.revision, '--out', part, ...(database === 'postgres' ? ['--postgres-env', o['postgres-env']!] : [])], { env: { TMPDIR: temporary }, log });
    if (existsSync(part)) renameSync(part, file); else show(inFile(log, { stage: name, status: 'blocked', why: `it ended with ${ran.code} and says nothing. Its log is ${log}`, seconds: took(from) }));
  }
  const now = existsSync(file) ? read() : []; for (const one of now) show(inFile(file, one));
  returnsBefore(at, database, now.map(one => ({ ...one, stage: one.stage.slice(name.length + 2) }))).forEach(show);
}
// One database after the other. Side by side is quicker and needs too much memory: with 5 GB `gbrain init --pglite` was killed again and again.
if (!built || !source) notRun(databases.map(one => `${one}: over and back`)); else for (const one of databases) { await rehearse(one); if (stages.some(({ stage, status }) => stage === `${one}: the commands are there` && status === 'unsupported')) show({ stage: `${one}: ${NIGHTS}`, status: 'not_run', why: 'this gbrain has no such command' }); else if (stages.some(({ stage, status }) => stage === `${one}: what is tested` && status !== 'verified')) for (const name of [NIGHTS, OF_RETURN.slice(0, -2)]) show({ stage: `${one}: ${name}`, status: 'not_run', why: 'nobody would know which program that is about' }); else { await nights(one); await comesBack(one); } }
await clearUp();
if (built && source) { const other = differing(readFileSync(join(out, 'tree.sha256'), 'utf8').trimEnd().split('\n'), linesOf(source.tree, ['node_modules'])); if (other.length) show({ stage: 'the input is still this revision', status: 'blocked', why: `${other.length} files of the tested folder changed while this ran`, findings: other.slice(0, 20) }); }
/** The checks of --check that a stopped rehearsal owes: what one that was at work hadn't got to, by its own words, and each that hadn't begun. What they had found wrong is said as every other loss is. */
function unfinished(database: string, rehearsal: string, lines: readonly Stage[]): Stage[] {
  const has = (some: readonly Stage[], name: string) => some.some(({ stage }) => stage === name || stage.startsWith(`${name}: `)), begun = checksIn(at, rehearsal, lines, subject), names = o.check.flatMap(one => { const [, name = '', only] = one.match(/^([^=]+?)(?:@(pglite|postgres))?=/) ?? []; return only && only !== database ? [] : [name]; });
  return [...begun.filter(({ status }) => status === 'blocked' || status === 'not_run'), ...names.filter(name => !has(lines, name) && !has(begun, name)).map((stage): Stage => ({ stage, status: 'not_run', why: 'the run was stopped before it' }))].map(one => ({ ...one, stage: `${database}: ${one.stage}` }));
}
/** The answer: what ran, what nobody knows, and where each part can be read. `stopped`: this run didn't get to its end, so what it has found is said and the rest is named as not run. `goesOn`: it is still at work, and this is for whoever finds it when it was killed after that. */
function resultOf(stopped: boolean, goesOn = false) {
  const every = [...databases, ...brought.keys()], ours = shaOf(join(HERE, 'kit.sha256.txt')), checks = Object.fromEntries(every.map(one => [one, brought.has(one) ? brought.get(one)!.checks : ours])), all = [...stages], has = (name: string) => all.some(({ stage }) => stage === name || stage.startsWith(`${name}: `));
  if (!every.length) all.push({ stage: 'a database was tested', status: 'blocked', why: 'no file of --evidence is a finished result of this command for this commit' });
  if (stopped) {
    // By number, the newest last: a folder lists its names in any order.
    const numbered = (like: RegExp): string[] => at ? readdirSync(at).flatMap(name => { const n = name.match(like)?.[1]; return n ? [{ name, n: Number(n) }] : []; }).sort((a, b) => a.n - b.n).map(({ name }) => name) : [];
    for (const one of databases) {
      const begun = numbered(new RegExp(`^${one}-(\\d+)$`)), isDone = has(one);
      if (!isDone && begun.length) { const last = begun.at(-1)!, lines = join(at, last, 'result.txt'), got = existsSync(lines) ? stagesIn(at, `${last}/result.txt`).map(one => byGuide(one, join(at, last))) : [], were = (wanted: string) => got.filter(({ status }) => status === wanted).map(({ stage }) => stage), until_then = { right: were('verified'), wrong: were('failed'), named_by_the_guide: were('unsupported') }; all.push(inFile(existsSync(lines) ? lines : join(at, last), { stage: `${one}: over and back`, status: 'blocked', why: `it was stopped before its end${got.length ? `, after "${got.at(-1)!.stage}". Until then ${until_then.right.length} of its stages were right and ${until_then.wrong.length} wrong${until_then.named_by_the_guide.length ? `, and ${until_then.named_by_the_guide.length} had only what GBrain itself names as a limit` : ''}` : ''}`, evidence: { until_then } }), ...others(at, one, '', [], subject, byGuide), ...unfinished(one, last, got)); }
      const back = `${one}: ${OF_RETURN.slice(0, -2)}`, log = numbered(new RegExp(`^return-${one}-(\\d+)\\.log$`)).at(-1); if (!has(back) && log) all.push(inFile(join(at, log), { stage: back, status: 'blocked', why: 'it was stopped before its end' }), ...returnsBefore(at, one, []));
      for (const name of [...(isDone || begun.length ? [] : [`${one}: over and back`]), `${one}: ${NIGHTS}`, `${one}: ${OF_RETURN.slice(0, -2)}`]) if (!has(name)) all.push({ stage: name, status: 'not_run', why: 'the run was stopped before it' });
    }
    all.push(ENDS);
  }
  const compared = stopped ? undefined : compare(all, answers, checks);
  // A result of an older tool may lack a check that this one has. What it found wrong counts, and what it says is right isn't known.
  for (const one of brought.keys()) if (checks[one] !== ours) all.push({ stage: `${one}: it was tested with the checks of this tool`, status: 'blocked', why: 'its result was made with other files in kit/, so nobody knows what it didn\'t look at. Test it again with this tool, or put the results together with the tool that made them' });
  const returns = Object.fromEntries(every.map(one => [one, returnOf([...all.filter(({ stage }) => stage.startsWith(`${one}: `)).map(stage => ({ ...stage, stage: stage.stage.slice(one.length + 2) })), ...elsewhere])]));
  if (joins) for (const [database, result] of Object.entries(returns)) {
    const own = all.filter(({ stage }) => stage.startsWith(`${database}: `));
    if (own.some(({ status }) => status === 'blocked' || status === 'not_run') ||
        own.some(({ stage, status }) => stage === `${database}: the commands are there` && status === 'unsupported')) continue;
    const why = !Object.keys(answers[database]!).length ? 'the result contains no answers' :
      result.came_back === 'nobody knows' ? result.because : result.recoverable === 'nobody knows' ? result.recoverable_because : undefined;
    if (why) all.push({ stage: `${database}: the result is complete`, status: 'blocked', why });
  }
  const { verdict, exit, outcome } = outcomeOf(all, answers, every, joins), tested = testedOf(all), not_checked = [...new Set(every.flatMap(one => { if (brought.has(one)) return brought.get(one)!.not_checked; try { return (JSON.parse(readFileSync(join(finished(one).folder, 'result.json'), 'utf8')) as { not_checked: string[] }).not_checked; } catch { return []; /* there is none, or it broke off, and a stage says so */ } }))].filter(one => !(every.includes('postgres') && one === 'Postgres')).concat(unseenBy);
  const seconds = Math.round((performance.now() - began) / 1_000), starts = at && existsSync(join(at, 'starts.txt')) ? readFileSync(join(at, 'starts.txt'), 'utf8').trim().split('\n') : [], ran = { databases: every, stopped, stages: counted(all), starts, ...(goesOn ? { as_of: new Date().toISOString() } : { ended: new Date().toISOString() }), disk_full: full_, tool_sha256: toolOf(HERE), bun: Bun.version, earlier, handed_in: given.flatMap(([name, , , beside]) => beside ? [{ name, ...beside }] : []), files: at ? filesIn(at) : [] };
  if (full_.length && verdict === 'blocked') outcome.do = 'Make room, about 2 GB, and run the same command again';
  else if (stopped) outcome.do = `Run the same command again: it goes on after what is done.${verdict === 'failed' ? ` ${outcome.do}` : ''}`;
  const input = all.find(({ stage }) => stage === SETUP[1])?.evidence, ownWord = input?.kind === 'archive' && input.git_tree ? [`Input: ${input.input} says itself that it is commit ${subject.revision.slice(0, 12)}. In a clone, \`git rev-parse ${subject.revision.slice(0, 12)}^{tree}\` says ${input.git_tree}, or this archive has something else in it`] : [];
  const result = { schema: SCHEMA, subject, verdict, exit, tested, outcome, ran, ...(compared ? { compared } : {}), returns, stages: all, answers, not_checked, seconds };
  return { result, all, every, ownWord, not_checked, seconds, starts, returns, compared, tested, outcome, verdict, ran };
}
function tell(stopped: boolean): void {
  const SAID = { yes: 'tested', 'in part': 'tested only in part', no: 'NOT tested' };   // here, because a run can be stopped before the end of this file was read
  if (told) return; const { result, all, every, ownWord, not_checked, seconds, starts, returns, compared, tested, outcome, verdict, ran } = resultOf(stopped);
  const name = stopped ? 'so-far.json' : 'outcome.json', failed = at ? write(name, result) : 'nothing was measured yet', file = join(at, name); if (!stopped && !failed) rmSync(join(at, 'so-far.json'), { force: true });
  if (!process.stdout.isTTY) console.log(hide(JSON.stringify({ ...result, stages: all.length, answers: undefined, ran: { ...ran, files: ran.files.length }, result: failed ? null : file })));
  console.error(hide(['', `${stopped ? 'STOPPED. SO FAR: ' : ''}${outcome.answer.toUpperCase()}: ${subject.revision.slice(0, 12)}`, ...ownWord, `From:  PGLite: ${SAID[tested.pglite]}. Postgres: ${SAID[tested.postgres]}${every.includes('postgres') ? '' : ' (--postgres-env tests it too)'}`, `Why:   ${outcome.because}`, `Do:    ${outcome.do}`, ...(outcome.where.length ? [`Where: ${outcome.where.join(', ')}`] : []), ...full_.map(({ folder, at }) => `Disk:  ${folder} was full at ${at}. What isn't known below can come from that`), ...[newLine(outcome.against_before, (JSON.parse(readFileSync(join(KIT, 'baseline.json'), 'utf8')) as { revision: string }).revision.slice(0, 12))].filter(one => one !== undefined), ...Object.entries(returns).flatMap(([one, { came_back, because, recoverable, recoverable_because }]) => [`Came back (${one}): ${came_back}. ${because}`, `Can be got back after that (${one}): ${recoverable}. ${recoverable_because}`]), ...(outcome.also.length ? [`Also wrong (${outcome.also.length}):`, ...outcome.also.map(one => `  - ${one}`)] : []), ...(outcome.limits.length ? [`Limits that GBrain's own guide names, and so not counted as wrong (${outcome.limits.length}):`, ...outcome.limits.map(one => `  - ${one}`)] : []), ...(outcome.also_without_a_move.length ? [`The same in a brain that never moved, and so not counted as wrong (${outcome.also_without_a_move.length}):`, ...outcome.also_without_a_move.map(one => `  - ${one}`)] : []), ...(outcome.not_known.length ? [`Not known (${outcome.not_known.length}):`, ...outcome.not_known.map(one => `  - ${one}`)] : []), ...(compared ? comparedLines(compared) : []), ...ranLines(all, { databases: every, stopped, seconds, starts, earlier }, not_checked, at || out), ...given.flatMap(([name, , , beside]) => beside ? [besideLine(name, beside)] : []), failed ? `The whole result couldn't be written: ${failed}${/ENOSPC/.test(failed) ? '. Make room, about 2 GB, and run the same command again: what was measured is still there' : ''}` : `All of it: ${file}`].join('\n')));
  process.exitCode = EXIT[verdict]; told = true;
}
tell(false);
