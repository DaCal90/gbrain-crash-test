// gbrain from outside, on PGLite or Postgres: the same commands a person or their agent would run.
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { Agent, killGroup, PATIENCE, refuses, start, type Reply } from './agent.ts';
import { DAY, VERDICT, type Beside, type Listed } from './journal.ts';
import type { Hit, Page, Pages, Shown } from './judge.ts';
import { cut, hide, note, withoutAddresses } from './text.ts';

/** `killed`: our kill -9 ended it. A command that ends first isn't one. */
export interface Ran { code: number | null; out: string; ms: number; killed: boolean }
/**
 * What an engine can do besides saving, reading, finding and deleting pages: keep these records beside a page, show the header that was saved
 * with it, import a folder, sync one (which takes away the page of a file that is gone), clean up at night, show what an agent wrote as a quotation.
 */
export type Skill = Beside | 'header' | 'import' | 'sync' | 'cleanup' | 'quotes';
/**
 * What one answer says. `pages`: what these pages are like, by their titles, or, where it is known by its place only, `at`; undefined for one that isn't there. `all`: there
 * are no others. `beside`: lines beside pages, which are named by their places there. `of`: these are all there is of these kinds, beside this page or, where none is
 * named, beside every one. `links`: all the links of a page.
 */
export interface Answer {
  pages?: ReadonlyMap<string, Page | undefined>; at?: ReadonlyMap<string, Page | undefined>; all?: true;
  beside?: readonly Shown[]; of?: { page?: string; kinds: readonly Listed[] }; links?: { page: string; links: readonly string[] };
}
/**
 * The only door for what a program says of pages and of what is beside them. Whatever reads takes one, and hands every answer over before it asks the next question and
 * before anybody else looks at it. Whatever writes reads nothing: it is given what was read.
 */
export type Tell = (answer: Answer) => void;
/**
 * What the next request on a page needs to know of it. `content`: all of it, as the program gave it. A deleted page has a revision too, for a while: gbrain asks for it
 * before the name is used again. `unclear`: the program couldn't tell, and said this.
 */
export interface State { live: boolean; revision?: string; content?: string; type?: string; unclear?: string }
/** One brain of one engine, in a folder of its own. */
export interface Brain {
  readonly engine: string; readonly home: string; readonly kind: Kind;
  readonly can: readonly Skill[];
  /** Whether an agent may use the name of a deleted page again. */
  readonly reusesNames: boolean;
  /** Goes with every command: a shifted clock, a time zone, the address of another database. */
  readonly env: Record<string, string>;
  run(args: readonly string[], kill?: Kill): Promise<Ran>;
  /** The nightly cleanup, or the command that comes closest to it. */
  readonly cleanup: readonly string[];
  /** Read a folder of documents once. When a part of it failed, nobody knows what came in. */
  bring(folder: string): Promise<Reply>;
  /** Read the person's own folder, which was connected before, as often as they like. */
  connect(folder: string): Promise<Ran>;
  sync(folder: string, more?: readonly string[], kill?: Kill): Promise<Ran>;
  agent(): Promise<Agent>;
  save(agent: Agent, slug: string, text: string, revision?: string): Promise<Reply>;
  remove(agent: Agent, slug: string, revision?: string): Promise<Reply>;
  /** One page, as an agent reads it. */
  state(agent: Agent, slug: string, tell: Tell): Promise<State>;
  /** Every page that can be read now. */
  everything(tell: Tell): Promise<void>;
  search(agent: Agent, word: string): Promise<Hit[]>;
  /** Keep a line beside a page: through an agent, or from the command line when there is none. `instead`: the number of the fact that no longer holds, now that this one does. */
  keep(kind: 'fact' | 'take' | 'date', slug: string, text: string, agent?: Agent, instead?: number | string): Promise<Reply>;
  /** Say that a take turned out right, and why. `take` is what the program answered when the take was kept. */
  grade(slug: string, take: Reply, text: string): Promise<Reply>;
  /** Everything beside a page. */
  read(agent: Agent, slug: string, tell: Tell): Promise<void>;
  /** Take back a fact beside a page. `id`: the number that the program gave it when it was read. */
  forget(agent: Agent, slug: string, text: string, id?: number | string): Promise<Reply>;
  /**
   * What an agent does with a page it has read: change the whole of it and send it all back. gbrain shows what an agent wrote as a quotation; `quoted` leaves
   * its lines around the text, as gbrain allows.
   */
  edit(agent: Agent, slug: string, state: State, change: (whole: string) => string, quoted?: boolean): Promise<Reply>;
  /** Save a page as Markdown with a header. What was there before is replaced. */
  write(agent: Agent, slug: string, whole: string, state: State): Promise<Reply>;
  /** Change words of a page that are there once. */
  change(agent: Agent, slug: string, from: string, to: string, state: State): Promise<Reply>;
  /** Make a link from one page to another, or take it away. */
  link(agent: Agent, from: string, to: string, kind: string, there: boolean): Promise<Reply>;
  tag(agent: Agent, slug: string, tag: string): Promise<Reply>;
  /** Everything about each of these pages, one page after the other. gbrain gives the facts and takes of all pages first. */
  told(agent: Agent, slugs: readonly string[], tell: Tell): Promise<void>;
  /** What a person does at the command line in a folder that gbrain reads. */
  discard(slug: string): Promise<Reply>;
  /** Earlier versions of a page with their text, newest first. */
  versions(slug: string): Promise<{ id: number; text: string }[]>;
  revert(agent: Agent, slug: string, version: string, state: State): Promise<Reply>;
  /** The same brain opened by another checkout, or the one in another folder. */
  with(other: { checkout?: string; home?: string }): Brain;
}
/** kill -9 after so many milliseconds, counted from the start or from the moment the program prints `once`. */
export interface Kill { after: number; once?: string }
/** Managed: gbrain writes the files. Unmanaged: it only reads a folder the person owns. Older: whatever an older release makes by default. */
export type Kind = 'managed' | 'unmanaged' | 'older';
/** A program from start to end. */
export function run(command: readonly string[], env: Record<string, string>, cwd: string, kill?: Kill, most = PATIENCE): Promise<Ran> {
  const began = performance.now(), child = start(command, env, cwd, 'ignore');
  let out = '', timer: Timer | undefined, fired = false;
  const arm = () => { timer ??= setTimeout(() => { fired = true; killGroup(child.pid!); }, kill!.after); };
  const patience = setTimeout(() => { out += `\nstopped by gbrain-crash-test: not done after ${most / 60_000} minutes`; killGroup(child.pid!); }, most);
  for (const stream of [child.stdout!, child.stderr!]) stream.setEncoding('utf8').on('data', (data: string) => { out += data; if (kill?.once && out.includes(kill.once)) arm(); });
  if (kill && !kill.once) arm();
  return new Promise(resolve => {
    const done = (code: number | null, killed: boolean) => {
      clearTimeout(timer); clearTimeout(patience); resolve({ code, out, ms: performance.now() - began, killed });
    };
    child.once('close', (code, signal) => done(code, fired && signal === 'SIGKILL')).once('error', error => { out += String(error); done(127, false); });
  });
}
export const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? files(join(folder, entry.name)) : entry.name === '.DS_Store' ? [] : [join(folder, entry.name)]);
/** What gbrain itself keeps below a page's text. An agent may be shown a heading without its table. */
const OWN = /\n+(?:(?:## (?:Links|Facts|Takes|Timeline)\s*)+(?:<!--|$)|<!-- ?-? ?(?:gbrain:|timeline))/;
export const HEADER = /^---\r?\n[\s\S]*?\n---\r?\n/;
/** The person's own text of a whole page: without the header above it and what gbrain keeps below. */
export const proper = (whole: string): string => whole.replace(HEADER, '').split(OWN)[0]!.trim();
/** Words that an agent saved come back as a quotation. */
const unquoted = (text: string): string => text.match(/^\[quoted [^\n]*\n(`{3,})text\n([\s\S]*)\n\1$/)?.[2] ?? text;
export function byTitle(all: readonly (Page & { title: string })[]): Pages {
  const pages = new Map<string, Page>();
  for (const { title, ...page } of all) pages.set(pages.has(title) ? `${title} (second page with this title: ${page.place})` : title, page);
  return pages;
}
const NOTICES = /\n(?=\[gbrain |warning: )/;
/** The JSON of an answer. Notices and warnings may stand around it. */
function parsed(text: string): any {
  for (const part of [text.split(NOTICES)[0]!, ...text.split('\n')]) if (/^\s*[[{]/.test(part)) try { return JSON.parse(part); } catch { /* not this one */ }
  throw new Error(`no JSON in the answer: ${cut(text, 300)}`);
}
/**
 * Whether a program says that the page it was asked for isn't there: the request failed, and `gone` is the code of the error itself. The same word in a cause inside it, or beside it, may be about something
 * else, and a request that is still pending has no answer yet. Whatever isn't this is no answer.
 */
export function isGone(failed: boolean, text: string, gone: string): boolean {
  try { const { code, error, status } = JSON.parse(text.split(NOTICES)[0]!); return failed && status !== 'pending' && status !== 'write_pending' && (code ?? error) === gone && (error ?? code) === gone; } catch { return false; }
}
/** What is wrong with a part of an answer, if anything is. */
type Wrong = (part: any) => string | undefined;
export const TEXT: Wrong = part => typeof part === 'string' ? undefined : 'is no text', NAME: Wrong = part => TEXT(part) ?? (part ? undefined : 'is empty'), NUMBER: Wrong = part => typeof part === 'number' ? undefined : 'is no number';
/** Null says that there is none. Left out, it says nothing. */
const orNull = (wrong: Wrong): Wrong => part => part === null ? undefined : wrong(part);
export const has = (fields: Record<string, Wrong>): Wrong => part => {
  if (!part || typeof part !== 'object') return 'is no object';
  for (const [field, wrong] of Object.entries(fields)) { const why = wrong(part[field]); if (why) return `has a "${field}" that ${why}`; } return undefined;
};
/** `once`: what no two rows may share. */
export const rows = (fields: Record<string, Wrong>, once?: string): Wrong => part => {
  if (!Array.isArray(part)) return 'is no list'; const seen = new Set<unknown>();
  for (const row of part) { const why = has(fields)(row); if (why) return `has a row that ${why}`; if (once && seen.size === seen.add(row[once]).size) return `shows ${row[once]} twice`; } return undefined;
};
/** What a program answered, once all that is needed of it is there and of the right kind. Anything else is no answer: the run ends here, and the judge hears nothing of it. */
export function checked<T>(answer: unknown, wrong: Wrong, what: string): T { const why = wrong(answer); if (why) throw new Error(`${what} ${why}: ${cut(JSON.stringify(answer) ?? '', 300)}`); return answer as T; }
/** A page. Which one it is follows from the question. */
interface Got { content: string; title: string; type: string; revision: string | null; deleted_at: string | null }
export const GOT = has({ content: TEXT, title: TEXT, type: TEXT, revision: orNull(NAME), deleted_at: orNull(NAME) });
export const LINKS = rows({ link_type: NAME, to_slug: NAME });
const field = (text: string, name: string) => text.match(new RegExp(`"${name}": ?"([^"]+)"`))?.[1];

export class Gbrain implements Brain {
  readonly env: Record<string, string>;
  /** What a page and the number of a fact look like in its answers. */
  protected readonly looks: { readonly page: Wrong; readonly number: Wrong } = { page: GOT, number: NUMBER };
  constructor(readonly engine: 'pglite' | 'postgres' | 'rust-next', readonly kind: Kind, readonly checkout: string, readonly home: string) {
    this.env = { PATH: process.env.PATH!, HOME: home, GBRAIN_HOME: home, GBRAIN_NO_UPDATE_CHECK: '1', ...(process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH ? { BUN_RUNTIME_TRANSPILER_CACHE_PATH: process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH } : {}) };
  }
  readonly reusesNames = true; readonly can: readonly Skill[] = ['fact', 'take', 'grade', 'date', 'link', 'tag', 'header', 'import', 'sync', 'cleanup', 'quotes']; readonly cleanup = ['dream'];
  private readonly program = [process.execPath, '--no-env-file', 'src/cli.ts'];

  /** A new, empty brain. */
  static async create(engine: 'pglite' | 'postgres', checkout: string, home: string, kind: Kind, database?: Database): Promise<Gbrain> {
    mkdirSync(home, { recursive: true });
    const brain = new Gbrain(engine, kind, checkout, home);
    const ran = await brain.run(['init', ...(database ? ['--url', database.url] : ['--pglite']),
      ...(kind === 'unmanaged' ? ['--db-only'] : []), '--no-embedding', '--non-interactive']);
    if (ran.code !== 0) throw new Error(`init failed (${ran.code}): ${cut(ran.out, -400)}`);
    return brain;
  }
  run(args: readonly string[], kill?: Kill): Promise<Ran> { return run([...this.program, ...args], this.env, this.checkout, kill); }
  agent(): Promise<Agent> { return Agent.start([...this.program, 'serve'], this.env, this.checkout); }
  with({ checkout = this.checkout, home = this.home }): Gbrain { return new Gbrain(this.engine, this.kind, checkout, home); }

  async bring(folder: string): Promise<Reply> { const { code, out } = await this.run(['import', folder, '--no-embed']), ok = code === 0 && out.includes(' 0 errors'); return { ok, text: out, undecided: !ok && !refuses(out) }; }
  connect(folder: string): Promise<Ran> { return this.run(['sources', 'add', 'notes', '--path', folder]); }
  sync(_: string, more: readonly string[] = [], kill?: Kill): Promise<Ran> { return this.run(['sync', '--source', 'notes', '--no-embed', '--no-pull', ...more], kill); }

  protected async ask(agent: Agent, tool: string, args: object): Promise<Reply> {
    const reply = await agent.call(tool, args);
    return { ...reply, revision: field(reply.text, 'revision') };
  }
  save(agent: Agent, slug: string, text: string, revision?: string): Promise<Reply> {
    return this.ask(agent, 'put_page', { slug, content: note(slug, text), ...(revision ? { expected_revision: revision } : {}) });
  }
  remove(agent: Agent, slug: string, revision?: string): Promise<Reply> {
    return this.ask(agent, 'delete_page', { slug, ...(revision ? { expected_revision: revision } : {}) });
  }
  protected async get(agent: Agent, slug: string, tell: Tell, more: object = {}): Promise<State> {
    // An older gbrain says it in `error` only.
    const { ok, text } = await agent.call('get_page', { slug, include_content: true, ...more }); if (!ok && !isGone(true, text, 'page_not_found')) return { live: false, unclear: text };
    const { deleted_at, revision, content = '', title = '', type = '' } = ok ? checked<Got>(parsed(text), this.looks.page, 'get_page') : {} as Partial<Got>, live = ok && !deleted_at;
    const whole = unquoted(content), [header] = whole.match(HEADER) ?? [''], body = proper(whole); tell({ at: new Map([[slug, live ? { body, place: slug, told: { whole: `${header}${body}`, title: unquoted(title), type } } : undefined]]) });
    return { live, revision: revision ?? undefined, ...(live ? { content } : {}) };
  }
  /** What an agent is told of a page that isn't there has no revision. That takes a second question. */
  async state(agent: Agent, slug: string, tell: Tell): Promise<State> { const state = await this.get(agent, slug, tell); return state.live || state.unclear !== undefined ? state : this.get(agent, slug, tell, { include_deleted: true }); }

  async everything(tell: Tell): Promise<void> {
    const folder = join(this.home, 'export'); rmSync(folder, { recursive: true, force: true });
    const ran = await this.run(['export', '--dir', folder]);
    if (ran.code !== 0) throw new Error(`export failed (${ran.code}): ${cut(ran.out, -400)}`);
    const pages: (Page & { title: string })[] = [];
    // A page goes by its title, the name this tool gave it: gbrain makes its own file names (caf\u00e9 becomes cafe). In `extracts` are its reports.
    for (const file of files(folder)) if (file.endsWith('.md') && !relative(folder, file).startsWith('extracts/')) {
      const text = readFileSync(file, 'utf8'), end = text.indexOf('\n---\n', 4), place = relative(folder, file).slice(0, -3);
      const title = String((Bun.YAML.parse(text.slice(4, end)) as { title?: unknown }).title ?? place).normalize('NFC');
      pages.push({ title, body: proper(text), place });
    }
    tell({ pages: byTitle(pages), all: true });
  }
  /** Without `source_id` an older brain searches only its first source. */
  async search(agent: Agent, word: string): Promise<Hit[]> {
    const reply = await agent.call('search', { query: word, source_id: '__all__' }); if (!reply.ok) throw new Error(`search: ${cut(reply.text, 300)}`);
    return checked<{ slug: string; chunk_text: string }[]>(parsed(reply.text), rows({ slug: NAME, chunk_text: TEXT }), 'search').map(hit => ({ place: hit.slug, text: hit.chunk_text }));
  }
  /** Exit code 10: taken, not done yet. */
  private async cli(...args: string[]): Promise<Reply> {
    const { code, out } = await this.run(args); return { ok: code === 0, text: out, undecided: code === 10 || (code !== 0 && !refuses(out)) };
  }
  async keep(kind: 'fact' | 'take' | 'date', slug: string, text: string, agent?: Agent, instead?: number | string): Promise<Reply> {
    if (kind === 'fact') return agent ? this.ask(agent, 'remember', { fact: text, entity: slug, provenance: 'said in chat', visibility: 'world', ...(instead === undefined ? {} : { replaces: String(instead) }) })
      : this.cli('remember', text, '--entity', slug, '--provenance', 'said in chat', '--visibility', 'world', ...(instead === undefined ? [] : ['--replaces', String(instead)]));
    if (kind === 'date') return agent ? this.ask(agent, 'add_timeline_entry', { slug, date: DAY, summary: text }) : this.cli('timeline-add', slug, DAY, text);
    return this.cli('takes', 'add', slug, '--claim', text, '--kind', 'bet', '--who', 'world');
  }
  grade(slug: string, take: Reply, text: string): Promise<Reply> {
    return this.cli('takes', 'resolve', slug, '--row', take.text.match(/take #(\d+)/)?.[1] ?? '', '--quality', VERDICT, '--evidence', text);
  }
  protected async show<T>(agent: Agent, tool: string, args: object, wrong: Wrong): Promise<T> { const { ok, text } = await agent.call(tool, args); if (!ok) throw new Error(`${tool}: ${cut(text, 300)}`); return checked<T>(parsed(text), wrong, tool); }
  /** Beside one page, or beside all of them: to ask page by page takes ten times as long. What it shows when it is asked for one page is beside that one. */
  protected async facts(agent: Agent, tell: Tell, page?: string): Promise<void> {
    const { facts } = await this.show<{ facts: { id: number | string; fact: string; entity_slug: string | null }[] }>(agent, 'recall', { ...(page ? { entity: page } : {}), limit: 100 }, has({ facts: rows({ id: this.looks.number, fact: TEXT, entity_slug: orNull(NAME) }) }));
    tell({ beside: facts.map(({ id, fact, entity_slug }) => ({ kind: 'fact', page: page ?? entity_slug ?? 'no page', text: unquoted(fact), id })), of: { page, kinds: ['fact'] } });
  }
  private async takes(agent: Agent, tell: Tell, page?: string): Promise<void> {
    const takes = await this.show<{ page_slug: string; claim: string; resolved_source: string | null; resolved_quality: string | null }[]>(agent, 'takes_list', page ? { page_slug: page } : {}, rows({ page_slug: NAME, claim: TEXT, resolved_source: orNull(TEXT), resolved_quality: orNull(NAME) }));
    const beside = takes.flatMap(({ page_slug, claim, resolved_source, resolved_quality }): Shown[] => {
      const by = { page: page ?? page_slug }, text = unquoted(claim); return [{ kind: 'take', ...by, text }, ...(resolved_quality ? [{ kind: 'grade' as const, ...by, text: unquoted(resolved_source ?? ''), as: `${resolved_quality}: ${text}` }] : [])];
    });
    tell({ beside, of: { page, kinds: ['take', 'grade'] } });
  }
  private async dates(agent: Agent, tell: Tell, page: string): Promise<void> {
    const dates = await this.show<{ summary: string; date: string }[]>(agent, 'get_timeline', { slug: page }, rows({ summary: TEXT, date: NAME }));
    tell({ beside: dates.map(({ summary, date }) => ({ kind: 'date', page, text: unquoted(summary), as: date.slice(0, 10) })), of: { page, kinds: ['date'] } });
  }
  /** Whether the tags of a page are read too. Only the case that keeps them one by one wants that. */
  labels = false;
  protected async tags(agent: Agent, tell: Tell, page: string): Promise<void> {
    const { tags } = await this.show<{ tags: string[] }>(agent, 'get_page', { slug: page }, has({ tags: all => Array.isArray(all) && all.every(one => typeof one === 'string') ? undefined : 'is no list of words' }));
    tell({ beside: tags.map(tag => ({ kind: 'tag', page, text: unquoted(tag) })), of: { page, kinds: ['tag'] } });
  }
  async read(agent: Agent, slug: string, tell: Tell): Promise<void> { await this.facts(agent, tell, slug); await this.takes(agent, tell, slug); await this.dates(agent, tell, slug); if (this.labels) await this.tags(agent, tell, slug); }
  forget(agent: Agent, _: string, __: string, id?: number | string): Promise<Reply> { return this.ask(agent, 'forget', { fact_id: String(id) }); }
  async edit(agent: Agent, slug: string, { content: before, revision }: State, change: (whole: string) => string, quoted = false): Promise<Reply> {
    if (before === undefined) return { ok: false, text: `${slug} isn't there` };
    const inside = unquoted(before), changed = change(inside), content = quoted ? before.replace(inside, () => changed) : changed; return this.ask(agent, 'put_page', { slug, content, expected_revision: revision });
  }
  write(agent: Agent, slug: string, whole: string, { revision }: State): Promise<Reply> { return this.ask(agent, 'put_page', { slug, content: whole, ...(revision ? { expected_revision: revision } : {}) }); }
  change(agent: Agent, slug: string, from: string, to: string, { revision = '' }: State): Promise<Reply> { return this.ask(agent, 'edit_page', { slug, expected_revision: revision, edits: [{ old_text: from, new_text: to }] }); }
  link(agent: Agent, from: string, to: string, kind: string, there: boolean): Promise<Reply> { return agent.call(there ? 'add_link' : 'remove_link', { from, to, link_type: kind }); }
  tag(agent: Agent, slug: string, tag: string): Promise<Reply> { return agent.call('add_tag', { slug, tag }); }
  /** Without those that gbrain found in the text by itself: these are `mentions`. */
  private async links(agent: Agent, tell: Tell, page: string): Promise<void> {
    const all = await this.show<{ link_type: string; to_slug: string }[]>(agent, 'get_links', { slug: page }, LINKS); tell({ links: { page, links: all.filter(link => link.link_type !== 'mentions').map(link => `${link.link_type} ${link.to_slug}`) } });
  }
  async told(agent: Agent, slugs: readonly string[], tell: Tell): Promise<void> {
    await this.facts(agent, tell); await this.takes(agent, tell);
    for (const slug of slugs) {
      await this.links(agent, tell, slug); await this.dates(agent, tell, slug);
      const { unclear } = await this.get(agent, slug, tell); if (unclear !== undefined) throw new Error(`get_page: ${cut(unclear, 300)}`);
    }
  }
  discard(slug: string): Promise<Reply> { return this.cli('delete', slug, '--source', 'notes', '--force'); }
  async versions(slug: string): Promise<{ id: number; text: string }[]> {
    const { code, out } = await this.run(['history', slug, '--include-body', '--json']); if (code !== 0) throw new Error(`history (${code}): ${cut(out, -400)}`);
    return checked<{ id: number; compiled_truth: string }[]>(parsed(out), rows({ id: NUMBER, compiled_truth: TEXT }), 'history').map(({ id, compiled_truth }) => ({ id, text: proper(compiled_truth) }));
  }
  revert(_: Agent, slug: string, version: string, { revision = '' }: State): Promise<Reply> { return this.cli('revert', slug, version, '--expected-revision', revision); }
}

/** In the name of every folder and database of this start of the tool, so that nobody has to guess what is whose. */
export const RUN = crypto.randomUUID().slice(0, 12).replace('-', '');
/** The folder of this start of the tool, with the brains, the journals and what else it needs on disk. */
export const ROOT = join(tmpdir(), `crash-test-${RUN}`);
/** Bun takes the database from PGDATABASE, when that is set, and not from the address. So it is named. */
export const open = (where: string): Bun.SQL => new Bun.SQL(where, { max: 1, database: decodeURIComponent(new URL(where).pathname.slice(1)) });
/** What Postgres calls an error about a database that is there already, and those that leave open whether the statement was done: its completion is unknown, or the connection failed. */
const EXISTS = '42P04', UNCLEAR = /^(?:40003|08)/;
/** A database of its own on a Postgres server. `server` is a connection string to any database there. */
export class Database {
  readonly name = `crashtest_${process.env.MOVE_CHECK_NUMBER ?? 'alone'}_${RUN}_${crypto.randomUUID().slice(0, 8)}_test`; readonly url: string;
  /** `pause`: how long to wait before the server is asked again, in milliseconds. */
  constructor(private readonly server: string, private readonly pause = 2_000) { const url = new URL(server); url.pathname = `/${this.name}`; this.url = url.href; hide(this.url); }
  /** Ours to drop: the server said that it made it for us. */
  private ours = false;
  /** What a person has to do about it, when nobody knows whether it is there. */
  private left = '';
  /** `from`: a copy of that database as it is now, row for row. Nobody may be connected to it meanwhile; the server is asked again until they are gone. */
  async create(from?: Database): Promise<void> {
    // A server that refuses gives a code that says so. Otherwise the database may be there, and nothing would prove that it is ours.
    const again = (code = '08') => { const unclear = UNCLEAR.test(code); if (unclear) this.left = `nobody knows whether the server made the database ${this.name}. If it is there, make sure that it comes from this run, and then delete it by hand.`; return !unclear && code !== EXISTS; };
    try { await this.sql(this.server, `CREATE DATABASE "${this.name}"${from ? ` TEMPLATE "${from.name}"` : ''}`, again); this.ours = true; }
    catch (error) { throw this.left ? new Error(`${this.left} ${(error as Error).message}`) : error; }
  }
  /** Tried again for half a minute, where `again` allows it: a server with all its connections taken says no for a while. */
  private async sql(where: string, text: string, again: (code?: string) => boolean = () => true): Promise<unknown[]> {
    for (let tries = 1; ; tries++) {
      const db = open(where);
      try { return await db.unsafe(text); }
      catch (error) {
        // Asked also after the last attempt: that one may have lost its answer too.
        const { errno = '' } = error as { errno?: string }, more = again(/^[0-9A-Z]{5}$/.test(errno) ? errno : undefined); if (!more || tries === 15) throw new Error(withoutAddresses(String(error)));
      }
      finally { await db.close().catch(() => {}); }   // what the server answered stands
      await Bun.sleep(this.pause);
    }
  }
  /** It names the database when it can't clear it away: whoever clears up tells the person, also after Ctrl-C. */
  async drop(): Promise<void> {
    if (this.left) throw new Error(this.left); if (!this.ours) return;
    try { await this.sql(this.server, `DROP DATABASE IF EXISTS "${this.name}" WITH (FORCE)`); } catch (error) { throw new Error(`the server didn't drop the database ${this.name}. Delete it by hand. ${(error as Error).message}`); }
  }
  /** The live pages in it, read without gbrain. */
  async pages(tell: Tell): Promise<void> {
    const all = checked<{ title: string; slug: string; compiled_truth: string }[]>(await this.sql(this.url, 'SELECT title, slug, compiled_truth FROM pages WHERE deleted_at IS NULL'), rows({ title: TEXT, slug: NAME, compiled_truth: TEXT }), 'the table of pages');
    tell({ pages: byTitle(all.map(({ title, slug, compiled_truth }) => ({ title: title.normalize('NFC'), body: proper(compiled_truth), place: slug }))), all: true });
  }
}
