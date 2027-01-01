// One question, one command, one answer: does an edit that gbrain acknowledged still come back after `gbrain engine move` and `gbrain engine back`?
//   bun release-check.ts --checkout ~/gbrain --gbrain-engine ~/gbrain/rust-next/stage1-integrated/target/release/gbrain-engine --seeds 1-2
// It runs the case `there-and-back`, prints one line of JSON to stdout and everything else to stderr. Exit code 0: they came back. 1: something is wrong that isn't in --known.
// 2: usage. 3: nobody knows, because the run didn't get to its end.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { stopAll } from './agent.ts';
import { runOne, type Row } from './crash-test.ts';
import { ROOT } from './gbrain.ts';
import { cut, hide } from './text.ts';
import type { Check } from './judge.ts';
import type { Kind, Wrong } from './verdict.ts';

/** The worst first. A run that ended early can still have shown a loss, and then that is the answer. */
const WORST: readonly Kind[] = ['lost_write', 'wrong_read', 'late_write', 'unsupported', 'incomplete'];
const EXIT = { ok: 0, incomplete: 3 } as const;
/** A fault that somebody has seen and lets pass for now: the same page, or what is beside it, breaks the same rule in the same way. `why` is for whoever reads the file. */
export interface Known { kind: Kind; rule: Check; name: string; why?: string }
type Tested = Pick<Row, 'engine' | 'seed' | 'wrongs' | 'unreadable' | 'refusals' | 'held' | 'unsupported' | 'broke' | 'untested' | 'acknowledged' | 'unanswered'>;
export interface Result {
  verdict: Kind | 'ok'; runs: number; acknowledged: number; counts: Record<Kind, number>; new: (Wrong & { seeds: string[] })[]; known: Known[]; known_not_seen: Known[];
  /** Requests that the Rust engine refused by name. Nothing was acknowledged, so they decide nothing. */
  refused: { op: string; name: string; why: string }[]; held: { name: string; how: string }[];
}
/** What a run says when it didn't get to its end, or couldn't begin. */
function ended({ broke, untested, unsupported, unanswered }: Tested): Wrong[] {
  if (unsupported) return [{ kind: 'unsupported', rule: 'goes on', name: 'gbrain engine back', what: untested!, when: 'before the move' }];
  const why = broke ?? untested ?? (unanswered ? `${unanswered} requests got no clear answer` : undefined); return why ? [{ kind: 'incomplete', rule: 'goes on', name: 'the run', what: cut(why, 400), when: 'at the end' }] : [];
}
export function resultOf(rows: readonly Tested[], known: readonly Known[] = []): Result {
  const all = new Map<string, Wrong & { seeds: string[] }>(), key = ({ kind, rule, name }: Known) => `${kind} ${rule} ${name}`;
  for (const row of rows) for (const one of [...row.wrongs, ...row.unreadable.map(({ name, why, during }): Wrong => ({ kind: 'unsupported', rule: 'kept', name, what: `an agent can't read it: ${why}`, when: during })), ...ended(row)]) {
    const there = all.get(key(one)); if (!there) all.set(key(one), { ...one, seeds: [row.seed] }); else if (!there.seeds.includes(row.seed)) there.seeds.push(row.seed);
  }
  const names = new Set(known.map(key)), found = [...all.values()].sort((a, b) => WORST.indexOf(a.kind) - WORST.indexOf(b.kind)), fresh = found.filter(one => !names.has(key(one)));
  const once = <T extends object>(some: readonly T[]) => [...new Map(some.map(one => [JSON.stringify(one), one])).values()];
  return {
    verdict: rows.length ? fresh[0]?.kind ?? 'ok' : 'incomplete', runs: rows.length, acknowledged: rows.reduce((sum, { acknowledged }) => sum + acknowledged, 0),
    counts: Object.fromEntries(WORST.map(kind => [kind, found.filter(one => one.kind === kind).length])) as Record<Kind, number>,
    new: fresh, known: known.filter(one => all.has(key(one))), known_not_seen: known.filter(one => !all.has(key(one))), refused: once(rows.flatMap(({ refusals }) => refusals)), held: once(rows.flatMap(({ held }) => held)),
  };
}
export const exitCode = ({ verdict }: Pick<Result, 'verdict'>): number => EXIT[verdict as keyof typeof EXIT] ?? 1;
/** What this check never looks at, so that nobody takes its answer for more than it is. */
const NOT_CHECKED = ['links', 'takes, grades and dates while the brain is on the Rust engine', 'private pages and facts', 'several sources or members', 'notes in your own Git repository', 'Google sources', 'a kill or a full disk during the move', 'embeddings'];

const USAGE = 'usage: bun release-check.ts --checkout <gbrain folder> --gbrain-engine PROGRAM [--known FILE] [--seeds 1-2] [--postgres URL] [--traces NEW_FOLDER]';
if (import.meta.main) {
  const stop = (why: string): never => { console.error(`${why}\n${USAGE}`); process.exit(2); };
  const { values: o } = (() => { try { return parseArgs({ options: { checkout: { type: 'string' }, 'gbrain-engine': { type: 'string' }, known: { type: 'string' }, seeds: { type: 'string', default: '1-2' }, postgres: { type: 'string', default: process.env.CRASHTEST_PG }, traces: { type: 'string' } } }); } catch (error) { return stop((error as Error).message); } })();
  if (!o.checkout || !existsSync(join(o.checkout, 'src/cli.ts'))) stop('give a gbrain folder with --checkout'); if (!o['gbrain-engine'] || !existsSync(o['gbrain-engine'])) stop('give the program built from that folder with --gbrain-engine');
  if (o.traces && existsSync(o.traces)) stop(`${o.traces} is there already`); const [first, last = first] = o.seeds.split('-').map(Number) as [number, number?]; if (!(first >= 0 && last >= first)) stop(`seeds are a number or two, like 1-3, not "${o.seeds}"`);
  const known = ((): Known[] => { if (!o.known) return []; try { const all = JSON.parse(readFileSync(o.known, 'utf8')) as Known[]; if (all.every(({ kind, rule, name }) => WORST.includes(kind) && typeof rule === 'string' && typeof name === 'string')) return all; } catch { /* said below */ } return stop(`${o.known} is no list of {"kind", "rule", "name", "why"}`); })();
  const checkout = resolve(o.checkout!), program = resolve(o['gbrain-engine']!), began = performance.now(), rows: Row[] = [], engine = o.postgres ? 'postgres' : 'pglite'; if (o.postgres) hide(o.postgres);
  mkdirSync(ROOT); let stopped = false; for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => { stopped = true; stopAll(); });
  for (let seed = first; seed <= last && !stopped; seed++) {
    const row = await runOne(engine, String(seed), ROOT, { checkout, postgres: o.postgres, 'gbrain-engine': program }); if (stopped) break; rows.push(row);
    console.error(`seed ${seed}: ${row.acknowledged} of ${row.requests} changes acknowledged, ${row.seconds} s${row.broke ? `; ${cut(row.broke, 300)}` : ''}`); for (const { kind, rule, name, what, when } of row.wrongs) console.error(`  ${kind}, ${rule}: ${name}: ${what} (${when})`);
    for (const one of row.left) console.error(`  ${one}`);
  }
  if (o.traces && !stopped) { mkdirSync(o.traces, { recursive: true }); for (const { journals } of rows) for (const path of journals) copyFileSync(path, join(o.traces, basename(path))); }
  rmSync(ROOT, { recursive: true, force: true }); if (stopped) process.exit(130);
  const result = resultOf(rows, known), hash = (file: string) => new Bun.CryptoHasher('sha256').update(readFileSync(file)).digest('hex');
  const git = Bun.spawnSync(['git', '-C', checkout, 'rev-parse', 'HEAD'], { stdout: 'pipe', stderr: 'ignore', env: { ...process.env, GIT_CEILING_DIRECTORIES: resolve(checkout, '..') } });
  console.log(JSON.stringify({ ...result, from: engine, gbrain: (JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8')) as { version?: string }).version, commit: git.success ? git.stdout.toString().trim() : null, engine_sha256: hash(program), seconds: Math.round((performance.now() - began) / 1_000), not_checked: NOT_CHECKED, traces: o.traces ? resolve(o.traces) : null }));
  process.exit(exitCode(result));
}
