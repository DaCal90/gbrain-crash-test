// The release check: what the owner of a brain would mind once it went to the Rust engine and came back. Short enough for every release. Everything else is in the whole check, --full.
// Here are its five parts, which run side by side, and what their results say. gbrain is run by the programs of kit/, as in the whole check.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { join } from 'node:path';
import { handedIn, type Stage, type Subject } from './kit/release-proof/proof.ts';

/** One thing that is lost or wrong. `cases`: where it was seen, in words that are the same in every run, so that a later release can be held against this one. */
export interface Loss { id: string; what: string; cases: string[]; examples: string[]; see: string[]; files: string[] }
/** What a release had: kept in releases/, one file for each. */
export interface Before { version: string; revision: string; losses: Record<string, string[]> }
export interface Answer { exit: 0 | 1 | 3 | 4; first: string; losses: Loss[]; isNew: string[]; gone: string[]; limits: string[]; also_without_a_move: string[]; not_known: string[]; /** Checks of rows that differ and aren't a loss for an owner: --full says more. */ for_full: string[] }

const FAILS = 'the move or the way back fails', LATE = 'it took longer than';
/** What is said of a part that was ended by the clock. That is no fault of gbrain, and no proof either. */
export const tookTooLong = (minutes: number): string => `${LATE} ${minutes} minutes and was ended. The same command with --minutes ${minutes * 2} gives it more time`;
/** The worst for an owner first. `see`: what shows it in any new brain, typed by hand. */
const KINDS: readonly { id: string; what: string; see: string[] }[] = [
  { id: 'save lost during engine back', what: 'A save that gbrain confirmed while `gbrain engine back` ran is gone', see: ['gbrain engine move --to ~/rust-brain', 'gbrain engine back &   # and while it runs, again and again, with another name each time:', 'gbrain put notes/one --force --json < note.md   # confirmed', 'gbrain get notes/one   # afterwards: page_not_found'] },
  { id: 'save lost on retry', what: 'After the way back gbrain confirmed a retry of a refused save, but the page is missing', see: ['send the refused save again after the return, then read the page that gbrain confirmed'] },
  { id: 'save text changed', what: 'A save that gbrain confirmed has different text after the way back', see: ['compare the page after the return with the text of the confirmed save, including any retry'] },
  { id: 'refused save present', what: 'A save that gbrain refused is already there before the retry', see: ['read the page after the return, before sending the refused save again'] },
  { id: 'save refused again', what: 'A save that gbrain refused during the way back was refused again after it ended', see: ['send the refused save again after the return and check the answer'] },
  { id: 'save check failed', what: 'The check of saves during the way back failed', see: ['compare the save, its answer and the page read back after the return in saves-during-back.json'] },
  { id: 'save lost after a kill', what: 'A save that gbrain confirmed is gone after `gbrain engine move` or `engine back` was killed and run again', see: ['kill -9 the command in the middle while somebody saves, run the same command again, and ask for each page that was confirmed'] },
  { id: 'old call undoes newer work', what: 'An agent sends a call again, with the same request_id, because it never got the answer. After the move or the way back gbrain carries it out a second time, over what was changed since', see: ['over MCP: put_page notes/harbour "opens at six", with a request_id', 'put_page notes/harbour "opens at seven"', 'gbrain engine move --to ~/rust-brain   # the same after `gbrain engine back`', 'the first put_page once more, word for word, with its request_id', 'gbrain get notes/harbour   # "opens at six" again'] },
  { id: 'page lost or changed', what: 'A page is missing or has another text after the way back', see: ['gbrain get PAGE   # in the brain that came back, against the text that was saved last'] },
  { id: 'deleted page is back', what: 'A page that was deleted is there again after the way back', see: ['gbrain get PAGE   # in the brain that came back'] },
  { id: 'private page opens', what: 'An agent can read a page that its owner marked private, or what was made from it', see: ['over MCP: get_page PAGE   # before the move it says page_not_found, after the way back it gives the text'] },
  { id: 'private mark lost', what: 'A page, an older version of one, or a fact that was private is marked open after the way back', see: ['gbrain get PAGE --json   # its visibility, in the brain that came back, against the same before'] },
  { id: 'private without its owner', what: 'A page is marked private, or closed to agents, after the way back, and nobody asked for that', see: ['gbrain get PAGE --json   # its visibility, in the brain that came back, against the same in a brain that never moved'] },
  { id: 'fact lost or wrong', what: 'A fact is missing, or is told otherwise, after the way back', see: ['gbrain recall --json --limit 100   # in the brain that came back'] },
  { id: 'page not found by its name', what: 'A page that was first saved on the Rust engine under a name with an accent can\'t be opened by that name after the way back. It is in the list, under another name', see: ['gbrain engine move --to ~/rust-brain', 'gbrain put people/zoë-brandt < note.md', 'gbrain engine back', 'gbrain get people/zoë-brandt   # page_not_found', 'gbrain list   # people/zoe-brandt'] },
  { id: 'tag lost or wrong', what: 'A page has lost a tag, or has another one, after the way back', see: ['gbrain get PAGE --json   # its tags, in the brain that came back'] },
  { id: 'date lost or wrong', what: 'A date of a page, a fact or a timeline is another one after the way back', see: ['gbrain get PAGE --json; gbrain entity-timeline PAGE --json   # in the brain that came back'] },
  { id: 'fact without its successor', what: 'A fact that was replaced on the Rust engine doesn\'t say any more what replaced it', see: ['gbrain engine move --to ~/rust-brain', 'gbrain remember "The shop closes at six." --entity companies/cord-works --provenance me --replaces ID', 'gbrain engine back', 'gbrain recall --include-expired --json   # superseded_by of the old fact is null'] },
  { id: 'link changed', what: 'The type or dates of a link changed after the way back', see: ['gbrain entity PAGE --json   # compare the outgoing links before and after the move'] },
  { id: 'link lost', what: 'A link from one page to another is gone after the way back', see: ['gbrain backlinks PAGE --json   # in the brain that came back, against the same before the move'] },
  { id: 'link is back', what: 'A link that somebody took out of a page on the Rust engine is there again after the way back', see: ['gbrain engine move --to ~/rust-brain', 'take [[people/mara-quill]] out of a page that an agent had saved', 'gbrain engine back', 'gbrain backlinks people/mara-quill   # names that page again'] },
  { id: FAILS, what: '`gbrain engine move` or `gbrain engine back` doesn\'t get to its end', see: ['the log beside the result has its words'] },
];
const LIMIT = { file: 'docs/guides/move-to-rust-engine.md', says: 'A changed page counts as changed on the day it comes back.', is: 'A page that was changed on the Rust engine has the date of the way back, and not of its save' };
/** Where a check of rows belongs. What isn't here, such as the words around a link, is for --full. */
export const ROWS: Readonly<Record<string, string>> = { 'pages.rows': 'page lost or changed', 'pages.text': 'page lost or changed', 'page_versions.rows': 'page lost or changed', 'pages.tags': 'tag lost or wrong', 'pages.created_dates': 'date lost or wrong', 'pages.updated_dates': 'date lost or wrong', 'page_versions.new_dates': 'date lost or wrong', 'facts.rows': 'fact lost or wrong', 'facts.fields': 'fact lost or wrong', 'facts.dates_in_force': 'date lost or wrong', 'facts.succession': 'fact without its successor', 'timeline_entries.rows': 'date lost or wrong', 'links.rows': 'link is back',
  'pages.fields': 'page lost or changed', 'untouched.whole_rows': 'page lost or changed', 'page_versions.new': 'page lost or changed', 'facts.recorded_dates': 'date lost or wrong', 'facts.live_side_by_side': 'fact lost or wrong', 'facts.forgotten': 'fact lost or wrong', 'pages.visibility': 'private mark lost', 'page_versions.visibility': 'private mark lost', 'facts.visibility': 'private mark lost' };
/** Nothing of this kind is in these brains, so an empty check says no more than that. The two brains side by side are asked about both. */
const MAY_BE_EMPTY = ['facts.forgotten', 'timeline_entries.rows'];
/** Of a page as gbrain itself answers, after the way back. */
const PAGE: Readonly<Record<string, string>> = { missing: 'page lost or changed', changed: 'page lost or changed', lost_write: 'page lost or changed', back_again: 'deleted page is back', extra: 'deleted page is back', tags: 'tag lost or wrong', date: 'date lost or wrong', timeline: 'date lost or wrong' };
/** What each part has to have answered, by the beginnings of the names of its stages. "Nothing is lost" needs all of them: a part that is missing, cut short or never begun is no proof, whatever the others say. */
const OWED: Readonly<Record<'over' | 'saves' | 'killed' | 'again', readonly string[]>> = { over: ['what is tested', 'the commands are there', 'the old brain, before', 'facts said and put right, before', 'move', 'work on the Rust engine', 'facts put right on the Rust engine', 'back', 'the same after the way back', 'the facts after the way back', 'work after the way back', 'the facts after that work', 'rows: rows, return'], saves: ['every save acknowledged'], killed: ['killed and run again: '], again: ['a call sent again'] };
export const PARTS: Readonly<Record<string, string>> = { over: 'over and back', saves: 'saves during engine back', killed: 'killed and run again', again: 'old calls sent again', beside: 'two brains side by side' };
/** So many questions both brains have to have answered, of each kind that an owner would mind. */
const ASKED: Readonly<Record<string, number>> = { pages: 3, facts: 8, dates: 6, tags: 8, replacements: 3, 'private marks': 4, links: 2 };
const ROWS_RETURN = 'rows: rows, return', ON_RUST = /^(?:work|facts put right) on the Rust engine$/;
const AFTER = /^(?:the same after the way back|work after the way back)$/, FACTS_AFTER = /^the facts after (?:the way back|that work)$/;

interface Side { stopped_by: string | null; looks: { answers: { subject: string; case: string; ask?: unknown[]; want: unknown; got?: unknown; error?: string; cannot?: string }[] }[] }
/** What both brains say of a page that is private. Only one way round is a page that opens. The other one is a page that closes. */
const OPEN: readonly unknown[] = ['an agent can read it', 'no mark'], CLOSED: readonly unknown[] = ['closed to an agent', 'marked private'], opens = (is: unknown, was: unknown): boolean => OPEN.includes(is) && CLOSED.includes(was);
const privateAs = (is: string, was: string): string | undefined => opens(is, was) ? is === 'no mark' ? 'private mark lost' : 'private page opens' : opens(was, is) ? 'private without its owner' : undefined;
/** Two brains did the same, and one of them never moved. Only what is right without the move, and wrong with it each time it was asked, is the move's. */
export function besideOf(said: { sides: Record<'trip' | 'stay', Side> }): { wrong: { subject: string; name: string; is: string; was: string; /** The brain that stayed has something in its list that this one lacks. The words around a link are no such thing. */ gone?: true; changedEdge?: true }[]; also: string[]; open: string[] } {
  type Observation = Side['looks'][number]['answers'][number];
  const { trip, stay } = said?.sides ?? {}, open: string[] = [], also: string[] = [], wrong: ReturnType<typeof besideOf>['wrong'] = [], short = (one: unknown) => (typeof one === 'string' ? one : JSON.stringify(one)).slice(0, 160);
  for (const [name, side] of [['the brain that moved', trip], ['the brain that stayed', stay]] as const) if (side?.stopped_by) open.push(`${name} stopped: ${String(side.stopped_by).replace(/\s+/g, ' ').slice(0, 300)}`);
  const at = (side: Side, index: number) => {
    const look = side?.looks?.[index], items = new Map<string, Observation | undefined>();
    if (!look) return items;
    if (!Array.isArray(look.answers) || ('phase' in look && look.phase !== (index ? 'after gbrain dream' : 'after the way back'))) { open.push('missing answers or unexpected phase'); return items; }
    for (const one of look.answers) {
      if (!one?.subject || !one.case) { open.push('a question has no subject or case'); continue; }
      const name = `${one.subject}: ${one.case}`;
      items.set(name, items.has(name) ? undefined : one);
    }
    return items;
  };
  const first = at(trip, 0), again = at(trip, 1), still = at(stay, 0), same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), list = (all: unknown): unknown[] => Array.isArray(all) ? all : [], lacks = (is: unknown[], was: unknown[]) => was.filter(x => !is.some(y => same(x, y))), pages = (all: unknown) => list(all).map(x => Array.isArray(x) ? x[0] : x);
  if (!first.size && !still.size) open.push('neither brain has answers after the way back');
  for (const name of new Set([...first.keys(), ...still.keys(), ...again.keys()])) {
    const one = first.get(name), truth = still.get(name);
    if (one?.got == null || truth?.got == null || one.want === undefined || !same(one.want, truth.want)) { open.push(`${name}: ${one?.error ?? one?.cannot ?? truth?.error ?? truth?.cannot ?? 'no matching pair of answers after the way back'}`.replace(/\s+/g, ' ').slice(0, 300)); continue; }
    const later = again.get(name), match = same(one.got, truth.got), controlRight = one.want === null || same(truth.got, one.want);
    // Side.quick repeats got != want, including cases where want is null and the control supplies the answer.
    // A private page that opened once was already exposed.
    const exposed = one.subject === 'private marks' && controlRight && !match && opens(one.got, truth.got);
    if (!exposed && !same(one.got, one.want) && (later?.got == null || !same(later.want, one.want))) {
      if (!trip.stopped_by) open.push(`${name}: after gbrain dream: ${later?.error ?? later?.cannot ?? 'no matching second answer'}`.replace(/\s+/g, ' ').slice(0, 300));
      continue;
    }
    if (match) continue;
    // Neither is right. But what the brain that stayed still has of the right answer, and the one that moved doesn't, is lost with the move.
    const lost = lacks(list(one.got), list(truth.got)).some(x => list(one.want).some(y => same(x, y)));
    if (!controlRight && !lost) { if (!same(one.got, one.want)) also.push(`${name}: ${short(one.got)}, and without a move ${short(truth.got)}`); continue; }
    if (!exposed && same(later?.got, truth.got)) continue;
    wrong.push({ subject: one.subject, name: one.case, is: short(one.got), was: short(truth.got), ...(one.ask?.[0] !== 'words' && lacks(pages(one.got), pages(truth.got)).length ? { gone: true } :
      one.subject === 'links' && one.ask?.[0] === 'edges' && lacks(list(one.got), list(truth.got)).length ? { changedEdge: true } : {}) });
  }
  return { wrong, also, open };
}
const BESIDE: Readonly<Record<string, string>> = { pages: 'page not found by its name', facts: 'fact lost or wrong', dates: 'date lost or wrong', tags: 'tag lost or wrong', replacements: 'fact without its successor' };

export interface Parts { over?: Stage[]; saves?: Stage[]; killed?: Stage[]; again?: Stage[]; beside?: Parameters<typeof besideOf>[0]; /** Why a part has no result. */ broken: Record<string, string>; /** The sentence on the dates is in the guide of the tested commit. */ namedLimit: boolean; /** The disk was full for a moment, so a command that fails says nothing about gbrain. */ diskFull?: boolean }
/** What the five parts say together. Nothing here runs or reads anything. */
export function answerOf(parts: Parts, before: Before | undefined): Answer {
  const all = new Map<string, Loss>(), not_known: string[] = [], also: string[] = [], limits = new Set<string>(), elsewhere = new Set<string>();
  const add = (id: string, name: string, example: string, file: string): void => { const kind = KINDS.find(one => one.id === id)!, loss = all.get(id) ?? { id, what: kind.what, cases: [], examples: [], see: kind.see, files: [] }; all.set(id, loss); for (const [list, one] of [[loss.cases, name], [loss.examples, example], [loss.files, file]] as const) if (!list.includes(one)) list.push(one); };
  const own = new Set(Object.values(PARTS)); for (const [name, why] of Object.entries(parts.broken)) if (!own.has(name)) not_known.push(`${name}: ${why}`);
  for (const { stage, status, why, findings = [], evidence } of parts.over ?? []) {
    if (status === 'not_run') continue; const file = 'over/result.json', open = (): void => { not_known.push(`over and back: ${stage}: ${why ?? findings[0]?.what ?? status}`); };
    if (/^(?:move|back)$/.test(stage)) {
      // The command itself ended badly, or said that it did and the brain isn't where it should be. Ended from outside (137, 143) or blocked after a good end, such as when nobody got a save in meanwhile, is a question and not a loss.
      const code = (evidence as { exit?: number | null } | undefined)?.exit, real = findings.filter(({ kind }) => !['held', 'kept'].includes(kind)), fails = status === 'failed' ? real.length > 0 || !findings.length : status === 'unsupported' || (typeof code === 'number' && ![0, 130, 137, 143].includes(code));
      if (fails && !parts.diskFull) add(FAILS, stage, `gbrain engine ${stage}: ${why ?? (real.length ? `${real[0]!.name}: ${real[0]!.what}` : status)}`, file); else if (fails || status === 'blocked') open();
    } else if (AFTER.test(stage) || FACTS_AFTER.test(stage)) { for (const { kind, name, what } of findings) add(FACTS_AFTER.test(stage) ? 'fact lost or wrong' : PAGE[kind] ?? 'page lost or changed', name, `${name}: ${what}`, file); if (status !== 'verified' && !(status === 'failed' && findings.length)) open(); }
    else if (stage === ROWS_RETURN) {
      for (const one of findings) {
        const check = one.name.split(': ')[0]!, id = ROWS[check]; if (!id || (check === 'links.rows' && !['back_again', 'missing'].includes(one.kind))) { elsewhere.add(check); continue; }
        if (one.kind === 'time_of_the_return' && parts.namedLimit) { limits.add(`${LIMIT.is}. ${LIMIT.file}: "${LIMIT.says}"`); continue; }
        if (id === 'private mark lost' && one.kind !== 'got_wider') { not_known.push(`over and back: in the rows, ${one.name}: ${one.what}`); continue; }
        if (check === 'links.rows' && one.kind === 'missing') add('link lost', `in the rows, ${check}`, `${one.name}: ${one.what}`, 'over/rows/this-run/report.json');
        else add(id, `in the rows, ${check}`, check === 'links.rows' ? `the link to ${/"([^"]+)"\], *"/.exec(one.what.split('observed').at(-1)!)?.[1] ?? '?'}` : `${one.name}: ${one.what}`, 'over/rows/this-run/report.json');
      }
      if (status !== 'verified' && !(status === 'failed' && findings.length)) open();
      // A check that compared nothing, or doesn't know, is no proof, also beside another one that found something.
      const checks = (evidence?.checks ?? {}) as Record<string, string>, silent = Object.keys(ROWS).filter(name => !['pass', 'fail'].includes(checks[name]!) && !(checks[name] === 'empty' && MAY_BE_EMPTY.includes(name))); if (silent.length && status !== 'blocked') not_known.push(`over and back: in the rows nobody could compare ${silent.join(', ')}`);
    } else if (OWED.over.includes(stage) && (status !== 'verified' && !(status === 'failed' && ON_RUST.test(stage)))) open();   // what is wrong while the brain is on the Rust engine is for --full
    for (const { name, what } of (evidence?.also_without_a_move ?? []) as { name: string; what: string }[]) also.push(`${name}: ${what}`);
  }
  for (const { stage, status, why, findings = [], evidence } of parts.saves ?? []) {
    if (status === 'failed') {
      const n = evidence as Record<string, number> | undefined, retry = stage.startsWith('a refused'), file = 'saves-during-back.json';
      const scenario = retry ? 'a refused save, sent once more' : 'saves by two people and an agent';
      const ids: Record<string, string> = { changed: 'save text changed', refused_but_there: 'refused save present', refused_again: 'save refused again', lost_write: retry ? 'save lost on retry' : 'save lost during engine back' };
      const missing = findings.filter(one => one.kind === 'lost_write');
      if (!retry && missing.length && n?.acknowledged) add('save lost during engine back', scenario, `${n.acknowledged_and_missing} of ${n.acknowledged} confirmed saves are gone, in ${n.returns_with_one} of ${n.returns} returns: ${missing.slice(0, 4).map(({ name }) => name).join(', ')}`, file);
      for (const { kind, name, what } of findings) {
        if (kind === 'lost_write' && !retry && n?.acknowledged) continue;
        add(ids[kind] ?? 'save check failed', scenario, `${name}: ${what}`, file);
      }
      if (!findings.length) add('save check failed', scenario, why ?? stage, file);
      if (n?.inconclusive) not_known.push(`saves during engine back: inconclusive retries: ${n.inconclusive}`);
      if (n?.acknowledged_and_unclear) not_known.push(`saves during engine back: confirmed saves that could not be read back: ${n.acknowledged_and_unclear}`);
    }
    else if (status !== 'verified') not_known.push(`saves during engine back: ${why}`);
  }
  const required = ['rehearsal_ended', 'every_save_accounted_for', 'move_finished', 'return_finished', 'acknowledged_after_move', 'acknowledged_after_return', 'acknowledged_saves_survive', 'no_late_saves', 'nothing_unobservable'];
  for (const { stage, status, why, findings = [], evidence } of parts.killed ?? []) {
    if (status === 'failed') add('save lost after a kill', stage, `${why}: ${findings.slice(0, 4).map(({ name }) => name).join(', ')}`, 'killed/');
    // Whether the narrow moment came is asked of the saves during engine back, where it is made to come three times. Here it is enough that every confirmed save is there.
    else if (status !== 'verified' && !(status === 'blocked' && typeof evidence?.confirmed === 'number' && evidence.confirmed > 0 && evidence.confirmed_and_gone === 0 && required.every(key => (evidence.checks as Record<string, string> | undefined)?.[key] === 'pass'))) not_known.push(`killed and run again: ${why}`);
  }
  for (const { status, why, findings = [], evidence } of parts.again ?? []) {
    if (status === 'failed') for (const one of (evidence?.open ?? []) as string[]) not_known.push(`old calls sent again: ${one}`);
    for (const { name, what } of findings) { const [when, one] = name.split(': ') as [string, string]; add('old call undoes newer work', `${when.replace('repeat-', '').replaceAll('-', ' ')}: ${one}`, `${when.replace('repeat-', '').replaceAll('-', ' ')}, ${one}: ${what}`, 'again/'); }
    if (status !== 'verified' && !(status === 'failed' && findings.length)) not_known.push(`old calls sent again: ${why ?? status}`);
  }
  for (const [name, why] of Object.entries(parts.broken)) if (own.has(name)) not_known.push(`${name}: ${why}`);
  const ended = new Set(Object.keys(parts.broken)); for (const name of ['over', 'saves', 'killed', 'again'] as const) { const has = parts[name]; if (!has) { if (!ended.has(PARTS[name]!)) not_known.push(`${PARTS[name]}: it has no result`); continue; } const lacks = OWED[name].filter(begin => !has.some(({ stage, status }) => status !== 'not_run' && (stage === begin || (/[: ]$|acknowledged$|again$|return$/.test(begin) && stage.startsWith(begin))))); if (lacks.length) not_known.push(`${PARTS[name]}: nobody asked ${lacks.slice(0, 4).join('; ')}${lacks.length > 4 ? ` and ${lacks.length - 4} more` : ''}`); }
  if (!parts.beside && !ended.has(PARTS.beside!)) not_known.push(`${PARTS.beside}: it has no result`);
  if (parts.beside) { const { wrong, open, also: same } = besideOf(parts.beside), asked = parts.beside.sides?.trip?.looks?.[0]?.answers ?? [], short: string[] = []; for (const [subject, least] of Object.entries(ASKED)) { const n = asked.filter(one => one.subject === subject && one.got !== undefined).length; if (n < least) short.push(subject); if (n < least) not_known.push(`two brains side by side: ${n} answers about ${subject}, and ${least} are needed`); } for (const { subject, name, is, was, gone, changedEdge } of wrong) if (subject === 'links' && gone) add('link lost', name, `${name}: ${is}. Without the move: ${was}`, 'beside.json'); else if (changedEdge) add('link changed', name, `${name}: ${is}. Without the move: ${was}`, 'beside.json'); else if (subject === 'private marks') { const id = privateAs(is, was); if (id) add(id, name, `${name}: ${is}. Without the move: ${was}`, 'beside.json'); else not_known.push(`two brains side by side: ${subject}: ${name}: ${is}. Without the move: ${was}`); } else if (!BESIDE[subject]) elsewhere.add(`${subject}, ${name}`); else add(subject === 'pages' && name.includes('deleted on Rust') && !name.includes('restored') ? 'deleted page is back' : subject === 'pages' && name.includes('restored') ? 'page lost or changed' : BESIDE[subject]!, name, subject === 'facts' && is === 'private' && was === 'world' ? `${name}: marked private, so an agent doesn't get it any more. Its owner still does. Without the move an agent gets it` : `${name}: ${is}. Without the move: ${was}`, 'beside.json'); also.push(...same); not_known.push(...open.filter(one => !one.endsWith('no matching pair of answers after the way back') || !short.some(subject => one.startsWith(subject + ': '))).map(one => `two brains side by side: ${one}`)); }
  const losses = KINDS.flatMap(({ id }) => all.get(id) ?? []), isNew = before ? losses.flatMap(({ id, what, cases }) => { const had = before.losses[id]; if (!had) return [what]; const more = cases.filter(one => !had.includes(one)); return more.length ? [`${what}. Known, but not for: ${more.slice(0, 5).join('; ')}`] : []; }) : [], gone = before ? Object.keys(before.losses).filter(id => !all.has(id) && !not_known.length && !(id === 'save lost after a kill' && (parts.killed ?? []).some(({ status }) => status !== 'verified')))   // that one is a race, and only a run in which its moment came can say that it is over
   .map(id => KINDS.find(one => one.id === id)?.what ?? id) : [];
  const none = parts.over?.find(({ stage, status }) => stage === 'the commands are there' && status === 'unsupported'); if (none) return { exit: 4, first: `NOT POSSIBLE HERE: ${none.why}. So there is nothing to check`.replace(/\s+/g, ' '), losses: [], isNew: [], gone: [], limits: [], also_without_a_move: [], not_known: [], for_full: [] };
  const late = Object.entries(parts.broken).filter(([name, why]) => own.has(name) && why.startsWith(LATE)), exit = losses.length ? 1 : not_known.length ? 3 : 0, first = losses.length ? `${losses[0]!.id === FAILS ? 'IT DOESN\'T WORK' : `LOST OR WRONG after the ${losses[0]!.examples[0]!.startsWith('after the move') ? 'move' : 'way back'}`}: ${losses[0]!.what}. ${losses[0]!.examples[0]}${losses.length > 1 ? `. And ${losses.length - 1} more, below` : ''}` : not_known.length && !(['over', 'saves', 'killed', 'again', 'beside'] as const).some(name => parts[name]) ? `NOT PROVEN: nothing was tested. ${not_known[0]}` : late.length ? `NOT FINISHED: ${late.map(([name]) => name).join(', ')}: ${late[0]![1]}. Nothing is lost in what the others looked at` : not_known.length ? `NOT PROVEN: nothing is lost in what was looked at, but ${not_known.length === 1 ? 'one thing is' : `${not_known.length} things are`} open. ${not_known[0]}` : 'NOTHING LOST: every save, page, fact, link, tag and date is there after the way back, nothing deleted came back, and no private page opens';
  return { exit, first: first.replace(/\s+/g, ' '), losses, isNew, gone, limits: [...limits], also_without_a_move: [...new Set(also)], not_known, for_full: [...elsewhere] };
}
/** The report, its answer first. */
export function told(answer: Answer, about: { version: string; revision: string; before?: Before; seconds: number; folder: string; stopped?: string; spent?: Record<string, number> }): string {
  const cut = (text: string, n = 420) => text.replace(/\s+/g, ' ').length > n ? `${text.replace(/\s+/g, ' ').slice(0, n - 1)}…` : text.replace(/\s+/g, ' '), { losses, before } = { losses: answer.losses, before: about.before }, was = before ? `${before.version} (${before.revision.slice(0, 12)})` : '', lines = [about.stopped ? `${about.stopped} Until then: ${answer.first}` : answer.first];
  if (answer.exit === 4) return [...lines, '', `Tested: gbrain ${about.version}, commit ${about.revision.slice(0, 12)}. Everything in ${about.folder}`].join('\n');
  if (before && before.revision !== about.revision) lines.push(answer.isNew.length ? `NEW since ${was}: ${answer.isNew.map(one => cut(one, 260)).join(' | ')}` : losses.length ? `NEW since ${was}: nothing. What is below was there already${answer.not_known.length ? '. Other comparisons are incomplete' : ''}` : answer.not_known.length ? `NEW since ${was}: comparison incomplete` : `NEW since ${was}: nothing`, ...(answer.gone.length ? [`NO LONGER THERE since ${was}: ${answer.gone.join(' | ')}`] : []));
  else if (!before) lines.push('NEW since the last release: nobody knows, there is no result of one in releases/');
  for (const [i, one] of losses.entries()) lines.push('', `${i + 1}. ${one.what}`, ...one.examples.slice(0, 4).map(text => `   - ${cut(text)}`), ...(one.examples.length > 4 ? [`   - and ${one.examples.length - 4} more`] : []), '   To see it in a new brain:', ...one.see.map(text => `     ${text}`), `   In the result: ${one.files.join(', ')}`);
  const list = (title: string, all: readonly string[]) => all.length ? ['', title, ...all.map(one => `   - ${cut(one)}`)] : [];
  lines.push(...list('Nobody knows:', answer.not_known), ...list('Limits that GBrain\'s own guide names, and so no fault:', answer.limits), ...list('The same in a brain that never moved, and so no fault of the move:', answer.also_without_a_move), ...list('Different in the rows, and nothing that an owner would miss. `--full` says more:', answer.for_full.length ? [answer.for_full.join(', ')] : []));
  return [...lines, '', `Tested: gbrain ${about.version}, commit ${about.revision.slice(0, 12)}, PGLite, made-up pages, ${Math.floor(about.seconds / 60)} min ${about.seconds % 60} s. Everything in ${about.folder}`, ...(Object.keys(about.spent ?? {}).length ? [`Time: ${Object.entries(about.spent!).map(([name, n]) => `${name} ${n} s`).join(', ')}. Parts that run at the same time overlap`] : []), 'Not looked at here: Postgres, and what gbrain answers while the brain is on the Rust engine. `--full` does both. Never looked at: embeddings, search, several members or sources, your own Git folder, a full disk'].join('\n');
}

/** The answer as a stage, in the words of kit/INTERFACE.md. Whoever reads only the stages, as --evidence does, has to find there what was lost: a run is never better than the worst of them. */
export const stageOf = ({ first, losses }: Answer, status: Stage['status']): Stage => ({ stage: 'the release check', status, ...(status === 'verified' ? {} : { why: first }), ...(losses.length ? { findings: losses.map(({ id, what, examples }) => ({ kind: id, name: examples[0] ?? id, what })) } : {}) });

/** What a container gives, or the machine. */
export function roomFor(parts: number): number {
  const read = (file: string) => { try { return readFileSync(file, 'utf8').trim(); } catch { return ''; } }, [quota, period] = read('/sys/fs/cgroup/cpu.max').split(' ').map(Number), most = Number(read('/sys/fs/cgroup/memory.max'));
  const cores = Math.min(navigator.hardwareConcurrency, quota && period ? quota / period : Infinity), memory = Math.min(totalmem(), most || Infinity) / 2 ** 30; return Math.max(1, Math.min(parts, Math.floor(cores - 1), Math.floor(memory / 2.4)));   // a side of it takes 1.3 GB for a moment, and one that waits for a processor tests another moment than it means to
}
/** After this a part is ended, so that one which hangs doesn't keep the answer of the others. On a machine with a load of 55 the longest of them wasn't done after 25. `--minutes` gives more. */
export const MINUTES = 45;
export interface Step { name: string; title: string; minutes: number; command: string[]; env?: Record<string, string>; cwd?: string }
/** The five parts. `kit` and `rows` go into a command as they are, so they have no spaces. Each part has a folder of its own for what it makes, so that it can be ended alone. */
export function steps(kit: string, at: string, tree: string, engine: string, files: string, rows: string): Step[] {
  const python = (script: string, ...args: string[]) => ['python3', '-I', '-B', join(kit, 'checks', script), ...args], again = (out: string, only: string) => python('again/again.py', '--out', join(at, out), '--only', only);
  return [
    { name: 'beside', title: 'two brains take the same steps, and one of them never moves', minutes: MINUTES, command: python('compare/compare.py'), env: { COMPARE_QUICK: '1', COMPARE_KEEP: join(at, 'beside.json') } },
    { name: 'over', title: 'over to the Rust engine and back, with work on both sides', minutes: MINUTES, cwd: join(kit, 'release-proof'), command: [process.execPath, 'release-proof.ts', '--checkout', tree, '--gbrain-engine', engine, '--files', files, '--leave-out', 'proposals', '--not-shown', 'access_members.rows,content_chunks.embeddings', '--corrections', '--check', `rows=bash ${join(kit, 'checks/rows.sh')} ${rows}`, '--report', join(at, 'over/result.json')], env: { KEEP_EVIDENCE: join(at, 'over/rows') } },
    { name: 'saves', title: 'two people and an agent save while `gbrain engine back` runs', minutes: MINUTES, command: python('recovery/during.py'), env: { DURING_TIMES: '3', DURING_MOST: '6', DURING_KEEP: join(at, 'saves-during-back.json') } },
    { name: 'again', title: 'an agent sends old calls again', minutes: MINUTES, command: again('again', 'repeat-on-the-old-engine,repeat-on-rust,repeat-after-the-move,repeat-after-the-return') },
    { name: 'killed', title: '`engine move` and `engine back` are killed and run again', minutes: MINUTES, command: again('killed', 'closed-bringing'), env: { AGAIN_TRIES: '1' } },
  ];
}
/** Their results, as far as they are there. */
export function partsIn(at: string, subject: Subject, tree: string, broken: Record<string, string>): Parts {
  const text = (name: string) => existsSync(join(at, name)) ? readFileSync(join(at, name), 'utf8') : undefined, guide = existsSync(join(tree, LIMIT.file)) ? readFileSync(join(tree, LIMIT.file), 'utf8').replaceAll('**', '').split(/\s+/).join(' ') : '';
  const stages = (name: string, file: string): Stage[] | undefined => { const said = text(file); return said === undefined ? undefined : handedIn(name, said, subject).map(one => ({ ...one, stage: one.stage.startsWith(`${name}: `) ? one.stage.slice(name.length + 2) : one.stage })); };
  const beside = (() => { const said = text('beside.json'); if (said === undefined) return undefined; let one: any; try { one = JSON.parse(said); } catch { broken[PARTS.beside!] = 'beside.json breaks off'; return undefined; } if (!one?.sides?.trip || !one.sides.stay) { broken[PARTS.beside!] = 'beside.json has no answers of both brains'; return undefined; } if (one.revision !== subject.revision || one.engine_sha256 !== subject.engine_sha256) { broken[PARTS.beside!] = 'its result is of another commit or engine'; return undefined; } return one; })();
  return { over: stages('over', 'over/result.json'), saves: stages('saves', 'saves.json'), killed: stages('killed', 'killed.json'), again: stages('again', 'again.json'), beside, broken, namedLimit: guide.includes(LIMIT.says) };
}
/** The newest release that somebody kept a result of, and that isn't the commit which is tested: releases/VERSION.json. */
export function lastRelease(folder: string, revision: string): Before | undefined {
  const all = (existsSync(folder) ? readdirSync(folder) : []).filter(name => name.endsWith('.json')).map(name => JSON.parse(readFileSync(join(folder, name), 'utf8')) as Before), number = (one: Before) => one.version.split('.').map(part => part.padStart(6, '0')).join('.');
  return all.sort((a, b) => number(b).localeCompare(number(a))).find(one => !one.revision.startsWith(revision) && !revision.startsWith(one.revision));
}
export const keptAs = (answer: Answer, version: string, revision: string): Before => ({ version, revision, losses: Object.fromEntries(answer.losses.map(({ id, cases }) => [id, [...cases].sort()])) });
export const makeRoom = (at: string): void => { mkdirSync(join(at, 'over'), { recursive: true }); writeFileSync(join(at, 'kind.txt'), 'release check\n'); };
