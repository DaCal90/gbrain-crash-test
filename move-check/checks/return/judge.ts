// Did the brain come back, and can what came back be recovered? Only the answers: nothing here runs gbrain or opens a file.
// `gbrain engine back` ends with exit code 0 and "ok": true in ways that aren't the same thing: everything came back; it only finished an earlier way back; or, with --discard, what was
// saved on the Rust engine stayed there. So its word alone is never taken. What is on the disk before and after decides.
import type { Finding, Stage, Status } from '../../kit/release-proof/proof.ts';

/** What one of the four moments of a brain's folder shows (kit/INTERFACE.md, --states). */
export interface Moment {
  /** The engine that config.json names. */
  engine: string;
  /** The brain that the folder of the Rust engine is a copy of (copy.json). */
  copy_of?: string;
  /** Whether that folder says that everything in it was moved back (moved-back.json), and since when. `says`: what else that file says since 34f679fc76d7. */
  marked: boolean; marked_at?: string; says?: Mark['says'];
  /** The old brain's own number, and whether it takes saves: null when it does, else why it doesn't. Undefined when nobody looked. */
  brain?: string; closed?: 'closing' | 'moved' | 'returning' | null;
}
/**
 * What moved-back.json says. Until 34f679fc76d7 it was there only when everything was back. Since then the way back first writes that it's leaving, two seconds before everything counts as back, and
 * `gbrain engine back --discard` writes into the same file that the brain was given up. A file that can't be read, or that says something else, says neither: then `marked` is undefined, and nobody knows.
 */
export interface Mark { marked?: boolean; says?: 'leaving' | 'given_up' }
export function markOf(text: string | undefined): Mark {
  if (text === undefined) return { marked: false }; let said: unknown; try { said = JSON.parse(text); } catch { return {}; } if (typeof said !== 'object' || said === null || Array.isArray(said)) return {};
  const { leaving, given_up } = said as Record<string, unknown>; return given_up === true ? { marked: false, says: 'given_up' } : leaving === true ? { marked: false, says: 'leaving' } : Object.keys(said).length ? {} : { marked: true };
}
export type Moments = Partial<Record<'before' | 'moved' | 'before_return' | 'returned', Moment>>;
export type Way = 'returned' | 'finished_earlier' | 'halfway' | 'discarded' | 'still_on_rust' | 'another_brain' | 'not_whole';
/** Stale or partial evidence is `blocked`, as evidence of another revision is: it says nothing about this way back. What is wrong with the brain itself is `failed`. */
const STATUS: Record<Way, Status> = { returned: 'verified', finished_earlier: 'blocked', another_brain: 'blocked', not_whole: 'blocked', halfway: 'failed', discarded: 'failed', still_on_rust: 'failed' };

export function wayBack(all: Moments): { way: Way; status: Status; why: string } {
  const end = (way: Way, why: string) => ({ way, status: STATUS[way], why }), { before, before_return: from, returned: to } = all;
  const none = (['before', 'moved', 'before_return', 'returned'] as const).filter(name => !all[name]); if (none.length || !before || !from || !to) return end('not_whole', `this evidence has no ${none.join(', ')}, so it is a part of a way back`);
  const numbers = new Set([before.brain, all.moved!.copy_of, from.copy_of, to.copy_of, to.brain]); if (numbers.has(undefined)) return end('not_whole', 'a moment doesn\'t say which brain it is of'); if (numbers.size > 1) return end('another_brain', `the moments are of ${numbers.size} brains, so this isn't one way over and back`);
  if ([before, all.moved!, from, to].some(m => typeof m.engine !== 'string' || !m.engine || typeof m.marked !== 'boolean')) return end('not_whole', 'a moment lacks its engine or its moved-back mark');
  if (to.engine !== 'rust-next' && to.engine !== before.engine) return end('not_whole', 'the last engine is neither the old one nor the Rust engine');
  if (from.marked) return end('finished_earlier', 'the folder of the Rust engine was marked as moved back before this way back began. What came back did so earlier, and this run didn\'t see it');
  if (from.engine !== 'rust-next') return end('not_whole', `the brain was on ${from.engine} before the way back, not on the Rust engine`);
  if (to.closed === undefined) return end('not_whole', 'nobody looked whether the old brain takes saves again');
  if (to.engine === 'rust-next') return to.marked || to.says || to.closed === 'returning' ? end('halfway', `the way back stopped halfway: ${to.marked ? 'the Rust engine is closed for good' : to.says === 'given_up' ? 'what is on the Rust engine was given up' : to.says ? 'the Rust engine was about to be closed' : 'the old brain has a part of it'}, and config.json still names the Rust engine. Running gbrain engine back${to.says === 'given_up' ? ' --discard' : ''} again finishes it`) : end('still_on_rust', 'the brain is still on the Rust engine');
  if (to.closed) return end('halfway', `config.json names ${to.engine} again, and that brain still refuses saves (${to.closed}). Running gbrain engine back again finishes it`);
  if (to.says === 'leaving') return end('halfway', 'the old brain is in use again, and the folder of the Rust engine says only that the way back was about to leave it');
  if (!to.marked) return end('discarded', 'the old brain is in use again without what was saved on the Rust engine. That is still in the other folder');
  return end('returned', '');
}

/** What a restored brain has otherwise than the one the backup was made of, table by table. `made_new`: tables that gbrain says a restored brain gets anew. */
export type Rows = ReadonlyMap<string, ReadonlyMap<string, number>>;
const size = (rows?: ReadonlyMap<string, number>) => [...rows?.values() ?? []].reduce((a, b) => a + b, 0);
/** A restored brain isn't connected to the folder of a source any more, and doesn't read it by itself: gbrain takes away where it is and marks it so. Everything else about a source has to be as it was. */
const withoutPlace = (row: string): string => { const { local_path: _, config, ...one } = (JSON.parse(row) as { row: Record<string, unknown> }).row, { restore_detached: _d, syncEnabled: _s, ...rest } = (config ?? {}) as Record<string, unknown>; return JSON.stringify({ ...one, config: rest }); };
const count = (all: Iterable<[string, number]>) => { const by = new Map<string, number>(); for (const [row, n] of all) by.set(row, (by.get(row) ?? 0) + n); return by; };
/** `set_aside`: how many unfinished jobs gbrain says it has set aside, so that a restored brain doesn't go on with them by itself. That many may have changed, and none may be gone. */
export function differing(was: Rows, is: Rows, made_new: ReadonlySet<string>, set_aside = 0): { findings: Finding[]; same: number; rows: number; new_here: Record<string, string> } {
  const findings: Finding[] = [], new_here: Record<string, string> = {}; let same = 0, rows = 0;
  for (const table of [...new Set([...was.keys(), ...is.keys()])].sort()) {
    let [a, b] = [was.get(table), is.get(table)]; if (made_new.has(table)) { new_here[table] = `${size(a)} -> ${size(b)}`; continue; }
    if (table === 'sources') [a, b] = [a, b].map(one => count([...one ?? []].map(([row, n]) => [withoutPlace(row), n]))) as [Map<string, number>, Map<string, number>];
    let lost = 0, more = 0; for (const [row, n] of a ?? []) lost += Math.max(0, n - (b?.get(row) ?? 0)); for (const [row, n] of b ?? []) more += Math.max(0, n - (a?.get(row) ?? 0));
    if (table === 'minion_jobs' && lost && lost === more && lost <= set_aside) { new_here[table] = `${lost} unfinished jobs set aside`; rows += size(a); same++; continue; }
    rows += size(a); if (lost || more) findings.push({ kind: lost ? 'not_recovered' : 'extra', name: table, what: `${lost} of ${size(a)} rows aren't there as they were${more ? `, and ${more} are there that weren't` : ''}` }); else same++;
  }
  return { findings, same, rows, new_here };
}

/** What a backup that somebody gives is worth for this brain. Its date explains; what is in it decides. */
export function backupIs(made_at: string, came_back_at: string, found: readonly Finding[]): Pick<Stage, 'status' | 'why'> & { findings: Finding[] } {
  if (!found.length) return { status: 'verified', findings: [] };
  const early = Date.parse(made_at) < Date.parse(came_back_at);
  return { status: 'blocked', why: early ? `it is from ${made_at}, before the brain came back at ${came_back_at}, so it isn't a backup of what came back` : `it is from ${made_at}, after the brain came back, and has something else`, findings: [...found] };
}

export interface Answer {
  /** `yes, with differences`: every page is there, and something about them is named as different. */
  came_back: 'yes' | 'yes, with differences' | 'not all of it' | 'halfway' | 'no' | 'nobody knows'; because: string;
  /** `only what came back`: what was lost on the way isn't in that backup either. */
  recoverable: 'yes' | 'only what came back' | 'no' | 'nobody knows'; recoverable_because: string;
  /** Evidence of other rehearsals. It can show a fault. It is no part of the two answers above. */
  not_of_this_run: string[];
}
/** What the stages of checks/return/return.ts are called beside those of the kit. */
export const OF_RETURN = 'return: ', THIS_WAY = 'this way back', RECOVERED = 'a backup of what came back gives it back';
/**
 * What return.ts recorded, judged once more: whether the brain came back from the four moments, and the pages and the backup from their numbers and dates. It runs nothing, so it can take a
 * `verified` away and never gives one. A `failed` or an open question of then stays as it was.
 */
export function judgedAgain(stages: readonly Stage[]): Stage[] {
  const seen = stages.find(({ stage }) => stage === THIS_WAY)?.evidence?.moments as Moments | undefined, now = seen && typeof seen === 'object' ? wayBack(seen) : undefined;
  const not = (one: Stage, status: Status, why: string): Stage => ({ ...one, status, why: `${why}. The recording called it verified`, ...(status === 'failed' && !one.findings?.length ? { findings: [{ kind: 'changed', name: one.stage, what: why }] } : {}) });
  // Only the standalone rehearsal reads pages. The --states check compares rows, as does a Postgres restore.
  const reads = ['the brain before', 'work on the Rust engine', 'a lost folder of the Rust engine comes back from its backup', 'the same after the way back'];
  const own = stages.some(({ stage, evidence }) => reads.includes(stage) || evidence?.rehearsal === 'one of its own, in this run');
  const counts = (total: unknown, same: unknown) => typeof total === 'number' && Number.isSafeInteger(total) && total > 0 &&
    typeof same === 'number' && Number.isSafeInteger(same) && same >= 0 && same <= total;
  const judged = stages.map(one => {
    const { pages, same, made_at, rows, pages_read_there: read, pages_right_there: right } = (one.evidence ?? {}) as Record<string, unknown>; if (one.status !== 'verified') return one;
    if (one.findings?.length) return not(one, 'failed', 'the recording has findings');
    if (one.stage === THIS_WAY) return !now ? not(one, 'blocked', 'the recording doesn\'t have the four moments of the brain') : now.status === 'verified' ? one : not(one, now.status, now.why);
    if (reads.includes(one.stage) || pages !== undefined || same !== undefined) {
      if (!counts(pages, same)) return not(one, 'blocked', 'the page counts are missing or inconsistent');
      if (pages !== same) return not(one, 'failed', `${String(same)} of ${String(pages)} pages are as they have to be`);
    }
    if (one.stage !== RECOVERED) return one;
    if (now?.way !== 'returned') return not(one, 'blocked', 'nothing shows that this brain came back');
    if (!(Date.parse(String(made_at)) >= Date.parse(String(seen!.returned!.marked_at)))) return not(one, 'blocked', `the backup is from ${String(made_at)}, and the brain came back at ${String(seen!.returned!.marked_at)}`);
    if (typeof rows !== 'number' || !Number.isSafeInteger(rows) || rows < 1) return not(one, 'blocked', 'there is no valid count of compared rows');
    if (read === undefined && right === undefined && (!own || String(one.evidence?.by).startsWith('pg_dump'))) return one;
    if (!counts(read, right)) return not(one, 'blocked', 'the restored page counts are missing or inconsistent');
    return read !== right ? not(one, 'failed', `${String(right)} of ${String(read)} pages are right in the restored brain`) : one;
  });
  // Keep the other stages, including any loss already observed.
  for (const stage of [THIS_WAY, RECOVERED, ...(own ? ['the same after the way back'] : [])]) {
    if (!stages.some(one => one.stage === stage)) judged.push({ stage, status: 'blocked', why: 'the recording lacks this stage' });
  }
  return judged;
}
const GONE = new Set(['missing', 'changed', 'back_again', 'lost_write', 'wrong_read']);
/** What the kit says about the brain after the way back, by the names of its stages. */
const AFTER = /(?:^|: )(?:back|the same after the way back|the facts after the way back|work after the way back|the facts after that work|saves?\b.*|rows, return|export\b.*)$/;
/** A check that compares the two sides, and couldn't. */
const COMPARES = /^(?:rows|facts|export|succession|saves)\b(?!.*, move$)/;
const isElsewhere = (stage: Stage): boolean => { const rehearsal = stage.evidence?.rehearsal; return typeof rehearsal === 'string' && rehearsal.startsWith('another'); };
/**
 * From the stages of one database, without the name of the database before them. The kit's rehearsal has to have come back and every page has to have been read; the check of the disk and the
 * backup may be of that rehearsal (--check) or of one of its own in the same command, which `evidence.rehearsal` says. A stage that is missing or wasn't run is an open question, never a yes.
 */
export function returnOf(stages: readonly Stage[]): Answer {
  const elsewhere = stages.filter(isElsewhere), here = stages.filter(stage => !isElsewhere(stage)), named = (name: string) => here.filter(({ stage }) => stage === name || stage.endsWith(`: ${name}`));
  const open = (name: string, all = named(name)): string | undefined => { return !all.length ? `nobody looked: "${name}" isn't in this result` : all.filter(({ status }) => status !== 'verified' && status !== 'failed').map(({ stage, status, why }) => `${stage}: ${status}${why ? `, ${why}` : ''}`)[0]; };
  const tell = (stage: Stage) => `${stage.stage}: ${[stage.why, ...(stage.findings ?? []).slice(0, 1).map(({ kind, name, what }) => `${kind}: ${name}: ${what}${stage.findings!.length > 1 ? ` (and ${stage.findings!.length - 1} more)` : ''}`)].filter(Boolean).join('; ')}`;
  const came = (): Pick<Answer, 'came_back' | 'because'> => {
    const ways = named(THIS_WAY), bad = ways.find(({ status }) => status === 'failed'); if (bad) return { came_back: bad.evidence?.way === 'halfway' ? 'halfway' : 'no', because: tell(bad) };
    // Rows that were compared, and in which nothing differs but what GBrain's own guide names: that is a difference, and nobody left a part out.
    const isLimit = ({ status, evidence }: Stage) => status === 'unsupported' && Array.isArray(evidence?.named_by_the_guide);
    const after = here.filter(one => (one.status === 'failed' || isLimit(one)) && AFTER.test(one.stage)), gone = after.find(({ findings = [] }) => findings.some(({ kind }) => GONE.has(kind)));
    if (gone) return { came_back: 'not all of it', because: tell(gone) };
    const why = [...['back', 'the same after the way back'].map(name => open(name, named(name).filter(({ stage }) => !stage.startsWith(OF_RETURN)))), open(THIS_WAY), ...here.filter(one => one.status !== 'verified' && one.status !== 'failed' && !isLimit(one) && (AFTER.test(one.stage) || COMPARES.test(one.stage))).map(({ stage, status, why: text }) => `only a part was looked at: ${stage}: ${status}${text ? `, ${text.split('\n')[0]!.slice(0, 300)}` : ''}`)].find(Boolean); if (why) return { came_back: 'nobody knows', because: why };
    // An empty answer means that this command brought nothing: an earlier one had. The pages that were read afterwards are all there, and that is what counts, but it is said.
    const empty = named('back').filter(({ evidence }) => evidence?.brought_back && !Object.keys(evidence.brought_back as object).length).map(({ stage }) => stage), noted = empty.length ? `. "${empty.join('", "')}" only finished what a stopped way back had begun` : '';
    return after.length ? { came_back: 'yes, with differences', because: `${tell(after[0]!)}${after.length > 1 ? `; and ${after.length - 1} more stages` : ''}${noted}` } : { came_back: 'yes', because: `every page was read after the way back, and the folders say that this run brought it back${noted}` };
  };
  const { came_back, because } = came(), copies = named(RECOVERED), lost = copies.find(({ status }) => status === 'failed'), unsure = open(RECOVERED);
  const recoverable: Pick<Answer, 'recoverable' | 'recoverable_because'> = lost ? { recoverable: 'no', recoverable_because: tell(lost) } : unsure ? { recoverable: 'nobody knows', recoverable_because: unsure }
    : { recoverable: came_back === 'not all of it' ? 'only what came back' : 'yes', recoverable_because: `${copies.map(({ evidence }) => `a backup made after the way back (${String(evidence?.made_at)}) was restored into a new folder, and ${String(evidence?.rows)} rows are the same`).join('; ')}${came_back === 'not all of it' ? '. What didn\'t come back isn\'t in it. Keep the folder of the Rust engine' : ''}` };
  return { came_back, because, ...recoverable, not_of_this_run: elsewhere.map(({ stage }) => stage) };
}
