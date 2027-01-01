// The way from Postgres: whether its server can be used, asked before anything takes time, and what PGLite and Postgres say of one commit, side by side. One of them may have been tested earlier or on another machine.
import { handedIn, type Stage, type Subject } from './kit/release-proof/proof.ts';
import { SETUP, type Answer } from './outcome.ts';
import { run, Stop } from './setup.ts';

/** One statement with psql, as the checks of kit/ ask. The address goes into the environment, so nobody sees it in the list of programs, and what psql says back is without it. */
async function ask(address: URL, sql: string, database?: string): Promise<{ ok: boolean; said: string }> {
  const plain = decodeURIComponent, host = address.searchParams.get('host') ?? plain(address.hostname), none = Object.fromEntries(Object.keys(process.env).filter(name => name.startsWith('PG')).map(name => [name, undefined]));
  const env = { ...none, PGCONNECT_TIMEOUT: '10', PGDATABASE: database ?? (plain(address.pathname.slice(1)) || 'postgres'), ...(host ? { PGHOST: host } : {}), ...(address.port ? { PGPORT: address.port } : {}), ...(address.username ? { PGUSER: plain(address.username) } : {}), ...(address.password ? { PGPASSWORD: plain(address.password) } : {}) };
  const { code, out, err } = await run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', sql], { env }); if (code === 0) return { ok: true, said: out.trim() };
  let why = err.trim().split('\n')[0]!.replace(/^psql: +/, '').replace(/^(?:error|ERROR): +/, '').replace(/^connection to server .*? failed: +/, '').replace(/^(?:ERROR|FATAL): +/, ''); for (const one of [address.password, plain(address.password), host]) if (one) why = why.replaceAll(one, '…'); return { ok: false, said: why.slice(0, 300) || `psql ended with ${code}` };
}
/** What `gbrain init` asks a server for (the first lines of src/core/schema-embedded.generated.ts). */
const EXTENSIONS = ['vector', 'pg_trgm', 'pgcrypto'];
/** Everything that the way from Postgres needs of its server, done once: without it that way would break off after half an hour, and a server without pgvector would look like a fault of gbrain's. `number` is that of the run, so its own clearing up finds what an interrupt leaves here. */
export async function serverOf(where: string, number: string): Promise<{ stage: Stage }> {
  let address: URL; try { address = new URL(where); if (!/^postgres(?:ql)?:$/.test(address.protocol)) throw 0; } catch { throw new Stop('the address isn\'t one of a Postgres server', 'It begins with postgresql:// and names the user, the server and a database there', [], { nothing_made: true }); }
  const version = await ask(address, 'SHOW server_version'), name = `crashtest_${number}_first`, made: string[] = [], has: Record<string, string> = {}; if (!version.ok) throw new Stop(`the server doesn't answer: ${version.said}`, 'Start the test server, or put its address right', [], { nothing_made: true });
  const make = async (one: string, from: string, what: string, todo: string) => { const { ok, said } = await ask(address, `CREATE DATABASE "${one}"${from}`); if (!ok) throw new Stop(`${what}: ${said}`, todo); made.push(one); };
  try {
    await make(`${name}_test`, '', 'no database can be made there', 'Use a user that may create databases');
    for (const one of EXTENSIONS) { const { ok, said } = await ask(address, `CREATE EXTENSION IF NOT EXISTS ${one}; SELECT extversion FROM pg_extension WHERE extname = '${one}'`, `${name}_test`); if (!ok) throw new Stop(`gbrain needs the extension ${one}, and the server doesn't give it: ${said}`, 'Use a server with pgvector, such as the image pgvector/pgvector:pg16, and a user that may add extensions'); has[one] = said; }
    await make(`${name}_copy_test`, ` TEMPLATE "${name}_test"`, 'a database can\'t be copied there', 'Use the address of the server itself, without a pooler');
  } finally { for (const one of made.reverse()) await ask(address, `DROP DATABASE IF EXISTS "${one}" WITH (FORCE)`); }
  return { stage: { stage: '', status: 'verified', evidence: { server_version: version.said, extensions: has } } };
}

type Two = { what: string; pglite: string; postgres: string };
export interface Compared {
  /** Judged on both, with the same result. */ same: { answers: string[]; stages: number; row_checks: number };
  /** Judged on both, with another result. The side that is wrong has failed by itself already, so this adds no fault. */ different: Two[];
  /** What comes and goes from run to run (`varies` in kit/baseline.json). One run can't say whether the database matters, so both are shown and nothing is concluded. */ races: Two[];
  /** At least one side couldn't be judged, or had no such row. */ open: Two[];
  /** Stages of one way only, such as saves by other people during the move. Nothing stands beside them. */ one_way_only: string[];
  /** The databases that weren't tested in this run, and the file that has their result. */ measured_in?: Record<string, string>;
  /** The checks of kit/ weren't the same files on both sides, so a difference can be theirs. */ other_checks?: true;
}
const BOTH = ['pglite', 'postgres'] as const, OPEN = new Set(['blocked', 'not_run', 'unknown', 'empty', 'missing']);
const isAnswers = (all: unknown): all is Record<string, Answer> => typeof all === 'object' && all !== null && !Array.isArray(all) && Object.values(all).every((one: any) => typeof one?.status === 'string' && typeof one.answer === 'string');
export interface TakenIn { stages: Stage[]; answers: Record<string, Record<string, Answer>>; not_checked: string[]; /** The digest of the checks that it was made with (kit.sha256.txt). */ checks?: string }
/**
 * What `--evidence NAME=FILE` brings. A finished result of this very command for a database that isn't in `here` is taken in as that database, under its own names, so it is judged and compared like
 * one that was tested now. Everything else stays what another check found, `NAME: <stage>`. The commit and the engine program have to be those of `subject` either way (handedIn).
 */
export function takeIn(name: string, file: string, text: string, subject: Subject, here: readonly string[]): TakenIn {
  const all = handedIn(name, text, subject); let whole: { answers?: Record<string, unknown>; not_checked?: unknown } | null = null; try { whole = JSON.parse(text); } catch { /* handedIn has said so */ }
  // A release outcome saved before the CLI wrote the verdict as a stage has only setup stages.
  // Preserve its answer only after handedIn accepted the subject and format.
  const prior = whole as { ran?: { kind?: string; stopped?: boolean }; exit?: number; verdict?: string;
    release?: { exit?: number; first?: string; losses?: { id: string; what: string; examples: string[] }[]; not_known?: string[] } } | null;
  const title = name + ': the release check';
  if (prior?.ran?.kind === 'release check' && all.every(s => s.stage.startsWith(name + ': ')) && !all.some(s => s.stage === title)) {
    const result = prior.release, losses = result?.losses;
    const described = Array.isArray(losses) && losses.every(x => typeof x?.id === 'string' && typeof x.what === 'string' && Array.isArray(x.examples));
    const failed = described && losses.length > 0;
    const clean = described && !failed && result?.exit === 0 && prior.exit === 0 && prior.verdict === 'verified'
      && prior.ran.stopped === false && Array.isArray(result.not_known) && !result.not_known.length;
    const status = failed ? 'failed' : clean ? 'verified' : result?.exit === 4 && prior.exit === 4 && prior.verdict === 'unsupported' ? 'unsupported' : 'blocked';
    const why = typeof result?.first === 'string' && result.first ? result.first : 'missing release verdict';
    all.push({ stage: title, status, ...(clean ? {} : { why }),
      ...(failed ? { findings: losses.map(x => ({ kind: x.id, name: String(x.examples[0] ?? x.id), what: x.what })) } : {}) });
  }
  const of = (database: string) => `${name}: ${database}: `, own = BOTH.filter(one => !here.includes(one) && isAnswers(whole?.answers?.[one]) && all.some(({ stage }) => stage.startsWith(of(one)))), checks = all.find(({ stage }) => stage === `${name}: ${SETUP[0]}`)?.evidence?.list_sha256;
  return {
    stages: all.map(one => own.some(database => one.stage.startsWith(of(database))) ? { ...one, stage: one.stage.slice(name.length + 2), evidence: { ...one.evidence, measured_in: file } } : { ...one, evidence: { ...one.evidence, rehearsal: 'another one, of the same revision and engine program', handed_in: file } }),
    answers: Object.fromEntries(own.map(one => [one, whole!.answers![one] as Record<string, Answer>])), not_checked: own.length && Array.isArray(whole!.not_checked) ? whole!.not_checked.filter(one => typeof one === 'string') : [], ...(typeof checks === 'string' ? { checks } : {}),
  };
}
/** One commit and one engine program, from both databases: the same answers? Undefined when it wasn't tested on both. `checks`: for each database the digest of the checks that it was tested with. */
export function compare(stages: readonly Stage[], answers: Readonly<Record<string, Readonly<Record<string, Answer>>>>, checks: Readonly<Record<string, string | undefined>> = {}): Compared | undefined {
  const of = (database: string) => new Map(stages.filter(({ stage }) => stage.startsWith(`${database}: `) && !SETUP.includes(stage.slice(database.length + 2))).map(one => [one.stage.slice(database.length + 2), one])), sides = { pglite: of('pglite'), postgres: of('postgres') }, said = { pglite: answers.pglite, postgres: answers.postgres };
  if (!said.pglite || !said.postgres) return undefined;
  const measured = Object.fromEntries(BOTH.flatMap(one => { const file = [...sides[one].values()].find(({ evidence }) => typeof evidence?.measured_in === 'string')?.evidence!.measured_in as string | undefined; return file === undefined ? [] : [[one, file]]; }));
  const result: Compared = { ...(Object.keys(measured).length ? { measured_in: measured } : {}), ...(checks.pglite !== checks.postgres ? { other_checks: true as const } : {}), same: { answers: [], stages: 0, row_checks: 0 }, different: [], races: [], open: [], one_way_only: BOTH.flatMap((one, i) => [...sides[one].keys()].filter(name => !sides[BOTH[1 - i]!].has(name)).map(name => `${one}: ${name}`)) }, spoken = new Set<string>();
  const put = (what: string, [pglite, postgres]: [string, string], state: 'same' | 'different' | 'races' | 'open', same: () => void) => { if (state === 'same') same(); else result[state].push({ what, pglite, postgres }); };
  for (const key of new Set(BOTH.flatMap(one => Object.keys(said[one]!)))) {
    const both = BOTH.map(one => said[one]![key]), names = both.flatMap(one => one?.stages ?? []), race = both.some(one => (one as { at_the_baseline?: { varies?: boolean } } | undefined)?.at_the_baseline?.varies);
    // An answer that is there on one side only was given because something is wrong there. The other side's own stage says how it went.
    const status = BOTH.map((one, i) => both[i]?.status ?? names.map(name => sides[one].get(name)?.status).find(Boolean) ?? 'missing') as [string, string], text = both.map((one, i) => one ? `${status[i]}: ${one.answer}` : status[i]!) as [string, string];
    names.forEach(name => spoken.add(name)); put(key, text, race ? 'races' : status.some(one => OPEN.has(one)) ? 'open' : text[0] === text[1] ? 'same' : 'different', () => result.same.answers.push(key));
  }
  for (const [name, one] of sides.pglite) {
    const other = sides.postgres.get(name); if (!other) continue; const checks = [one, other].map(({ evidence }) => evidence?.checks as Record<string, string> | undefined);
    if (checks[0] && checks[1]) for (const check of new Set(checks.flatMap(all => Object.keys(all!)))) { const status = checks.map(all => all![check] ?? 'missing') as [string, string]; put(`${name}: ${check}`, status, status.some(each => OPEN.has(each)) ? 'open' : status[0] === status[1] ? 'same' : 'different', () => { result.same.row_checks++; }); }
    else if (!spoken.has(name)) put(name, [one.status, other.status], [one.status, other.status].some(each => OPEN.has(each)) ? 'open' : one.status === other.status ? 'same' : 'different', () => { result.same.stages++; });
  }
  return result;
}
/** The same, for the screen. What neither side has a row for is counted and not listed. */
export function comparedLines({ same, different, races, open, one_way_only, measured_in = {}, other_checks }: Compared): string[] {
  const cut = (said: string) => { const text = said.replace(/\s+/g, ' '); return text.length > 220 ? `${text.slice(0, 219)}…` : text; }, mute = (text: string) => OPEN.has(text.split(': ')[0]!), one = open.filter(({ pglite, postgres }) => !mute(pglite) || !mute(postgres)), both = open.length - one.length, total = same.answers.length + same.stages + same.row_checks;
  const line = (word: string) => ({ what, pglite, postgres }: Two) => `  - ${word}${what}: pglite ${cut(pglite)}; postgres ${cut(postgres)}`;
  return [`PGLite and Postgres, the same commit and engine: ${total} results are the same (${same.answers.length} answers, ${same.stages} stages, ${same.row_checks} checks of rows), ${different.length} ${different.length === 1 ? 'is' : 'are'} different`, ...Object.entries(measured_in).map(([database, file]) => `  - ${database} wasn't tested in this run. Its result is from ${file}`), ...(other_checks ? ['  - the checks weren\'t the same files on both sides, so a difference can be theirs'] : []), ...different.map(line('')), ...one.map(line('judged on one side only: ')), ...races.map(line('comes and goes, so one run can\'t say whether the database matters: ')), ...(both ? [`  - ${both} more couldn't be judged on either side`] : []), ...(one_way_only.length ? [`  - ${one_way_only.length} stages belong to one way only: ${one_way_only.slice(0, 3).join(', ')}${one_way_only.length > 3 ? ' and more' : ''}`] : [])];
}
