// One command for one revision: the pages of a made-up company go into a gbrain brain, over to the Rust engine with `gbrain engine move`, are worked on there, and come back with
// `gbrain engine back`. After each step every page is held against the file it came from. Stage by stage, as JSON, on stdout; the same for people on stderr.
//   bun release-proof.ts --checkout ~/gbrain --gbrain-engine ~/gbrain/rust-next/stage1-integrated/target/release/gbrain-engine
// The old brain is a PGLite one, or with --postgres-env a database of its own on a Postgres server.
// Exit code 0: every stage was run and is right. 1: something is wrong, known or not. 2: usage. 3: blocked, nobody knows. 4: this gbrain says that it can't do it.
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { everyFact, everyPage, killBelow, MANY, stopAll, type Agent, type Listed, type Reply, settle } from './agent.ts';
import { Database, files, Gbrain, HEADER, run, type Kill, type Ran } from './gbrain.ts';
import { EXIT, handedIn, historyOf, notChecked, oneSided, openIn, SCHEMA, unseen, verdictOf, type Finding, type Stage, type Subject } from './proof.ts';
import { cut, hide, line, note } from './text.ts';

const HERE = import.meta.dir, FIXTURE = join(HERE, 'fixture'), sha = (data: string | Uint8Array) => new Bun.CryptoHasher('sha256').update(data).digest('hex'), shaOf = (file: string) => sha(readFileSync(file));
/** One hash for many files: of the list of their hashes, by name. */
const digest = (root: string, names: readonly string[]) => sha([...names].sort().map(name => `${shaOf(join(root, name))}  ${name}\n`).join(''));

interface Step { op: 'save' | 'delete'; slug: string }
export interface Plan { before: string; after: string; load: string[]; on_rust: Step[]; after_back: Step[]; files: Record<string, string>; /** A page whose second version leaves its log out, as an agent saves that writes only what is new: the lines that gbrain keeps then. Only for a save on the Rust engine. The old one refuses it. */ stays?: Record<string, string[]> }
/** One thing that the company put right in a page between its two versions: `was` is a sentence of the file before, `is` of the file after. Said and put right as facts beside the page, each on one of the two engines. */
export interface Correction { page: string; was: string; is: string; told: Side; corrected: Side }
type Side = 'before' | 'on_rust'; type Old = 'pglite' | 'postgres';
/** The page that a file is: its text below the header, and what the header says. */
export type Expected = ReadonlyMap<string, string>;

const unquoted = (text: string): string => text.match(/^\[quoted [^\n]*\n(`{3,})text\n([\s\S]*)\n\1$/)?.[2] ?? text;
/** What gbrain keeps below the person's text, under headings of its own. */
const OWN = /^\s*(?:(?:## (?:Links|Facts|Takes|Timeline)\s*)|<!-- ?-? ?(?:gbrain:|timeline))/;
/** The header of a page and the text below it. What stands between two rules at the top is a header only when it has names and values: a page may begin with a rule. */
const parted = (text: string): { told: Record<string, unknown>; body: string } => {
  const found = text.match(HEADER); let told: unknown; if (found) try { told = Bun.YAML.parse(found[0].replace(/^---\r?\n|\r?\n---\r?\n$/g, '')); } catch (error) { if (/^[^\s:][^:\n]*:(?:\s|$)/m.test(found[0])) throw error; }
  return found && (told === null || (typeof told === 'object' && !Array.isArray(told))) ? { told: (told ?? {}) as Record<string, unknown>, body: text.slice(found[0].length) } : { told: {}, body: text };
};
const header = (text: string): Record<string, unknown> => parted(text).told;
/** A text without its line breaks and list marks, as one reads a sentence that goes over two lines. */
const flat = (text: string): string => text.replace(/^\s*(?:[-*]|\d+\.)\s+/gm, '').replace(/\s+/g, ' ');
/** The keys of a value in a header have no order of their own: gbrain gives them back by name. */
const inOrder = (_: string, value: unknown): unknown => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([one], [other]) => one < other ? -1 : 1)) : value;
const plain = (value: unknown): string => value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : JSON.stringify(value, inOrder) ?? 'nothing';
/** A day may come back as the first moment of that day, and a moment with a time zone as the same moment in UTC. */
const MOMENT = /^\d{4}-\d\d-\d\d[Tt ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?\s*(?:[Zz]|[+-]\d\d:?\d\d)$/;
const isSame = (asked: unknown, got: unknown): boolean => { const [a, b] = [plain(asked), plain(got)].map(one => (MOMENT.test(one) && !Number.isNaN(Date.parse(one)) ? new Date(one).toISOString() : one).replace(/T00:00:00(?:\.000)?Z$/, '')); return a === b; };
/** What gbrain takes for the heading of a timeline, as in its isBareTimelineHeading: `## Timeline`, `## History`, `## Timeline: 1958`. */
const OF_DAYS = /^##\s+(?:timeline|history)\b/i;
/** gbrain keeps the section `## Timeline` last, also without a move: what the person wrote below it stands above it then. The text like that, or as it is when nothing stands below. */
export function timelineLast(text: string): string {
  const lines = text.split('\n'); let fence = '', from = -1, to = -1;
  for (const [i, one] of lines.entries()) {
    const mark = one.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]; if (fence) { if (mark?.startsWith(fence) && !one.trim().replaceAll(fence[0]!, '')) fence = ''; continue; } if (mark) { fence = mark; continue; }
    if (from < 0) { if (OF_DAYS.test(one)) from = i; } else if (/^#{1,2}\s/.test(one)) { to = i; break; }
  }
  const part = (a: number, b?: number): string => lines.slice(a, b).join('\n').trim(); return to < 0 ? text : [part(0, from), part(to), part(from, to)].filter(Boolean).join('\n\n');
}
/** gbrain puts this line above a timeline that the person wrote, once, also without a move. A second one, or one anywhere else, is a change. */
const MARK = /(^|\n)<!-- ?-? ?timeline ?-->\s*(?=##[ \t]+(?:timeline|history)\b)/i;
/**
 * Two older ways to part a text from its timeline: the line `--- timeline ---`, and a rule right above a bare `## Timeline` or `## History`. gbrain reads both like its own mark, and writes the mark in their place,
 * also without a move. The text so, or as it is when neither stands in it. Only the first one counts, never the first line of a text, and never one inside code.
 */
export function marked(text: string): string {
  const lines = text.split('\n'); let fence = '', begun = false;
  for (const [i, one] of lines.entries()) {
    const mark = one.match(/^\s*(`{3,}|~{3,})/)?.[1]; if (fence) { if (mark?.startsWith(fence) && !one.trim().replaceAll(fence[0]!, '')) fence = ''; continue; } if (mark) { fence = mark; begun = true; continue; }
    const line = one.trim(); if (/^<!-- ?timeline ?-->$/.test(line)) return text;
    if (/^---\s+timeline\s+---$/i.test(line) || (line === '---' && begun && /^##\s+(?:timeline|history)\s*$/i.test(lines.slice(i + 1).find(next => next.trim())?.trim() ?? ''))) return [...lines.slice(0, i), '<!-- timeline -->', ...lines.slice(i + 1)].join('\n');
    if (line) begun = true;
  }
  return text;
}
/** The table of facts that gbrain writes into a page which has a timeline stands above that timeline, also without a move. Only rows are in it: a line of anything else there is a change. What the rows say is asked with recall. */
const ABOVE = /\n## Facts[ \t]*\n\s*<!-+ gbrain:facts:begin -+>[ \t]*\n(?:[ \t]*(?:\|[^\n]*)?\n)*<!-+ gbrain:facts:end -+>[ \t]*\n\s*(?=##[ \t]+(?:timeline|history)\b|<!-- ?timeline ?-->|---[ \t]+timeline[ \t]+---[ \t]*\n|---[ \t]*\n\s*##[ \t]+(?:timeline|history)[ \t]*(?:\n|$))/i;
/**
 * gbrain draws its table of facts or takes anew when it answers an agent: an empty line above it, and dashes as wide as the column names, on both engines and also without a move. So a table that a person wrote with
 * neither says the same. The text with those two things as the person writes them. A row, a cell, the names of the columns and everything outside of such a table stay as they are.
 */
const drawn = (text: string): string => text.replace(/(<!-+ gbrain:(facts|takes):begin -+>[ \t]*\n)((?:(?!<!-+ gbrain:\2:end)[^\n]*\n)*)/g, (_, mark: string, __: string, table: string) => mark + table.replace(/^[ \t]*\n(?=[ \t]*\|)/, '').replace(/^(\|[^\n]*\n)\|(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*(?=\n)/, (row: string, names: string) => `${names}${row.slice(names.length).trim().replace(/[ \t]*:?-{3,}:?[ \t]*/g, '---')}`));
/** What is wrong with a page as gbrain gives it, held against the file. */
export function compare(slug: string, file: string, shown: { content: string; tags: readonly string[] }, stays: readonly string[] = []): Finding[] {
  const whole = unquoted(shown.content), asked = drawn(parted(file).body.trim()), given = drawn(parted(whole).body.trim()), parting = marked(asked), found: Finding[] = [];
  const less = (text: string): string => { const one = MARK.test(text) ? given : given.replace(MARK, '$1'); return text.includes('gbrain:facts:') ? one : one.replace(ABOVE, '\n'); }, got = less(asked);
  const is = (text: string, has = got): boolean => has === text || (has.startsWith(text) && (OWN.test(has.slice(text.length)) || (stays.length > 0 && OF_DAYS.test(has.slice(text.length).trimStart()))));
  if (!is(asked) && !is(timelineLast(asked)) && (parting === asked || !is(parting, less(parting)))) {
    let at = 0; while (at < asked.length && asked[at] === got[at]) at++;
    found.push({ kind: 'changed', name: slug, what: `its text differs from character ${at} on: ${JSON.stringify(cut(got.slice(at, at + 80), 80))} instead of ${JSON.stringify(cut(asked.slice(at, at + 80), 80))}` });
  }
  // What gbrain keeps below the new text was looked at by its heading alone until here. Each line has to be there, in its order, and below the new text: that one can have the same lines.
  const own = [asked, timelineLast(asked), parting].find(text => is(text, less(text))), lines = (own === undefined ? given : given.startsWith(own) ? given.slice(own.length) : less(own).slice(own.length)).split('\n'); let from = 0; const gone = stays.filter(line => { const at = lines.indexOf(line, from); if (at >= 0) from = at + 1; return at < 0; });
  if (gone.length) found.push({ kind: 'missing', name: slug, what: `${gone.length} of ${stays.length} lines of its log, which the new text left out and gbrain keeps: ${JSON.stringify(cut(gone[0]!, 80))}` });
  const { tags, ...rest } = header(file), told = header(whole);
  for (const [key, value] of Object.entries(rest)) if (!isSame(value, told[key])) found.push({ kind: 'header', name: slug, what: `${key} is ${cut(plain(told[key]), 80)} instead of ${cut(plain(value), 80)}` });
  const has = new Set(shown.tags.map(unquoted)), below = new Set(Array.isArray(told.tags) ? told.tags.map(String) : []), lost = (Array.isArray(tags) ? tags.map(String) : []).filter(tag => !has.has(tag));
  if (lost.length) found.push({ kind: 'tags', name: slug, what: `get_page doesn't name the tags ${lost.join(', ')}${lost.every(tag => below.has(tag)) ? ', which are still in the header of the page\'s text' : ', and the header of the page\'s text doesn\'t have them all either'}` });
  return found;
}

/**
 * A page's tags after the way back: `rust` is what its header said there, `now` what the old brain has, and `stays` what a new brain has that got the same two texts and never moved.
 * The old engine keeps a tag that goes from a header, so such a tag is there again. That is no fault of the move only if all of this holds: no tag of the header is missing, and the
 * brain that never moved has exactly the same tags. Gives the tags that are there again so, or undefined.
 */
export function tagsAlsoWithoutAMove(rust: readonly string[], now: readonly string[], stays: readonly string[]): string[] | undefined {
  const [a, b, c] = [rust, now, stays].map(tags => new Set(tags)) as [Set<string>, Set<string>, Set<string>], again = [...b].filter(tag => !a.has(tag)).sort(); return again.length && [...a].every(tag => b.has(tag)) && b.size === c.size && [...b].every(tag => c.has(tag)) ? again : undefined;
}
/** What `gbrain engine back` says of a page whose tags aren't those of the header there. */
const TAGS_DIFFER = 'its tags differ', MARK_DIFFERS = 'its field content_flag differs';

/** The step couldn't be made. `status` says whether gbrain can't, or nobody knows. */
class Ended extends Error { constructor(readonly status: 'failed' | 'blocked' | 'unsupported', message: string, readonly findings: Finding[] = [], readonly evidence: Record<string, unknown> = {}) { super(message); } }
type Done = { findings?: Finding[]; evidence?: Record<string, unknown>; status?: Stage['status']; why?: string };
const json = (out: string): any => { for (const line of out.split('\n')) if (line.startsWith('{')) try { return JSON.parse(line); } catch { /* not this one */ } return undefined; };
const page = (text: string): any => { try { return JSON.parse(text.split(/\n(?=\[gbrain |warning: )/)[0]!); } catch { throw new Ended('blocked', `no JSON in the answer: ${cut(text, 200)}`); } };

/** One brain on its way over and back. */
export class Way {
  readonly brain: Gbrain; readonly expected = new Map<string, string>(); private readonly gone = new Set<string>(); /** What a page has to have besides what was saved last: see Plan. */ private readonly stays = new Map<string, readonly string[]>();
  /** The facts that hold now, by page. */
  private readonly valid = new Map<string, Set<string>>();
  /** What the old brain's database was like before and after, when it is on a server: a copy each, as cpSync makes of a folder. */
  readonly copies = new Map<string, Database>(); private atStart?: { expected: Map<string, string>; valid: Map<string, Set<string>> };
  constructor(brain: Gbrain, program: string, private readonly fixture: string, private readonly plan: Plan, private readonly corrections: readonly Correction[], private readonly states?: string, private database?: Database, private readonly another?: () => Database) { this.brain = brain; brain.env.GBRAIN_RUST_NEXT_BIN = program; }
  get old(): Old { return this.brain.engine as Old; }
  /** What somebody else saved while a command ran: acknowledged, by page, with the command. And what got no clear answer, so that it may be there or not. */
  private readonly others = new Map<string, string>(); private readonly maybe = new Set<string>();
  /** Every page as it was right before the move. */
  private beforeMove: ReadonlyMap<string, string> = new Map();
  get canStartAgain(): boolean { return this.atStart !== undefined; }
  private get there() { return join(this.brain.home, 'rust'); }
  /** The whole folder of the brain at this moment. Nothing has it open between two stages, except an engine that waits for the next question, which is stopped first. */
  private async keep(moment: string): Promise<void> {
    if (!this.states) return; if (existsSync(this.there)) await run([this.brain.env.GBRAIN_RUST_NEXT_BIN!, 'stop', this.there], this.brain.env, this.brain.home); cpSync(this.brain.home, join(this.states, moment), { recursive: true, filter: from => !lstatSync(from).isSocket(), preserveTimestamps: true, verbatimSymlinks: true });
    if (this.database && (moment === 'before' || moment === 'returned')) { const copy = this.another!(); this.copies.set(moment, copy); await copy.create(this.database); }
    if (moment === 'before') this.atStart = { expected: new Map(this.expected), valid: new Map([...this.valid].map(([page, facts]) => [page, new Set(facts)])) };
  }
  /** The very brain that this one was before the move, once more, in the same folder and in a database of the same name: whatever is different at its end wasn't there at its start. */
  async again(states: string): Promise<Way> {
    const { home } = this.brain, kept = join(this.states!, 'before'); killBelow(home); rmSync(home, { recursive: true, force: true }); cpSync(kept, home, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
    if (this.database) { await this.database.drop(); await this.database.create(this.copies.get('before')); }
    const way = new Way(this.brain, this.brain.env.GBRAIN_RUST_NEXT_BIN!, this.fixture, this.plan, this.corrections, states, this.database, this.another);
    for (const [slug, text] of this.atStart!.expected) way.expected.set(slug, text); for (const [page, facts] of this.atStart!.valid) way.valid.set(page, new Set(facts)); return way;
  }
  /** Which engine answers now, by the file that decides it. */
  engine(): string { return (JSON.parse(readFileSync(join(this.brain.home, '.gbrain/config.json'), 'utf8')) as { engine: string }).engine; }
  private on(engine: Old | 'rust-next'): void { const now = this.engine(); if (now !== engine) throw new Ended('failed', `config.json names the engine ${now}, and it should be ${engine}`); }
  private text(side: 'before' | 'after', slug: string): string { return readFileSync(join(this.fixture, side, `${slug}.md`), 'utf8'); }
  private async with<T>(work: (agent: Agent) => Promise<T>): Promise<T> { const agent = await this.brain.agent(); try { return await work(agent); } finally { await agent.close(); } }
  private static done({ ok, text, undecided }: Reply, what: string): void {
    if (ok) return; const code = /"code": ?"engine_capability_missing"/.test(text); throw new Ended(code ? 'unsupported' : 'blocked', `${what} ${undecided ? 'got no clear answer' : 'was refused'}: ${cut(text, 400)}`);
  }
  /** The old engine keeps the name of a deleted page, so whoever makes the page again names its last revision. On the Rust engine the name is free: it shows that revision too, and refuses it. So the revision goes along only when it was asked for. */
  private async save(agent: Agent, side: 'before' | 'after', slug: string): Promise<void> {
    const text = this.text(side, slug), read = async (more: object = {}) => { const { ok, text: now } = await agent.call('get_page', { slug, ...more }); return ok ? { expected_revision: page(now).revision as string } : {}; }, put = (more: object) => settle(agent, 'put_page', { slug, content: text, ...more });
    let reply = await put(this.expected.has(slug) ? await read() : {}); if (!reply.ok && this.gone.has(slug) && reply.text.includes('revision_required')) reply = await put(await read({ include_deleted: true }));
    Way.done(reply, `saving ${slug}`); this.expected.set(slug, text); this.gone.delete(slug); this.stays.set(slug, side === 'after' ? this.plan.stays?.[slug] ?? [] : []);
  }
  async load(): Promise<Done> { await this.with(async agent => { for (const slug of this.plan.load) await this.save(agent, 'before', slug); }); return this.look(this.old); }
  /** The facts that are said, and those that are put right, while the brain is on this engine. Then every page is asked which of its facts hold. */
  async put(side: Side): Promise<Done> {
    this.on(side === 'before' ? this.old : 'rust-next'); let told = 0, corrected = 0;
    await this.with(async agent => {
      const say = async (page: string, fact: string, replaces?: string) => { Way.done(await settle(agent, 'remember', { fact, entity: page, provenance: 'the pattern book', visibility: 'world', ...(replaces === undefined ? {} : { replaces }) }), `${replaces === undefined ? 'saying' : 'putting right'} a fact of ${page}`); };
      for (const one of this.corrections) {
        const facts = this.valid.get(one.page) ?? new Set<string>(); this.valid.set(one.page, facts);
        if (one.told === side) { await say(one.page, one.was); facts.add(one.was); told++; }
        if (one.corrected === side) { const id = (await this.facts(agent, one.page)).get(one.was); if (id === undefined) throw new Ended('failed', `${one.page} doesn't have the fact any more that was said beside it`, [{ kind: 'missing', name: one.page, what: `its fact ${JSON.stringify(one.was)}` }]); await say(one.page, one.is, id); facts.delete(one.was); facts.add(one.is); corrected++; }
      }
    });
    const seen = await this.hold(side === 'before' ? this.old : 'rust-next'); return { ...seen, evidence: { told, corrected, ...seen.evidence } };
  }
  private async facts(agent: Agent, entity: string): Promise<Map<string, string>> {
    const ask = async (args: object): Promise<string> => { const { ok, text } = await agent.call('recall', args); if (!ok) throw new Ended('blocked', `recall of ${entity}: ${cut(text, 300)}`); page(text); return text; };
    try { return new Map((await everyFact<{ id: number | string; fact: string }>(ask, entity)).map(({ id, fact }) => [unquoted(fact), String(id)])); } catch (error) { throw error instanceof Ended ? error : new Ended('blocked', cut(String((error as Error).message ?? error), 300)); }
  }
  /** Which facts hold, as an agent is told them. Which fact took whose place isn't in an answer: a check of the rows says that. */
  async hold(engine: Old | 'rust-next'): Promise<Done> {
    this.on(engine); const findings: Finding[] = []; let same = 0;
    await this.with(async agent => { for (const [name, facts] of this.valid) {
      const seen = new Set((await this.facts(agent, name)).keys());
      for (const fact of facts) if (seen.has(fact)) same++; else findings.push({ kind: 'missing', name, what: `its fact ${JSON.stringify(fact)}` });
      for (const fact of seen) if (!facts.has(fact)) findings.push({ kind: 'extra', name, what: `a fact that doesn't hold: ${JSON.stringify(cut(fact, 200))}` });
    } });
    return { findings, evidence: { pages: this.valid.size, facts: same } };
  }
  async work(steps: readonly Step[], engine: Old | 'rust-next'): Promise<Done> {
    this.on(engine); await this.with(async agent => {
      for (const { op, slug } of steps) if (op === 'save') await this.save(agent, 'after', slug); else {
        const { text } = await agent.call('get_page', { slug }); Way.done(await settle(agent, 'delete_page', { slug, expected_revision: page(text).revision }), `deleting ${slug}`); this.expected.delete(slug); this.gone.add(slug);
      }
    });
    const seen = await this.look(engine); return { ...seen, evidence: { saved: steps.filter(({ op }) => op === 'save').length, deleted: steps.filter(({ op }) => op === 'delete').length, ...seen.evidence } };
  }
  /**
   * What somebody else saved while the commands ran, by itself: in a stage with everything else, a fault that somebody knows already could stand in front of a lost save. `theSame` is the rest.
   */
  async othersSaves(engine: Old | 'rust-next'): Promise<Done> { const { findings = [] } = await this.look(engine), wrong = findings.filter(({ name }) => WHILE.test(name)); return { findings: wrong, evidence: { acknowledged: this.others.size, unclear: this.maybe.size, not_there: wrong.filter(({ kind }) => kind === 'lost_write').length } }; }
  async theSame(engine: Old | 'rust-next'): Promise<Done> { const { findings = [], ...seen } = await this.look(engine); return { ...seen, findings: findings.filter(({ name }) => !WHILE.test(name)) }; }
  /** Every page, as an agent is told it. First which there are, so that a page too many shows as well as one that is missing. */
  async look(engine: Old | 'rust-next'): Promise<Done> {
    this.on(engine); const findings: Finding[] = [], unreadable: Finding[] = []; let same = 0;
    await this.with(async agent => {
      const listed = new Set((await everyPage(async args => { const { ok, text } = await agent.call('list_pages', args); if (!ok) throw new Ended('blocked', `list_pages: ${cut(text, 300)}`); return page(text) as Listed[]; })).map(({ slug }) => slug));
      for (const slug of listed) if (!this.expected.has(slug) && !this.maybe.has(slug)) findings.push({ kind: this.gone.has(slug) ? 'back_again' : 'extra', name: slug, what: this.gone.has(slug) ? 'it was deleted, and it is listed' : 'nobody saved a page of this name' });
      for (const [slug, file] of this.expected) {
        const during = this.others.get(slug), gone = during ? 'lost_write' : 'missing', told = during ? `gbrain acknowledged it while ${during} ran, and ` : ''; if (!listed.has(slug)) findings.push({ kind: gone, name: slug, what: `${told}list_pages doesn't have it` });
        const { ok, text } = await agent.call('get_page', { slug, include_content: true });
        if (!ok) { if (/engine_capability_missing/.test(text)) unreadable.push({ kind: 'unreadable', name: slug, what: cut(text, 300) }); else if (listed.has(slug) && /"retryable": *true|owner_unavailable/.test(text)) findings.push({ kind: 'unread', name: slug, what: `list_pages has it, and gbrain could not read it then: ${cut(text, 200)}` }); else if (!during || listed.has(slug)) findings.push({ kind: gone, name: slug, what: `${told}get_page: ${cut(text, 200)}` }); continue; }
        const { content, tags } = page(text), wrong = compare(slug, file, { content: String(content ?? ''), tags: Array.isArray(tags) ? tags : [] }, this.stays.get(slug)); if (wrong.length) findings.push(...wrong); else same++;
      }
      for (const slug of this.gone) { const { ok, text } = await agent.call('get_page', { slug }); if (ok && !page(text).deleted_at) findings.push({ kind: 'back_again', name: slug, what: 'it was deleted, and get_page gives it' }); }
    });
    return { findings: [...findings, ...unreadable], ...(unreadable.length && !findings.length ? { status: 'unsupported' as const, why: `${unreadable.length} pages can be found and not read` } : {}), evidence: { pages: this.expected.size, same, expected_sha256: sha([...this.expected].sort(([a], [b]) => a < b ? -1 : 1).map(([slug, text]) => `${sha(text)}  ${slug}\n`).join('')) } };
  }
  /** Runs one of the two, stopped with kill -9 as soon as it says each of `stops`, and then to its end. After each stop the brain in use has to have every page. */
  async engineCommand(args: readonly string[], stops: readonly Kill[]): Promise<{ ran: Ran; said: any; stopped: object[]; findings: Finding[] }> {
    const stopped: object[] = [], findings: Finding[] = [];
    for (const kill of stops) {
      const ran = await this.brain.run(['engine', ...args], kill); if (!ran.killed) throw new Ended('blocked', `gbrain engine ${args[0]} ended with ${ran.code} before it could be stopped at "${kill.once}": ${cut(ran.out, -300)}`);
      const engine = this.engine(); stopped.push({ at: kill.once, after_ms: kill.after, in_use: engine }); const seen = await this.look(engine as Old); findings.push(...(seen.findings ?? []).map(one => ({ ...one, what: `after a stop at "${kill.once}": ${one.what}` })));
    }
    const ran = await this.brain.run(['engine', ...args, '--json']); return { ran, said: json(ran.out), stopped, findings };
  }
  /**
   * Somebody else, whose program was started before the command, goes on saving new pages until the command is done. Each save that gbrain acknowledged has to be there afterwards, and none that it
   * refused. The command starts once the first page is saved. Only saves that were asked for while it ran count, and without one of them this shows nothing.
   */
  private async whileOthersSave<T>(what: string, command: () => Promise<T>): Promise<{ done: T; evidence: Record<string, unknown> }> {
    const agent = await this.brain.agent(), count = { acknowledged: 0, refused: 0, unclear: 0 }, took: number[] = []; let over = false, number = 0, refusal = '', open = '';
    const one = async (counts: boolean): Promise<boolean> => {
      const slug = `notes/while-${what}-${++number}`, text = note(slug, line('others', slug, number)), from = performance.now(), { ok, text: said, undecided: unsure } = await agent.call('put_page', { slug, content: text }).catch((error): Reply => ({ ok: false, text: String(error), undecided: true })), undecided = unsure && !NOTHING.test(said);
      if (ok) { this.expected.set(slug, text); this.others.set(slug, `gbrain engine ${what}`); } else if (undecided) { this.maybe.add(slug); open ||= cut(said, 300); } else refusal ||= cut(said, 300);
      if (counts) { count[ok ? 'acknowledged' : undecided ? 'unclear' : 'refused']++; if (ok) took.push(Math.round(performance.now() - from)); }
      return ok;
    };
    try {
      if (!await one(false)) throw new Ended('blocked', `nobody could save before gbrain engine ${what}: ${refusal || open}`);
      const saving = (async () => { while (!over && !agent.gone) { await one(true); await Bun.sleep(PACE); if (count.acknowledged >= MOST) break; } })(); let done: T; try { done = await command(); } finally { over = true; await saving; }
      return { done, evidence: { others_saved: { ...count, slowest_ms: Math.max(0, ...took), ...(refusal ? { first_refusal: refusal } : {}), ...(open ? { first_unclear: open } : {}) } } };
    } finally { await agent.close(); }
  }
  /** The same two commands, with somebody who goes on saving. */
  async whileMoving(leaveOut: readonly string[]): Promise<Done & { said: any }> { const { done, evidence } = await this.whileOthersSave('move', () => this.move(leaveOut, [])); return Way.shown({ ...done, evidence: { ...done.evidence, ...evidence } }); }
  async whileReturning(): Promise<Done> { const { done, evidence } = await this.whileOthersSave('back', () => this.back([])); return Way.shown({ ...done, evidence: { ...done.evidence, ...evidence } }); }
  private static shown<T extends Done>(done: T): T { return (done.evidence as any).others_saved.acknowledged || done.findings?.length ? done : { ...done, status: 'blocked', why: 'no save was acknowledged while it ran, so this shows nothing about them' }; }
  /** Over. What gbrain counts and compares itself is in the evidence; whether it is so is for the stages after this one. */
  async move(leaveOut: readonly string[], stops: readonly Kill[]): Promise<Done & { said: any }> {
    this.beforeMove = new Map(this.expected); await this.keep('before'); const { ran, said, stopped, findings } = await this.engineCommand(['move', '--to', this.there, ...(leaveOut.length ? ['--leave-out', leaveOut.join(',')] : [])], stops), evidence = { exit: ran.code, seconds: Math.round(ran.ms / 100) / 10, ...(stops.length ? { stopped } : {}) };
    if (ran.code !== 0) {
      const { message, suggestion } = said?.error ?? {}, kinds = [...String(message ?? '').matchAll(/^ {2}- ([^\n:]+): ([^\n]*)/gm)].map(([, name, what]): Finding => ({ kind: 'cannot_hold', name: name!, what: what! }));
      if (kinds.length) throw new Ended('unsupported', `the Rust engine can't hold all of this brain. ${suggestion ?? ''}`.trim(), kinds, evidence);
      if (said?.ok === false && said.differences) throw new Ended('failed', 'gbrain engine move found differences and didn\'t move', [...said.differences.first, ...said.private_marks.first].map(({ what, name, how }: any): Finding => ({ kind: 'differs', name, what: `${what}: ${plain(how)}` })), evidence);
      throw new Ended('blocked', `gbrain engine move ended with ${ran.code}: ${cut(message ?? ran.out, 400)}`, [], evidence);
    }
    this.on('rust-next'); await this.keep('moved'); return { said, findings, evidence };
  }
  async back(stops: readonly Kill[]): Promise<Done> {
    await this.keep('before_return'); const { ran, said, stopped, findings } = await this.engineCommand(['back'], stops), evidence = { exit: ran.code, seconds: Math.round(ran.ms / 100) / 10, brought_back: said?.brought_back, ...(stops.length ? { stopped } : {}) };
    if (ran.code !== 0) throw new Ended(said?.differences ? 'failed' : 'blocked', `gbrain engine back ended with ${ran.code}: ${cut(said?.error?.message ?? ran.out, 400)}`, (said?.differences ?? []).map(({ what, name, how }: any) => ({ kind: what, name, what: how })), evidence);
    const held = (said?.brought_back?.held ?? []) as { name: string; how: string }[], named = held.filter(({ how }) => how === TAGS_DIFFER).map(({ name }) => name), marked = held.filter(({ how }) => how === MARK_DIFFERS).map(({ name }) => name); this.on(this.old); await this.keep('returned');
    // When that brain can't be made, nobody knows whether those tags and marks are a fault: they are open then, here and in the check of rows, and what else is wrong stays wrong.
    let also: Also[] = [], why: string | undefined; try { also = await this.alsoWithoutAMove(named, marked); } catch (error) { why = cut(String((error as Error).message ?? error), 300); }
    const tried = (name: string, how: string) => also.find(one => one.name === name && Boolean(one.mark) === (how === MARK_DIFFERS)), open = why === undefined ? [] : [...new Set([...named, ...marked])], others = held.filter(({ name, how }) => ![TAGS_DIFFER, MARK_DIFFERS].includes(how) || !(open.includes(name) || tried(name, how))).map(({ name, how }): Finding => ({ kind: 'held', name, what: how })), all = [...findings, ...others];
    if (this.states && named.length) writeFileSync(join(this.states, ALSO), JSON.stringify(named.map(name => ({ name, tags: open.includes(name) ? null : tried(name, TAGS_DIFFER)?.tags ?? [] }))));   // for the check of rows: also those that were tried and differ
    return { findings: all, evidence: { ...evidence, ...(also.length ? { also_without_a_move: also } : {}), ...(open.length ? { tags_not_tried: { pages: open, why } } : {}) }, ...(open.length && !all.length ? { status: 'blocked' as const, why: `the tags or the warning mark of ${open.join(', ')} differ, and the brain that shows whether they do so without a move too couldn't be asked: ${why}` } : {}) };
  }
  /** Which of these pages have the tags that they would have without a move. It is tried and not assumed: a new brain on the old engine gets both texts of each page, the one from before the move and the last one, and never moves. */
  private async alsoWithoutAMove(names: readonly string[], marked: readonly string[] = []): Promise<Also[]> {
    // The warning mark (content_flag): the old engine looks for such a text with every save, and the Rust engine doesn't.
    const markOf = async (agent: Agent, slug: string): Promise<string> => { const { ok, text } = await agent.call('get_page', { slug }); if (!ok) throw new Ended('blocked', `get_page ${slug}: ${cut(text, 200)}`); const reason = (page(text) as any).frontmatter?.content_flag?.reason; return JSON.stringify(typeof reason === 'string' ? unquoted(reason) : null); };   // gbrain quotes it with the name of the page
    const flagged = marked.map(name => ({ name, slug: name.replace(/^default\//, '') })).flatMap(one => { const is = this.expected.get(one.slug); return is === undefined ? [] : [{ ...one, is }]; }), pages = names.map(name => ({ name, slug: name.replace(/^default\//, '') })).flatMap(one => { const was = this.beforeMove.get(one.slug), is = this.expected.get(one.slug); return was !== undefined && is !== undefined && was !== is ? [{ ...one, was, is }] : []; }); if (!pages.length && !flagged.length) return [];
    const tagsOf = async (agent: Agent, slug: string) => { const { ok, text } = await agent.call('get_page', { slug }); if (!ok) throw new Ended('blocked', `get_page ${slug}: ${cut(text, 200)}`); const { tags, revision } = page(text); return { tags: ((tags ?? []) as string[]).map(unquoted), revision: revision as string }; };
    const now = await this.with(async agent => { const all = new Map<string, string[]>(); for (const { slug } of pages) all.set(slug, (await tagsOf(agent, slug)).tags); for (const { slug } of flagged) all.set(`mark of ${slug}`, [await markOf(agent, slug)]); return all; });
    const home = `${this.brain.home}-stays`, database = this.database && this.another!(); await database?.create();
    try {
      const agent = await (await Gbrain.create(this.old, this.brain.checkout, home, 'managed', database)).agent();
      try {
        const marks: Also[] = []; for (const { name, slug, is } of flagged) { const saved = `stays/${slug}`; Way.done(await settle(agent, 'put_page', { slug: saved, content: is }), `saving ${slug} in a brain that never moves`); const mark = await markOf(agent, saved); if (mark !== 'null' && mark === now.get(`mark of ${slug}`)![0]) marks.push({ name, tags: [], mark: true, what: `gbrain puts its warning mark (content_flag) on this text with every save, and \`gbrain engine back\` names the page for it. A brain with the same page that never moved has the mark too` }); }
        return await pages.reduce<Promise<Also[]>>(async (all, { name, slug, was, is }) => {
          const done = await all; Way.done(await settle(agent, 'put_page', { slug, content: was }), `saving ${slug} in a brain that never moves`); Way.done(await settle(agent, 'put_page', { slug, content: is, expected_revision: (await tagsOf(agent, slug)).revision }), `saving ${slug} again in a brain that never moves`);
          const { tags } = header(is), again = tagsAlsoWithoutAMove(Array.isArray(tags) ? tags.map(String) : [], now.get(slug)!, (await tagsOf(agent, slug)).tags); return again ? [...done, { name, tags: again, what: `${again.map(tag => JSON.stringify(tag)).join(', ')} went from its header on the Rust engine and is there again. A brain with the same saves that never moved has it too` }] : done;
        }, Promise.resolve(marks));
      } finally { await agent.close(); }
    } finally { killBelow(home); rmSync(home, GONE); }
  }
}
/**
 * What didn't go over, as gbrain itself says it. A kind that somebody named with --leave-out is one they know of; whatever else isn't there is a finding. Tables that gbrain calls
 * unneeded (logs, jobs, caches) and settings are named, and nobody has checked whether they are.
 */
export function omissions(said: any, leaveOut: readonly string[]): Done {
  const findings: Finding[] = [], { counts, left_out = [], not_needed = [], settings_not_copied = [], files: { none = [] } = {}, hidden_only_here, differences, private_marks } = said ?? {};
  if (!Array.isArray(counts) || !counts.length) throw new Ended('blocked', 'gbrain engine move says no counts');
  for (const { kind, postgres, copy } of counts) if (postgres !== copy) findings.push({ kind: 'count', name: kind, what: `${postgres} in the old brain and ${copy} in the new one` });
  for (const [name, all] of Object.entries({ differences, private_marks, hidden_only_here })) if ((all as any)?.count !== 0) findings.push({ kind: 'differs', name, what: `${(all as any)?.count ?? 'not said'}` });
  for (const { kind, rows, what } of left_out) if (!leaveOut.includes(kind)) findings.push({ kind: 'left_out', name: kind, what: `${rows} rows, and nobody asked for that: ${what}` });
  for (const { name, why } of none) findings.push({ kind: 'no_file', name, what: why });
  const only = findings.length > 0 && findings.every(({ kind }) => kind === 'no_file');
  return { findings, ...(only ? { status: 'unsupported' as const, why: 'these pages can be read there and not changed' } : {}), evidence: { counts, left_out, not_needed, settings_not_copied } };
}

/** A page with tags that are there again, as they are without a move. The file of them is beside the states of the brain. */
interface Also { name: string; tags: string[]; /** It is about the warning mark and not about tags. */ mark?: true; what: string }
const ALSO = 'also-without-a-move.json', GONE = { recursive: true, force: true, maxRetries: 3 } as const;
/** How many saves of somebody else are enough, and how long they wait between two, in milliseconds. */
const MOST = 25, PACE = 150, WHILE = /^notes\/while-(?:move|back)-\d+$/;
/** gbrain's refusal of a save in a closed brain, in words. It says no `side_effects`. Whoever says this is held to it: such a page that is there all the same is a finding. */
const NOTHING = /\b(?:Nothing was (?:saved|changed)|This was not saved)\b/i;
const USAGE = `usage: bun release-proof.ts --checkout <gbrain folder> --gbrain-engine PROGRAM
  --revision REV       the commit that the checkout should be at
  --files FILE         for a folder without Git: "# revision COMMIT", and below it the sha256 and name of its files, as sha256sum writes them
  --without PREFIX     leaves out the pages whose names begin so, for a smaller question. They are named in the result
  --leave-out KINDS    what may stay behind, as gbrain engine move --leave-out has it. It is named in the result
  --old-brain WHICH    pglite, postgres or both: both in one run and one verdict, with the same engine program, pages and facts. Without it: postgres with --postgres-env, otherwise pglite
  --postgres-env NAME  for an old brain on Postgres. The environment variable NAME has the address of a server where this tool may make databases of its own; it deletes them at the end
  --corrections        also says facts beside the pages and puts them right, some before the move and some on the Rust engine: sentences that the second version of a page puts right (fixture/corrections.json)
  --still              also the very same brain over and back once more, and nobody saves on the Rust engine. Each --check looks at that one too
  --others-save N      also N brains, one after the other, in which somebody goes on saving while the commands run: on Postgres during move and back, on PGLite during back alone, because move has that brain for itself. It is a race: a round without a loss proves little, so take a few
  --stops              also a second brain, in which move and back are stopped with kill -9 and run again
  --history 1-2        also the case there-and-back, with these seeds: facts, tags, corrections
  --known FILE         names the faults of that case that somebody knows. They stay faults
  --evidence NAME=FILE what another check found on the same revision and engine. As often as you like
  --not-shown CHECKS   kinds of row that may be in no evidence, such as access_members or facts.succession. Without it, a run that compares rows and has none of a kind is blocked
  --check NAME=COMMAND a program that looks at the very brain of this run, once it is back. NAME@postgres or NAME@pglite is for that old brain alone. It finds PROOF_STATES (as --states), PROOF_CHECKOUT, PROOF_ENGINE and
                       PROOF_REVISION in its environment, PROOF_OLD_BRAIN (pglite or postgres), PROOF_REHEARSAL (which of the ways it is), PROOF_CORRECTIONS (with --corrections), and with Postgres PROOF_POSTGRES_BEFORE and
                       PROOF_POSTGRES_RETURNED, the addresses of two copies of the database, and writes what it found (INTERFACE.md) to the new file PROOF_STAGES. As often as you like
  --break WHAT         proves that this tool sees it: omission or change. gbrain itself does it to one page behind the tool's back
  --states FOLDER      keeps the brain's folder as it was before, moved, before_return and returned, for a check that reads the stores
  --report FILE        writes the result to a new file, too`;

const STILL = 'nobody saves: ', OTHERS = 'others go on saving: ', TITLES: Record<Old, string> = { pglite: 'PGLite: ', postgres: 'Postgres: ' };
/** The first moment is while the brain takes saves, the second once it is closed. */
const STOP_MOVE: readonly Kill[] = [{ once: 'Copying the brain.', after: 0 }, { once: 'Closing the brain for saves.', after: 0 }], STOP_BACK: readonly Kill[] = [{ once: 'Bringing back what was saved on the Rust engine.', after: 0 }];

if (import.meta.main) {
  // Without this, a fault in this tool would end with 1, which says that gbrain is wrong.
  for (const event of ['uncaughtException', 'unhandledRejection'] as const) process.once(event, error => { console.error(`blocked: this tool broke, so nobody knows: ${String((error as Error)?.stack ?? error)}`); process.exit(EXIT.blocked); });
  const stop = (why: string): never => { console.error(`${why}\n${USAGE}`); process.exit(2); };
  const { values: o } = (() => { try { return parseArgs({ options: {
    checkout: { type: 'string' }, 'gbrain-engine': { type: 'string' }, revision: { type: 'string' }, files: { type: 'string' }, without: { type: 'string' }, states: { type: 'string' }, 'postgres-env': { type: 'string' }, 'old-brain': { type: 'string' }, 'others-save': { type: 'string', default: '0' }, corrections: { type: 'boolean', default: false }, still: { type: 'boolean', default: false }, 'leave-out': { type: 'string', default: '' }, stops: { type: 'boolean', default: false },
    history: { type: 'string' }, known: { type: 'string' }, evidence: { type: 'string', multiple: true, default: [] }, 'not-shown': { type: 'string', default: '' }, check: { type: 'string', multiple: true, default: [] }, break: { type: 'string' }, report: { type: 'string' },
  } }); } catch (error) { return stop((error as Error).message); } })();
  if (!o.checkout || !existsSync(join(o.checkout, 'src/cli.ts'))) stop('give a gbrain folder with --checkout'); if (!o['gbrain-engine'] || !existsSync(o['gbrain-engine'])) stop('give the program built from that folder with --gbrain-engine');
  if (o.revision && !/^[0-9a-f]{12,40}$/.test(o.revision)) stop('--revision is 12 to 40 hexadecimal digits'); if (o.break && !['omission', 'change'].includes(o.break)) stop('--break is omission or change'); for (const there of [o.report, o.states]) if (there && existsSync(there)) stop(`${there} is there already`);
  if (o.history && !/^\d+(?:-\d+)?$/.test(o.history)) stop('--history is a number or two, like 1-3'); const pairs = (what: string, all: readonly string[]) => all.map(one => { const at = one.indexOf('='); if (at < 1 || at === one.length - 1) stop(`${what} has a name, "=" and what it is`); return [one.slice(0, at), one.slice(at + 1)] as const; }), given = pairs('--evidence', o.evidence), checks = pairs('--check', o.check);
  const checkout = resolve(o.checkout!), program = resolve(o['gbrain-engine']!), leaveOut = o['leave-out'].split(',').map(one => one.trim()).filter(Boolean), whole = JSON.parse(readFileSync(join(FIXTURE, 'plan.json'), 'utf8')) as Plan;
  const isIn = (slug: string) => !o.without || !slug.startsWith(o.without), plan: Plan = { ...whole, load: whole.load.filter(isIn), on_rust: whole.on_rust.filter(({ slug }) => isIn(slug)), after_back: whole.after_back.filter(({ slug }) => isIn(slug)) }; if (o.without && !whole.load.some(slug => !isIn(slug))) stop(`no page begins with ${o.without}`); if (!plan.load.length) stop('that leaves no page'); if (!plan.on_rust.length || !plan.after_back.length) stop('that leaves nothing to do on the Rust engine, or after the way back');
  const which = o['old-brain'] ?? (o['postgres-env'] === undefined ? 'pglite' : 'postgres'), both = which === 'both', olds: Old[] = both ? ['pglite', 'postgres'] : [which as Old]; if (!['pglite', 'postgres', 'both'].includes(which)) stop('--old-brain is pglite, postgres or both');
  if ((which === 'pglite') !== (o['postgres-env'] === undefined)) stop(which === 'pglite' ? '--old-brain pglite has no use for --postgres-env' : `--old-brain ${which} needs --postgres-env`); for (const [name] of checks) if (name.includes('@') && !olds.includes(name.split('@').at(-1) as Old)) stop(`--check ${name}: this run has no such old brain`);
  if (!/^\d$/.test(o['others-save'])) stop('--others-save is a number of rounds, 1 to 9'); const rounds = Number(o['others-save']);
  const server = o['postgres-env'] === undefined ? undefined : process.env[o['postgres-env']]; if (o['postgres-env'] !== undefined && !server) stop(`${o['postgres-env']} is empty`); if (server) hide(server);
  const said = o.corrections ? (JSON.parse(readFileSync(join(FIXTURE, 'corrections.json'), 'utf8')) as { facts: Correction[] }).facts : [], corrections = said.filter(({ page }) => plan.load.includes(page)), databases: Database[] = [], another = (): Database => { const one = new Database(server!); databases.push(one); return one; };
  // What each check writes stays beside the report. So it is there when somebody stops or kills this, and whoever reads the report later can open it.
  const kept = o.report ? `${resolve(o.report)}.checks` : undefined; for (const one of [o.report, kept]) if (one && existsSync(one)) stop(`${one} is there already`);
  const root = mkdtempSync(join(tmpdir(), 'release-proof-')), states = o.states ? resolve(o.states) : checks.length || o.still ? join(root, 'states') : undefined, ways = new Map<string, Way>(), stages: Stage[] = [], began = performance.now(); let stopped = false, ended = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => { if (!stopped) { stopped = true; stopAll(); } }); // A second signal must not end, or kill, what deletes the databases.
  /** One stage. Once one has ended a way, the others on it aren't run: what they would find is about something else. */
  const stage = async <T extends Done>(name: string, work: () => Promise<T> | T): Promise<T | undefined> => {
    if (ended) { stages.push({ stage: name, status: 'not_run', why: 'a stage before this one ended the way' }); return undefined; }
    const from = performance.now(), end = (one: Omit<Stage, 'stage' | 'seconds'>) => { const seconds = Math.round((performance.now() - from) / 100) / 10; stages.push({ stage: name, ...one, seconds }); console.error(`${one.status.padEnd(11)} ${name}, ${seconds} s${one.why ? `: ${one.why}` : ''}`); for (const { kind, name, what, known } of one.findings ?? []) console.error(`              ${kind}: ${name}: ${what}${known ? ' (known)' : ''}`); };
    try { const done = await work(), { findings = [], evidence } = done, unread = findings.length > 0 && findings.every(({ kind }) => kind === 'unread'), { status = unread ? 'blocked' : findings.length ? 'failed' : 'verified', why = unread ? `nobody could read ${findings.slice(0, 6).map(({ name }) => name).join(', ')}${findings.length > 6 ? ` and ${findings.length - 6} more` : ''}, and that says nothing about ${findings.length === 1 ? 'it' : 'them'}` : undefined } = done;   // a page that gbrain lists and can't read for a moment isn't gone
      end({ status, ...(why ? { why } : {}), findings, evidence }); return done; }
    catch (error) { ended = true; if (stopped) return undefined; const { status = 'blocked', findings = [], evidence = {} } = error instanceof Ended ? error : {} as Partial<Ended>; end({ status, why: cut(String(error instanceof Ended ? error.message : (error as Error).stack ?? error), 900), findings: [...findings], evidence }); return undefined; }
  };
  const subject = { revision: '', engine_sha256: shaOf(program), old_brain: olds.join(', '), engine_version: undefined as unknown, gbrain_version: (JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8')) as { version?: string }).version, checkout_by: '', source_sha256: '', fixture_sha256: digest(FIXTURE, files(FIXTURE).map(file => relative(FIXTURE, file))), fixture_from: [plan.before, plan.after], pages_left_out: whole.load.filter(slug => !isIn(slug)), tool_sha256: digest(HERE, readdirSync(HERE, { recursive: true, encoding: 'utf8' }).filter(name => /^(?:cases\/)?[\w.-]+\.(?:ts|c|json)$/.test(name))), bun: Bun.version };

  await stage('what is tested', async () => {
    const wrong = Object.entries(plan.files).filter(([name, hash]) => !existsSync(join(FIXTURE, name)) || shaOf(join(FIXTURE, name)) !== hash).map(([name]): Finding => ({ kind: 'fixture', name, what: 'isn\'t the file that plan.json names' })); for (const { page: name, was, is } of corrections) for (const [side, text] of [['before', was], ['after', is]] as const) if (!flat(readFileSync(join(FIXTURE, side, `${name}.md`), 'utf8')).includes(text)) wrong.push({ kind: 'fixture', name, what: `${side}/ doesn't say ${JSON.stringify(text)}` });
    if (wrong.length) throw new Ended('blocked', 'the pages aren\'t the ones of plan.json', wrong);
    const git = (...args: string[]) => run(['git', '-C', checkout, ...args], { PATH: process.env.PATH!, HOME: root, GIT_CEILING_DIRECTORIES: resolve(checkout, '..') }, checkout), head = await git('rev-parse', 'HEAD');
    if (head.code === 0) {
      subject.revision = head.out.trim(); subject.checkout_by = 'git'; if (o.revision && !subject.revision.startsWith(o.revision)) throw new Ended('blocked', `the checkout is at ${subject.revision}, not at ${o.revision}`);
      const dirty = (await git('status', '--porcelain', '--untracked-files=no')).out.trim(); if (dirty) throw new Ended('blocked', `the checkout has changes that aren't committed: ${cut(dirty, 300)}`);
    } else if (o.files) {
      // The list says itself which commit it is of. A name that only the command line gives would be anybody's.
      const [first = '', ...lines] = readFileSync(o.files, 'utf8').trim().split('\n'), of = first.match(/^# revision ([0-9a-f]{12,40})$/)?.[1]; if (!of) throw new Ended('blocked', `${basename(o.files)} doesn't begin with "# revision" and a commit`);
      subject.revision = of; if (o.revision && !of.startsWith(o.revision) && !o.revision.startsWith(of)) throw new Ended('blocked', `the list of files is of ${of}, not of ${o.revision}`);
      const all = lines.map(line => [line.slice(0, 64), line.slice(66)] as const), other = all.filter(([hash, name]) => !existsSync(join(checkout, name)) || shaOf(join(checkout, name)) !== hash); subject.checkout_by = `${all.length} files named by ${basename(o.files)}`;
      const named = new Set(all.map(([, name]) => name)), more = files(join(checkout, 'src')).map(file => relative(checkout, file)).filter(name => !named.has(name)); if (!all.length || other.length || more.length) throw new Ended('blocked', `the checkout isn't ${of}`, [...other.map(([, name]): Finding => ({ kind: 'checkout', name, what: 'differs' })), ...more.map((name): Finding => ({ kind: 'checkout', name, what: 'isn\'t in the list' }))].slice(0, 20));
    } else throw new Ended('blocked', 'nobody can say which revision this is: the folder has no Git, and no --files');
    subject.source_sha256 = digest(checkout, ['package.json', ...files(join(checkout, 'src')).map(file => relative(checkout, file))]);
    const version = json((await run([program, 'version'], { PATH: process.env.PATH!, HOME: root }, root)).out); if (!version) throw new Ended('blocked', 'the engine program doesn\'t say its version'); subject.engine_version = version;
    if (version.release !== subject.gbrain_version) throw new Ended('blocked', `the engine program is of release ${version.release}, and the checkout is ${subject.gbrain_version}`); if (/^[0-9a-f]{12,40}$/.test(version.commit) && !subject.revision.startsWith(version.commit) && !version.commit.startsWith(subject.revision)) throw new Ended('blocked', `the engine program was built at ${version.commit}`);
    return { evidence: { engine_tied_by: /^[0-9a-f]{12,40}$/.test(version.commit) ? 'commit' : 'the release number alone: the program doesn\'t know its commit' } };
  });
  const hand = (all: readonly Stage[]) => { for (const one of all) { stages.push(one); console.error(`${one.status.padEnd(11)} ${one.stage}${one.why ? `: ${one.why}` : ''}`); for (const { kind, name, what } of one.findings ?? []) console.error(`              ${kind}: ${name}: ${what}`); } };
  let nth = 0; const unseenBy: string[] = [];
  const from = (name: string, file: string, more: object): Stage[] => { const text = readFileSync(file, 'utf8'); unseenBy.push(...openIn(name, text, subject as Subject)); return handedIn(name, text, subject as Subject).map(one => ({ ...one, evidence: { ...one.evidence, ...more, sha256: shaOf(file) } })); };
  const untold = ended;
  /** What can't be dropped is named, so that somebody can do it. */
  const clear = async () => { for (const one of databases.splice(0)) await one.drop().catch(error => { console.error((error as Error).message); }); };
  /** Where the states of an old brain are, and the stage names of its own. */
  const titleOf = (old: Old) => both ? TITLES[old] : '', folderOf = (old: Old, rests = false) => states && join(states, ...(both ? [old] : []), ...(rests ? ['still'] : []));
  for (const old of olds) {
    if (stopped) break; const title = titleOf(old), first = () => ways.get(title);
    for (const [name, stops] of [['', false], ...(o.still ? [[STILL, false]] : []), ...Array.from({ length: rounds }, (_, i) => [i ? `round ${i + 1}: ${OTHERS}` : OTHERS, false]), ...(o.stops ? [['stopped and run again: ', true]] : [])] as [string, boolean][]) {
      const of = `${title}${name}`, rests = name === STILL, others = name.endsWith(OTHERS); if (rests && !first()?.canStartAgain) { stages.push({ stage: `${of}the same brain once more`, status: 'not_run', why: 'the first one never got to its move' }); continue; }
      ended = untold; let way: Way | undefined; const home = join(root, old, stops ? 'b' : others ? 'c' : 'a');
      if (rests) {
        await stage(`${of}the same brain once more`, async () => { way = await first()!.again(folderOf(old, true)!); ways.set(of, way); return { evidence: { pages: way.expected.size, database: old === 'postgres' ? 'a copy of the first one, taken right before its move' : 'in the folder' } }; });   // nobody opens it before its first snapshot: that alone writes a row
        const moved = await stage(`${of}move`, () => way!.move(leaveOut, [])); await stage(`${of}nothing left behind`, () => omissions(moved!.said, leaveOut)); await stage(`${of}the same on the Rust engine`, () => way!.look('rust-next'));
        await stage(`${of}back`, () => way!.back([])); await stage(`${of}the same after the way back`, () => way!.look(way!.old)); if (corrections.length) await stage(`${of}the facts after the way back`, () => way!.hold(way!.old)); killBelow(home); if (stopped) break; continue;
      }
      await stage(`${of}the commands are there`, async () => {
        const database = old === 'postgres' ? another() : undefined; await database?.create(); const brain = await Gbrain.create(old, checkout, home, 'managed', database); for (const command of ['move', 'back']) { const { code, out } = await brain.run(['engine', command, '--help']); if (code !== 0 || !out.includes(`gbrain engine ${command}`)) throw /unknown (?:sub)?command/i.test(out) ? new Ended('unsupported', `this gbrain has no gbrain engine ${command}: ${cut(out, 200)}`) : new Ended('blocked', `gbrain engine ${command} --help ended with ${code}: ${cut(out, 300)}`); }
        way = new Way(brain, program, FIXTURE, plan, others ? [] : corrections, name ? undefined : folderOf(old), database, another); if (!name) ways.set(title, way); return {};
      });
      await stage(`${of}the old brain, before`, () => way!.load());
      if (others) {
        const moved = await stage(`${of}move`, () => old === 'postgres' ? way!.whileMoving(leaveOut) : way!.move(leaveOut, [])); await stage(`${of}nothing left behind`, () => omissions(moved!.said, leaveOut));
        if (old === 'postgres') await stage(`${of}every save during the move is there`, () => way!.othersSaves('rust-next')); await stage(`${of}the same on the Rust engine`, () => way!.theSame('rust-next'));
        await stage(`${of}back`, () => way!.whileReturning()); await stage(`${of}every save is there after the way back`, () => way!.othersSaves(old)); await stage(`${of}the same after the way back`, () => way!.theSame(old)); killBelow(home); rmSync(home, GONE); if (stopped) break; continue;
      }
      if (corrections.length) await stage(`${of}facts said and put right, before`, () => way!.put('before'));
      const moved = await stage(`${of}move`, () => way!.move(leaveOut, stops ? STOP_MOVE : []));
      await stage(`${of}nothing left behind`, () => omissions(moved!.said, leaveOut));
      if (o.break && !stops && !ended) await broken(way!, o.break, plan);
      await stage(`${of}the same on the Rust engine`, () => way!.look('rust-next'));
      await stage(`${of}work on the Rust engine`, () => way!.work(plan.on_rust, 'rust-next'));
      if (corrections.length) await stage(`${of}facts put right on the Rust engine`, () => way!.put('on_rust'));
      await stage(`${of}back`, () => way!.back(stops ? STOP_BACK : []));
      await stage(`${of}the same after the way back`, () => way!.look(way!.old)); if (corrections.length) await stage(`${of}the facts after the way back`, () => way!.hold(way!.old));
      await stage(`${of}work after the way back`, () => way!.work(plan.after_back, way!.old)); if (corrections.length) await stage(`${of}the facts after that work`, () => way!.hold(way!.old));
      killBelow(home); if (name) rmSync(home, GONE); if (stopped) break;
    }
    ended = untold;
    if (o.history && !stopped && stages.some(({ stage, status }) => stage === `${title}the commands are there` && status === 'unsupported')) stages.push({ stage: `${title}history of facts, tags and corrections`, status: 'not_run', why: 'this gbrain has no such command' });
    else if (o.history && !stopped) await stage(`${title}history of facts, tags and corrections`, async () => {
      // The address goes by the environment, so that nobody sees it on a command line. Without one release-check starts on PGLite.
      const env: Record<string, string> = { ...process.env as Record<string, string>, HOME: root }; delete env.CRASHTEST_PG; if (old === 'postgres') env.CRASHTEST_PG = server!;
      const seen = await run([process.execPath, join(HERE, 'release-check.ts'), '--checkout', checkout, '--gbrain-engine', program, '--seeds', o.history!, ...(o.known ? ['--known', resolve(o.known)] : [])], env, HERE, undefined, MANY), said = json(seen.out); if (!said) throw new Ended('blocked', `release-check ended with ${seen.code}: ${cut(seen.out, -300)}`);
      if (said.engine_sha256 !== subject.engine_sha256) throw new Ended('blocked', 'release-check tested another engine program'); if (said.from !== old) throw new Ended('blocked', `release-check started on ${said.from}`);
      const fault = ({ kind, rule, name, what, why }: any, known?: true): Finding => ({ kind, name, what: `${rule}: ${what ?? why}`, ...(known ? { known } : {}) });
      return { ...historyOf([...said.new.map((one: any) => fault(one)), ...said.known.map((one: any) => fault(one, true))], said), evidence: { runs: said.runs, acknowledged: said.acknowledged, counts: said.counts, known_not_seen: said.known_not_seen, refused: said.refused, held: said.held, not_checked: said.not_checked } };
    });
    // Its checks at once, and then its folders and databases go: two old brains with all their moments don't have to fit on the disk together.
    for (const rests of o.still ? [false, true] : [false]) for (const [asked, command] of checks) {
      const [, name = asked, only] = asked.match(/^(.+)@(pglite|postgres)$/) ?? []; if (only && only !== old) continue;
      const of = `${titleOf(old)}${rests ? STILL : ''}`, folder = folderOf(old, rests)!, rehearsal = `this-run${both ? `-${old}` : ''}${rests ? '-still' : ''}`;
      if (stopped) break; if (!subject.revision || !existsSync(join(folder, 'returned'))) { hand([{ stage: `${of}${name}`, status: 'not_run', why: 'the brain never came back' }]); continue; }
      const file = join(kept ?? root, `${++nth}-${encodeURIComponent(`${of}${name}`)}.json`); mkdirSync(dirname(file), { recursive: true }); const copies = ways.get(of)!.copies, seen = await run(['bash', '-c', command], { ...process.env as Record<string, string>, PROOF_STATES: folder, PROOF_CHECKOUT: checkout, PROOF_ENGINE: program, PROOF_REVISION: subject.revision, PROOF_STAGES: file, PROOF_REHEARSAL: rehearsal, PROOF_OLD_BRAIN: old,
        ...(corrections.length ? { PROOF_CORRECTIONS: resolve(FIXTURE, 'corrections.json') } : {}), ...(old === 'postgres' ? { PROOF_POSTGRES_BEFORE: copies.get('before')!.url, PROOF_POSTGRES_RETURNED: copies.get('returned')!.url } : {}) }, process.cwd(), undefined, MANY);
      hand(existsSync(file) ? from(`${of}${name}`, file, { rehearsal: rests ? 'the same brain, and nobody saved' : 'this one', exit: seen.code, ...(kept ? { stages_file: relative(dirname(kept), file) } : {}) }) : [{ stage: `${of}${name}`, status: 'blocked', why: `it ended with ${seen.code} and wrote no stages: ${cut(seen.out, -400)}` }]);
    }
    await clear(); killBelow(join(root, old)); rmSync(join(root, old), GONE); if (!o.states && states) rmSync(folderOf(old)!, GONE);
  }
  for (const [name, file] of given) hand(!subject.revision ? [{ stage: name, status: 'not_run', why: 'nobody knows what this run tests' }] : !existsSync(file) ? [{ stage: name, status: 'blocked', why: 'there is no such file' }] : from(name, file, { rehearsal: 'another one, of the same revision and engine program', handed_in: basename(file) }));
  const notShown = o['not-shown'].split(',').map(one => one.trim()).filter(Boolean); for (const old of olds) { const rows = unseen(both ? stages.filter(({ stage }) => !stage.startsWith(TITLES[old === 'pglite' ? 'postgres' : 'pglite'])) : stages, notShown); if (rows) hand([{ ...rows, stage: `${titleOf(old)}${rows.stage}` }]); }
  rmSync(root, { recursive: true, force: true }); if (stopped) process.exit(130);
  const verdict = verdictOf(stages), left = stages.flatMap(({ evidence }) => (evidence?.left_out as { kind: string; rows: number }[] | undefined) ?? []), result = { schema: SCHEMA, verdict, exit: EXIT[verdict], subject, left_out: [...new Map(left.map(one => [one.kind, one])).values()], ...(o.break ? { broken_on_purpose: o.break } : {}), stages, not_checked: [...notChecked(checks.map(([name]) => name), server !== undefined, rounds > 0), ...unseenBy], seconds: Math.round((performance.now() - began) / 1_000) };
  if (both) { const alone = oneSided(stages, Object.values(TITLES)); Object.assign(result, { on_one_side_only: alone }); for (const { stage, kind, name } of alone) console.error(`only here   ${stage}: ${kind}: ${name}`); }
  console.log(JSON.stringify(result)); if (o.report) { mkdirSync(resolve(o.report, '..'), { recursive: true }); writeFileSync(o.report, `${JSON.stringify(result, null, 1)}\n`, { flag: 'wx' }); }
  console.error(`${verdict}: ${stages.filter(({ status }) => status === 'verified').length} of ${stages.length} stages are right${left.length ? `, and ${result.left_out.map(({ kind, rows }) => `${kind} (${rows})`).join(', ')} stayed behind, as asked` : ''}`); process.exit(EXIT[verdict]);
}
/** What this tool has to see: a page that is gone, or that says something else. gbrain does it, to a page of the fixture and with the text of another one, and the tool isn't told. */
async function broken(way: Way, what: string, { load, on_rust, after_back }: Plan): Promise<void> {
  const later = new Set([...on_rust, ...after_back].map(({ slug }) => slug)), agent = await way.brain.agent(), [slug, other] = load.filter(one => !later.has(one)) as [string, string], { text } = await agent.call('get_page', { slug }), revision = page(text).revision as string, reply = what === 'omission' ? await agent.call('delete_page', { slug, expected_revision: revision }) : await agent.call('put_page', { slug, content: way.expected.get(other)!, expected_revision: revision });
  await agent.close(); if (!reply.ok) throw new Error(`couldn't break ${slug}: ${cut(reply.text, 300)}`); console.error(`broken on purpose: ${what} of ${slug}`);
}
