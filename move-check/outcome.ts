// Many stages, one answer: what was found in this revision, how bad it is, and what to do about it. Nothing here runs gbrain.
// The stages, the verdict and the exit code are those of INTERFACE.md (kit/release-proof/proof.ts). This only decides which of them somebody has to hear first.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT, verdictOf, type Finding, type Stage, type Verdict } from './kit/release-proof/proof.ts';

/** One answer of kit/verdicts.py. */
export interface Answer { status: string; answer: string; since?: string; stages?: string[]; numbers?: Record<string, unknown>; /** The guide of the tested commit says so itself, in these words. Then it is a limit that GBrain names, and no fault. */ named_by?: { file: string; says: string }; /** What gbrain or the eye may take for a fault of the move, and a brain that never moved has too. */ same_without_a_move?: string }
export interface Outcome {
  answer: 'something is lost or wrong' | 'nothing failed, but it is not proven' | 'nobody knows' | "gbrain can't do this" | 'release';
  because: string; do: string; where: string[]; also: string[]; /** What GBrain's own guide names. */ limits: string[]; /** What a brain that never moved does too, by a try in this very run. */ also_without_a_move: string[]; not_known: string[];
  /** Every fault and limit above, held against the older commit of kit/baseline.json: those it didn't have, how many it had, and how many nobody asked it about. */ against_before: { new: string[]; known: number; not_compared: number };
}
interface Rule { key: string; harm: string; fix: string; where: string[]; /** The answer that has the same cause. When both failed on the same database, this one is said there and not once more. */ with?: string; /** The checks of rows that this answer already speaks for. */ rows?: string[] }

/** The worst for the owner of a brain first: what is lost, then what reads wrong, then what is refused, then what is only dated or marked wrong. */
export const RULES: readonly Rule[] = [
  { key: 'acknowledged_saves_missing', harm: 'A save that gbrain confirmed is gone after `gbrain engine back`', fix: 'Let an engine that waited for the brain ask again, once it has it, whether the brain was moved back, and refuse the save then', where: ['rust-next/stage1-integrated/crates/gbrain-query/src/records.rs'] },
  { key: 'repeats', harm: 'An agent that never got an answer sends its call again, with the same `request_id`. After a move it is carried out a second time, and undoes what was changed since', fix: 'Take the finished requests along, over and back, so that a repeat gets its first answer', where: ['src/core/brain-copy/tables.ts', 'src/core/brain-copy/bring-back.ts'] },
  { key: 'nights', harm: 'What replaced a fact on the Rust engine is lost for good, `gbrain dream` doesn\'t bring it back', fix: 'Link the fact to the one that replaced it during the way back, and let `gbrain dream` keep that link', where: ['src/core/brain-copy/bring-back.ts', 'src/core/cycle/extract-facts-helpers.ts'] },
  { key: 'told: replaced_facts', harm: 'What replaced a fact isn\'t told as it was saved', fix: 'Link the fact to the one that replaced it during the way back, and let `gbrain dream` keep that link', where: ['src/core/brain-copy/bring-back.ts', 'src/core/cycle/extract-facts-helpers.ts'], with: 'nights' },
  { key: 'told: guesses', harm: 'On the Rust engine a guess of an agent ends what the user said', fix: 'Look at `content_origin` before a fact ends another one', where: ['rust-next/stage1-integrated/crates/gbrain-save/src/memory.rs'] },
  { key: 'told: dates after the way back', harm: 'A fact with a time limit or a start date isn\'t told after the way back as it was saved', fix: 'Bring the fact back with its `valid_from` and `valid_until`', where: ['src/core/brain-copy/bring-back.ts'] },
  { key: 'told: dates', harm: 'A fact saved with a time limit on the Rust engine ends at 00:00 UTC of its last day and not at its time. When that is today, `gbrain recall` never tells it', fix: 'Read the time of `valid_until` and `valid_from` from the facts table, not only the day', where: ['rust-next/stage1-integrated/crates/gbrain-pages/src/lib.rs'] },
  { key: 'told: tags', harm: 'Pages can\'t be found by the tags they had before the move', fix: 'Send the rows of the tags table along with their page', where: ['src/core/brain-copy/read-postgres.ts'], with: 'tags' },
  { key: 'asked: replacements', harm: 'What replaced a fact is told otherwise for a while', fix: 'Link the fact to the one that replaced it during the way back', where: ['src/core/brain-copy/bring-back.ts'], with: 'nights' },
  { key: 'asked: facts', harm: 'A fact is told otherwise after a move', fix: 'Look at the cases that it names, in compare.json of the result', where: [] },
  { key: 'asked: dates', harm: 'A date of a page or of its timeline is told otherwise after a move', fix: 'Look at the cases that it names, in compare.json of the result', where: [] },
  { key: 'superseded_by', harm: 'A fact that was replaced on the Rust engine comes back without the one that replaced it', fix: 'Link the fact to the one that replaced it during the way back', where: ['src/core/brain-copy/bring-back.ts'], with: 'nights', rows: ['return: facts.succession'] },
  { key: 'accented_names', harm: 'A page that was first saved on the Rust engine under a name with an accent isn\'t found by that name after the way back', fix: 'Say in the answer which name the page has now, or open it by both names, as the Rust engine does', where: ['src/core/ops/slug-params.ts'] },
  { key: 'also: tags after the way back', harm: 'A page comes back without a tag that it had', fix: 'Bring the rows of the tags table back with their page', where: ['src/core/brain-copy/bring-back.ts'], rows: ['return: pages.tags'] },
  { key: 'tags', harm: 'Tags from before the move can\'t be read or searched on the Rust engine', fix: 'Send the rows of the tags table along with their page', where: ['src/core/brain-copy/read-postgres.ts'], rows: ['move: pages.tags'] },
  { key: 'asked: tags', harm: 'A tag is told otherwise after a move', fix: 'Send the rows of the tags table along with their page', where: ['src/core/brain-copy/read-postgres.ts'], with: 'tags' },
  { key: 'also: the links of a page', harm: 'After the way back a page has other links than it had on the Rust engine', fix: 'When a local save replaces the links of a page, take away those of an agent\'s save too that its text no longer has. The way back saves like that', where: ['src/core/derived-links.ts', 'src/core/brain-copy/bring-back.ts'], rows: ['return: links.rows', 'return: wanted_links.rows'] },
  { key: 'asked: late links', harm: 'A link to a page that is made later than the page with the link stays missing on the Rust engine. An old brain adds it at its next `gbrain dream`, and that command isn\'t there', fix: 'Send the links that wait for their page (wanted_links) along with the page that has them, so that the engine connects them once the page is there', where: ['src/core/brain-copy/read-postgres.ts'] },
  { key: 'asked: private marks', harm: 'A page that nobody marked private is private after a move, or an agent can read one that its owner marked, or what was made from it', fix: 'Before the way back marks a page, look whether it was open before the move and nothing that it was made from was changed on the Rust engine', where: ['src/core/brain-copy/bring-check.ts'] },
  { key: 'asked: arrivals', harm: 'A page that was saved on the Rust engine doesn\'t say any more how it arrived (source_kind, ingested_via, ingested_at), and gbrain doctor calls that the owner\'s own edit', fix: 'Write these lines on the Rust engine as the old one does, or fill them in from the old row on the way back', where: ['src/core/persistence/page-prepare.ts'] },
  { key: 'refused_saves', harm: 'The Rust engine refuses an edit that the old engine takes', fix: 'Take the edit, or name this limit in the guide on the move', where: [] },
  { key: 'also: until when a forgotten fact held', harm: 'A fact comes back with another start or end than it had on the Rust engine', fix: 'Keep the moment, not only its day', where: [], rows: ['return: facts.dates_in_force'] },
  { key: 'save_dates', harm: 'Pages saved on the Rust engine come back with the time of the return', fix: 'Bring the time of each save back with it, or name this limit in the guide on the move', where: [], rows: ['return: pages.updated_dates', 'return: page_versions.new_dates'] },
  { key: 'content_flag', harm: '`gbrain engine back` names a page as different for a mark that the old brain itself adds', fix: 'Leave content_flag out of that comparison, as trust_tier is', where: ['src/core/brain-copy/bring-back.ts'], rows: ['return: pages.fields'] },
  { key: 'duplicate_links', harm: 'A connection between two pages has a row too many after the way back', fix: 'Look for the connection before adding it', where: ['src/core/brain-copy/bring-back.ts'], rows: ['return: links.rows'] },
  { key: 'also: the words around a link, on Rust', harm: 'A link shows no words on the Rust engine', fix: 'Send the words around a link along with it', where: [], rows: ['move: links.fields'] },
  { key: 'asked: links', harm: 'A link is told otherwise after a move', fix: 'Look at the cases that it names, in compare.json of the result', where: ['src/core/brain-copy/read-postgres.ts'], with: 'also: the words around a link, on Rust' },
  { key: 'also: rows that never moved', harm: 'Rows that stayed in the old brain changed during the way back', fix: 'See which kind of row it names, and whether the way back has to touch it', where: [], rows: ['return: tables.left_in_the_old_brain'] },
];
/** What somebody loses when nobody made an answer for it yet. Any of these comes before a fault that only dates or marks something wrong. */
const LOSS = new Set(['lost_write', 'lost_on_the_way', 'missing', 'changed', 'wrong_read', 'late_write', 'back_again', 'not_recovered']);

/**
 * Which findings an answer is about, by its key. Every other finding in the same stage is said by itself: `the same on the Rust engine` fails for the tags today, and a page that is gone there tomorrow,
 * or has another title, must not stand behind them.
 */
const lostLink = ({ kind, name }: Finding) => kind === 'link_lost' || (kind === 'lost' && name.includes('succession')), told = ({ kind }: Finding) => kind === 'told_otherwise';
const ABOUT: Readonly<Record<string, (one: Finding, stage: string) => boolean>> = {
  acknowledged_saves_missing: ({ kind }, stage) => kind === 'lost_write' && stage.startsWith('saves: '), repeats: ({ kind }, stage) => kind !== 'lost_on_the_way' && stage.startsWith('again: a call sent again'), nights: lostLink, superseded_by: lostLink, 'told: dates': told, 'told: dates after the way back': told, 'told: tags': told, 'told: replaced_facts': told, 'told: guesses': told,
  ...Object.fromEntries(['facts', 'dates', 'links', 'tags', 'replacements', 'late links', 'private marks', 'arrivals'].map(subject => [`asked: ${subject}`, (one: Finding, stage: string) => told(one) && stage.startsWith(`compare: ${subject} `)])),
  'also: tags after the way back': ({ kind }, stage) => kind === 'tags' && /after (?:the way back|that work)$/.test(stage),
  tags: ({ kind, name }, stage) => (kind === 'tags' && !/after (?:the way back|that work)$/.test(stage)) || (kind === 'wrong_read' && name.startsWith('tag on ')), accented_names: ({ kind, name }) => kind === 'wrong_read' && name.includes('renée'),
  'also: the links of a page': ({ kind, name }, stage) => kind === 'back_again' && stage.startsWith('compare: links after') && name.startsWith('on a page that an agent saved, taken out'),   // the same links, seen by who asks
  refused_saves: ({ kind }) => kind === 'refused', save_dates: ({ kind }) => ['time_of_the_return', 'other_time_same_day', 'other_day'].includes(kind), content_flag: ({ kind, what }) => kind === 'held' && what.includes('content_flag'),
};
/** The same for the checks of rows that hold several columns: what of them the answer explains. */
const ROWS_ABOUT: Readonly<Record<string, (one: Finding) => boolean>> = {
  'return: pages.fields': ({ what }) => /^frontmatter: .*content_flag/.test(what), 'move: pages.tags': ({ what }) => what.startsWith('tags: '), 'return: pages.tags': ({ what }) => what.startsWith('tags: '),
  'return: facts.succession': ({ what }) => what.startsWith('superseded_by: '),
};

/** What is gone comes before what only reads wrong, also in a run that was stopped before its questions were answered. */
const GONE = new Set(['lost_write', 'missing', 'not_recovered']), rankOf = (findings: readonly Finding[], isRows = false) => findings.some(({ kind }) => GONE.has(kind)) ? 0.4 : isRows || findings.some(({ kind }) => LOSS.has(kind)) ? 0.5 : RULES.length;
const first = <T>(all: readonly T[]) => all[0];
const tell = (stage: Stage, many = 3): string => { const all = stage.findings ?? [], some = all.slice(0, many).map(({ kind, name, what }: Finding) => `${kind}: ${name}${what ? `: ${what}` : ''}`); return [`${stage.stage}: ${stage.why ?? ''}`.replace(/: $/, ''), ...some, ...(all.length > many ? [`and ${all.length - many} more`] : [])].join('; ').replace(/\s+/g, ' '); };
/** The checks of rows that failed in a stage and that no answer speaks for. A stage without such checks is one thing. */
function unspoken(stage: Stage, spoken: ReadonlySet<string>, rows: ReadonlySet<string>): string[] {
  const checks = stage.evidence?.checks as Record<string, string> | undefined, side = stage.stage.split(', ').at(-1)!;
  if (checks && stage.stage.includes('rows, ')) return Object.entries(checks).filter(([name, status]) => status === 'fail' && !rows.has(`${side}: ${name}`)).map(([name]) => `${side}: ${name}`);
  return spoken.has(stage.stage) ? [] : [''];
}

/** A stage of rows in which nothing is different but what the guide names is a limit too, and no fault. The stage says which checks those are. `answers`: of its database. */
export function limited(stage: Stage, answers: Readonly<Record<string, Answer>>): Stage {
  const checks = stage.evidence?.checks as Record<string, string> | undefined; if (!checks || stage.status !== 'failed') return stage;
  const side = stage.stage.split(', ').at(-1)!, named = new Set(RULES.filter(({ key }) => answers[key]?.named_by).flatMap(({ rows = [] }) => rows)), bad = Object.keys(checks).filter(name => checks[name] === 'fail'), theirs = bad.filter(name => named.has(`${side}: ${name}`)); if (!theirs.length) return stage;
  return { ...stage, status: theirs.length < bad.length ? 'failed' : Object.values(checks).includes('unknown') ? 'blocked' : 'unsupported', why: `${stage.why ?? ''} GBrain's own guide names this limit: ${theirs.join(', ')}.`.trim(), evidence: { ...stage.evidence, named_by_the_guide: theirs } };
}
const DATES_COME_BACK = { file: 'docs/guides/move-to-rust-engine.md', says: 'A changed page counts as changed on the day it comes back.' };
/** The same for a rehearsal that was stopped: nobody asked it the nine questions, but its check of rows had left its report in `folder` before it said its line. The dates of the return are the limit that every run has, by the rule of kit/verdicts.py (save_dates). `tree`: the tested commit, whose guide has to say so. */
export function limitedSoFar(stage: Stage, folder: string, tree: string): Stage {
  const of = stage.stage.match(/^(?:rows|facts: seed (\d+)): rows, return(?=: |, |$)/), report = of && join(folder, of[1] ? `seeds/case-${of[1]}` : 'rows/this-run', 'report.json'), guide = join(tree, DATES_COME_BACK.file); if (!report || stage.status !== 'failed' || !existsSync(report) || !existsSync(guide)) return stage;
  const checks = (JSON.parse(readFileSync(report, 'utf8')) as { checks: { scope: string; check: string; status: string; observed?: { different?: object } }[] }).checks.filter(({ scope }) => scope === 'return'), dates = RULES.find(({ key }) => key === 'save_dates')!.rows!, kinds = checks.filter(({ check }) => dates.includes(`return: ${check}`)).flatMap(({ observed }) => Object.keys(observed?.different ?? {}));
  if (!kinds.length || kinds.some(kind => kind !== 'time_of_the_return') || !readFileSync(guide, 'utf8').replaceAll('**', '').split(/\s+/).join(' ').includes(DATES_COME_BACK.says)) return stage;
  return { ...limited({ ...stage, stage: 'rows, return', evidence: { ...stage.evidence, checks: Object.fromEntries(checks.map(({ check, status }) => [check, status])) } }, { save_dates: { status: 'unsupported', answer: '', named_by: DATES_COME_BACK } }), stage: stage.stage };
}
/** What kit/run.sh always asks for, as the beginnings of the names of its stages. Not here: what depends on what happened, such as a save that was refused. */
const OVER_AND_BACK = ['the commands are there', 'the old brain, before', 'move', 'nothing left behind', 'the same on the Rust engine', 'back', 'the same after the way back'], WITH_WORK = [...OVER_AND_BACK, 'facts said and put right, before', 'work on the Rust engine', 'facts put right on the Rust engine', 'the facts after the way back', 'work after the way back', 'the facts after that work'], ROWS = ['rows, evidence', 'rows, move', 'rows, return'];
const ALWAYS: readonly string[] = ['what is tested', ...WITH_WORK, ...WITH_WORK.map(name => `stopped and run again: ${name}`), 'history of facts', ...['rows', 'facts: seed 1', 'facts: seed 2'].flatMap(of => ROWS.map(name => `${of}: ${name}`)), 'saves: every save', 'told: time limits', 'told: tags', 'told: replaced facts', ...['facts', 'dates', 'links', 'tags', 'replacements', 'late links', 'private marks', 'arrivals'].flatMap(of => [`compare: ${of} after the way back`, `compare: ${of} on the Rust engine`]), 'compare: every question', 'compare: what this comparison', 'again: killed and run again', 'again: a call sent again', 'every kind of row'];
const OTHERS = [...OVER_AND_BACK, 'every save during the move is there', 'every save is there after the way back'], FROM_POSTGRES: readonly string[] = [...['', 'round 2: ', 'round 3: '].flatMap(round => OTHERS.map(name => `${round}others go on saving: ${name}`)), 'succession: ', 'export: '];
/** Whether this gbrain knows `engine move` at all. When it says no, nothing after it was asked, and that is its answer. */
const COMMANDS = 'the commands are there';
/** Nobody misses a stage that isn't there: a rehearsal that leaves one out, for whatever reason, would end as "every check ran". So before it counts as right, what it always asks has to be in it. `all`: its stages, without the name of the database. */
export function leftOut(all: readonly Stage[], database: 'pglite' | 'postgres'): Stage[] {
  if (!['verified', 'unsupported'].includes(verdictOf(all))) return [];
  // Without the command itself none of them could run, and gbrain has said so.
  if (all.some(({ stage, status }) => stage === COMMANDS && status === 'unsupported')) return [];
  const names = [...ALWAYS, ...(database === 'postgres' ? FROM_POSTGRES : [])].filter(name => !all.some(({ stage }) => stage === name || (stage.startsWith(name) && !OVER_AND_BACK.includes(name))));
  return names.length ? [{ stage: 'every check of the rehearsal is in its result', status: 'blocked', why: `${names.length} ${names.length > 1 ? 'are' : 'is'} missing: ${names.slice(0, 6).join('; ')}${names.length > 6 ? ` and ${names.length - 6} more` : ''}` }] : [];
}
/** How far the way from each database was tested. Somebody who reads only the end of the report has to see that Postgres wasn't. */
export type Tested = Record<'pglite' | 'postgres', 'yes' | 'in part' | 'no'>;
export function testedOf(stages: readonly Stage[]): Tested {
  const of = (database: string) => { const its = stages.filter(({ stage }) => stage.startsWith(`${database}: `)), got = (name: string) => its.some(({ stage, status }) => stage === `${database}: ${name}` && (status === 'verified' || status === 'failed')); return !got('move') ? its.some(({ status }) => status === 'failed') ? 'in part' : 'no' : got('back') && !its.some(({ status, stage }) => status === 'not_run' || (status === 'blocked' && /: (over and back|the nine questions|a replaced fact .*)$/.test(stage))) ? 'yes' : 'in part'; };
  return { pglite: of('pglite'), postgres: of('postgres') };
}

interface Fault { rank: number; text: string; of?: string; key?: string; rule?: Rule; isNew: boolean; stage?: Stage }
/** One fault on two databases is one fault. Said once when both say the same, and otherwise side by side. */
function together(faults: readonly Fault[]): Fault[] {
  const groups = new Map<string, Fault[]>(); faults.forEach((one, i) => { const key = one.key ?? `stage ${i}`; groups.set(key, [...(groups.get(key) ?? []), one]); });
  return [...groups.values()].map(some => { if (!some[0]!.of) return some[0]!; const texts = new Map<string, string[]>(); for (const { text, of } of some) texts.set(text, [...(texts.get(text) ?? []), of!]); return { ...some[0]!, isNew: some.some(({ isNew }) => isNew), text: [...texts].map(([text, of]) => `${of.join(' and ')}: ${text}`).join('; ') }; });
}
/** Where one line has losses that were there before and new ones, it says of each new one that it is. */
const which = (some: Finding[], isNew: (one: Finding) => boolean): Finding[] => some.every(isNew) || !some.some(isNew) ? some : some.map(one => (isNew(one) ? { ...one, name: `(new) ${one.name}` } : one));
/** `answers`: for each database, or other rehearsal, what verdicts.py says of it. `stages`: all of them, named `<database>: <stage>`. */
export function outcomeOf(stages: readonly Stage[], answers: Readonly<Record<string, Readonly<Record<string, Answer>>>>, databases: readonly string[], joining = false): { verdict: Verdict; exit: number; outcome: Outcome } {
  // The stages alone can't say that all is right: nobody misses one that isn't there, but the question that it answers stays open. So 0 also needs an answer to every question, for each database.
  const byStages = verdictOf(stages), said = byStages === 'verified' || byStages === 'unsupported' || (joining && byStages === 'blocked') ? databases.flatMap(one => stages.some(({ stage, status }) => stage === `${one}: ${COMMANDS}` && status === 'unsupported') ? [] : answers[one] ? Object.values(answers[one]).map(({ status }) => status) : ['blocked']) : [];
  let verdict: Verdict = said.includes('failed') ? 'failed' : said.some(status => status !== 'verified' && status !== 'unsupported') ? 'blocked' : byStages; const spoken = new Set<string>(), wrong = new Map<string, string[]>(), others = new Map<string, [number, number]>(), rows = new Set<string>(), fresh = new Set<string>(), faults: Fault[] = [], open: string[] = [], more = new Map<string, string[]>();
  // Where the way ended early, one line says what ended it, and one says how much was never asked. Seventy lines say less.
  const unrun = new Set(stages.filter(({ status }) => status === 'not_run').map(({ stage }) => stage.split(': ')[0]!)), held = new Map<string, Set<string>>(), named = new Map<string, string[]>(); let unasked = 0, idle = 0;
  for (const [of, all] of Object.entries(answers)) for (const [key, one] of Object.entries(all)) {
    const rank = RULES.findIndex(rule => rule.key === key), rule = RULES[rank];
    if (one.status === 'verified') continue; for (const stage of one.stages ?? []) spoken.add(`${of}: ${stage}`);
    for (const name of (one.numbers?.new_losses ?? []) as string[]) fresh.add(`${of}: compare: ${key.slice('asked: '.length)} after the way back: ${name}`);
    if (one.numbers?.only_losses) continue;   // its stage says them below, each by its name
    if (one.status !== 'failed' && one.status !== 'unsupported') { if (unrun.has(of)) unasked++; else { const said = one.answer.replace(/\s+/g, ' '); held.set(said, new Set([...(held.get(said) ?? []), of])); } continue; }
    for (const row of rule?.rows ?? []) rows.add(row); wrong.set(of, [...(wrong.get(of) ?? []), key]);
    // What the guide of the tested commit names is a limit and no fault. It has a list of its own, with the sentence.
    if (one.named_by) { const text = `${one.answer.replace(/\.$/, '')}. ${one.named_by.file}: "${one.named_by.says}"`; named.set(text, [...(named.get(text) ?? []), of]); continue; }
    // One cause, one line: what another answer found of it goes there.
    if (rule?.with && all[rule.with]?.status === 'failed') { const main = `${of} ${rule.with}`; more.set(main, [...(more.get(main) ?? []), `${one.since === 'new' && !one.numbers?.only_losses_are_new ? 'NEW: ' : ''}${one.answer}`]); continue; }
    // A limit that no rule names, such as rows that stay behind by design, comes after every fault.
    faults.push({ rank: rule ? rank : RULES.length + (one.status === 'unsupported' ? 1 : 0), text: one.answer, of, key, rule, isNew: one.since === 'new' && !one.numbers?.only_losses_are_new });
  }
  for (const stage of stages) {
    if (stage.status === 'not_run') { idle++; continue; }
    if (stage.status === 'blocked') { if (!spoken.has(stage.stage)) open.push(tell(stage)); continue; }
    if (stage.status !== 'failed' && stage.status !== 'unsupported') continue;
    const [of, ...rest] = stage.stage.split(': '), side = stage.stage.split(', ').at(-1)!, byRows = Boolean(stage.evidence?.checks) && stage.stage.includes('rows, ');
    const other = (stage.findings ?? []).filter(one => { const check = `${side}: ${one.name.split(': ')[0]}`; return byRows ? rows.has(check) && ROWS_ABOUT[check]?.(one) === false : spoken.has(stage.stage) && !wrong.get(of!)?.some(key => ABOUT[key]?.(one, rest.join(': '))); });
    // Somebody else's save that was lost during the way back is the same loss once more: an engine got the brain that was left, and until somebody runs the killed way back again it confirms what is sent to it. One lost during the move isn't, and stands by itself.
    if (wrong.get(of!)?.includes('acknowledged_saves_missing') && stage.findings?.length && stage.findings.every(({ kind, name, what }) => kind === 'lost_write' && (name.startsWith('notes/while-back-') || /^confirmed (while the return ran|after the return was killed)/.test(what))) && (!stage.stage.includes('killed and run again') || stage.findings.some(({ what }) => what.startsWith('confirmed while the return ran')))) { const [n, rounds] = others.get(of!) ?? [0, 0]; others.set(of!, [n + new Set(stage.findings.map(({ name }) => name)).size, rounds + 1]); continue; }
    // A loss that checks/compare found has a rule too: what to do about it, and where. And it is one fault, also when both databases have it.
    const about = /^compare: (.+) after the way back$/.exec(rest.join(': '))?.[1], rule = about && RULES.find(({ key }) => key === `asked: ${about}`);
    if (other.length) { faults.push({ rank: rankOf(other, byRows), text: tell({ ...stage, ...(rule ? { stage: rest.join(': ') } : {}), why: undefined, findings: which(other, ({ name }) => fresh.has(`${stage.stage}: ${name}`)) }), isNew: other.some(({ name }) => fresh.has(`${stage.stage}: ${name}`)), stage, ...(rule ? { of, key: `lost: ${about}`, rule } : {}) }); if (!byRows) continue; }
    const names = unspoken(stage, spoken, rows); if (!names.length) continue;
    faults.push({ rank: rankOf(stage.findings ?? []), text: names[0] ? `${stage.stage}: differs in ${names.join(', ')}` : tell(stage), isNew: false, stage });
  }
  for (const [of, [n, rounds]] of others) more.set(`${of} acknowledged_saves_missing`, [`${n} more that somebody else saved meanwhile, in ${rounds} ${rounds > 1 ? 'rounds' : 'round'}`]);
  for (const one of faults) { const also = more.get(`${one.of} ${one.key}`); if (also) one.text = [one.text, ...also].join('. '); }
  const all = together(faults).sort((a, b) => a.rank - b.rank || Number(b.isNew) - Number(a.isNew)), worst = first(all), also = all.slice(1).map(({ text, isNew, key, rule }) => `${isNew ? 'NEW: ' : ''}${rule && key?.startsWith('told: ') ? `${rule.harm}. ` : ''}${text}`), not_known = [...new Set(open), ...[...held].map(([answer, by]) => `${[...by].join(' and ')}: can't judge: ${answer}`), ...(idle ? [`${idle} stage${idle > 1 ? 's were' : ' was'} not run after that${unasked ? `, so ${unasked} questions have no answer` : ''}`] : [])];
  // A new fault can stand inside the line of a known one that has the same cause.
  const isNew = (one: Fault) => one.isNew || one.text.includes('NEW: '), wasThere = ({ key }: Fault) => key !== undefined && Object.values(answers).some(of => of[key]?.since === 'known'), against_before = { new: all.filter(isNew).map(({ text }) => text), known: all.filter(one => !isNew(one) && wasThere(one)).length, not_compared: all.filter(one => !isNew(one) && !wasThere(one)).length };
  const limits = [...named].map(([text, of]) => `${of.join(' and ')}: ${text}`);
  // A limit that the guide of the tested commit names itself is part of what that commit promises, so it isn't in the way of a release: it stands beside it, with the sentence. Otherwise no gbrain could ever
  // be released, because one of them, the date of a page that comes back, is in every run. That is so only when nothing else is wrong, nothing is open, and every stage was run.
  if (verdict === 'unsupported' && !all.length && limits.length) verdict = not_known.length || stages.some(({ status }) => status === 'blocked' || status === 'not_run') ? 'blocked' : 'verified';
  const same = new Map<string, Set<string>>(); for (const { stage, evidence } of stages) for (const { name, what } of (evidence?.also_without_a_move ?? []) as { name: string; what: string }[]) { const text = `${name}: ${what}`; same.set(text, new Set([...(same.get(text) ?? []), stage.split(': ')[0]!])); }
  const also_without_a_move = [...same].map(([text, of]) => `${[...of].join(' and ')}: ${text}`);
  const end = (answer: Outcome['answer'], because: string, todo: string, where: string[] = []) => ({ verdict, exit: EXIT[verdict], outcome: { answer, because, do: todo, where, also, limits, also_without_a_move, not_known, against_before } });
  if (verdict === 'failed') {
    if (!worst) return end('something is lost or wrong', 'a stage failed and says nothing about it', 'Look at the stages of the result');
    return end('something is lost or wrong', worst.rule ? `${worst.rule.harm}. ${worst.text}${worst.isNew ? '. It is new' : ''}` : `${worst.text}${worst.isNew ? '. It is new' : ''}`, worst.rule ? `${worst.rule.fix}. Then run this again` : `See ${worst.stage ? `the stage "${worst.stage.stage}"` : `the answer "${worst.key}"`} in the result, fix that, and run this again`, worst.rule?.where);
  }
  const setup = stages.find(({ stage, status, evidence }) => status === 'blocked' && SETUP.includes(stage) && !evidence?.goes_on);   // the step that ended it, and not one that it went on after
  if (setup) { const { outcome } = end('nobody knows', tell(setup), String(setup.evidence?.do ?? 'Put that right, and run this again')); return { verdict, exit: EXIT[verdict], outcome: { ...outcome, not_known: ['everything after that, because nothing of it was run'] } }; }
  if (verdict === 'blocked') {
    const ran = stages.some(({ status, stage }) => status === 'verified' && !SETUP.includes(stage)), ended = stages.filter(({ status }) => status === 'not_run').length, cause = stages.find(({ stage, status }) => status === 'blocked' && !SETUP.includes(stage));
    if (!ran || ended) return end('nobody knows', (cause && tell(cause)) ?? first(not_known) ?? 'the check didn\'t get to its end', 'See the log that the result names, put that right, and run this again');
    return end('nothing failed, but it is not proven', `${not_known.length === 1 ? 'One thing is' : `${not_known.length} things are`} open. The first: ${first(not_known) ?? 'a stage that nobody can judge'}`, 'Look at each open point. A race whose moment never came needs more rounds (DURING_MOST=40), and a kind of row that isn\'t there needs a brain that has it');
  }
  if (verdict === 'unsupported') return end("gbrain can't do this", worst?.text ?? 'gbrain refuses something by name', worst?.rule ? worst.rule.fix : 'Name this limit in the guide on the move, or lift it', worst?.rule?.where);
  return end('release', `Nothing is lost or wrong in what this tested. Every check ran, with made-up pages in a brain on ${databases.join(' and one on ')}${limits.length ? `. ${limits.length === 1 ? 'One limit' : `${limits.length} limits`} that GBrain's own guide names ${limits.length === 1 ? 'is' : 'are'} below` : ''}`, 'Read not_checked in the result: that is what this never looks at');
}
/** The same, in one line for the screen. */
export function newLine({ new: fresh, known, not_compared }: Outcome['against_before'], before: string): string | undefined {
  if (!fresh.length && !known && !not_compared) return undefined; const cut = (text: string) => text.length > 300 ? `${text.slice(0, 299)}…` : text;
  const rest = [...(known ? [`${known} ${known > 1 ? 'were' : 'was'} there on ${before} already`] : []), ...(not_compared ? [`${not_compared} ${not_compared > 1 ? 'were' : 'was'} never compared with it`] : [])].join(', and ');
  return `New:   ${fresh.length ? `${fresh.length} that ${before} didn't have: ${fresh.map(cut).join('; ')}` : known ? not_compared ? 'nothing that was compared' : 'nothing' : 'not known'}${rest ? `. ${rest.replace(/ with it$/, known || fresh.length ? ' with it' : ` with ${before}`)}` : ''}`;
}
/** The stages of move-check.ts itself, before gbrain does anything. */
export const SETUP: readonly string[] = ['the verifier is whole', 'the input is this revision', 'the packages are those of its lock', 'the engine is built from it', 'the Postgres server can be used'];
