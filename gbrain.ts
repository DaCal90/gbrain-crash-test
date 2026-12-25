// gbrain from outside, on PGLite or Postgres: the same commands a person or their agent would run.
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Agent, killGroup, PATIENCE, refuses, start, type Reply } from './agent.ts';
import { DAY, VERDICT } from './journal.ts';
import type { Hit, Page, Pages, Shown } from './judge.ts';
import { cut, hide, note, withoutAddresses } from './text.ts';

/** `killed`: our kill -9 ended it. A command that ends first isn't one. */
export interface Ran { code: number | null; out: string; ms: number; killed: boolean }
/** A deleted page has a revision too, for a while: gbrain asks for it before the name is used again. */
export interface State { live: boolean; revision?: string }
/** One brain of one engine, in a folder of its own. */
export interface Brain {
  readonly engine: string; readonly home: string; readonly kind: Kind;
  /** Whether it keeps facts, takes, grades and dates beside pages. */
  readonly keepsRecords: boolean;
  /** Whether an agent may use the name of a deleted page again. */
  readonly reusesNames: boolean;
  /** Goes with every command: a shifted clock, a time zone, the address of another database. */
  readonly env: Record<string, string>;
  run(args: readonly string[], kill?: Kill): Promise<Ran>;
  agent(): Promise<Agent>;
  save(agent: Agent, slug: string, text: string, revision?: string): Promise<Reply>;
  remove(agent: Agent, slug: string, revision?: string): Promise<Reply>;
  /** Undefined when the program couldn't tell. */
  state(agent: Agent, slug: string): Promise<State | undefined>;
  /** Every page that can be read now, in one go. */
  everything(): Promise<Pages>;
  /** One page, as an agent reads it. */
  page(agent: Agent, slug: string): Promise<Page | undefined>;
  search(agent: Agent, word: string): Promise<Hit[]>;
  /** Keep a line beside a page: through an agent, or from the command line when there is none. */
  keep(kind: 'fact' | 'take' | 'date', slug: string, text: string, agent?: Agent): Promise<Reply>;
  /** Say that a take turned out right, and why. `take` is what the program answered when the take was kept. */
  grade(slug: string, take: Reply, text: string): Promise<Reply>;
  /** Everything beside a page. */
  read(agent: Agent, slug: string): Promise<Omit<Shown, 'page'>[]>;
  /** Take back a fact beside a page. */
  forget(agent: Agent, slug: string, text: string): Promise<Reply>;
  /**
   * What an agent does: read the whole page, change it, send it all back. gbrain shows what an agent wrote as a quotation; `quoted` leaves
   * its lines around the text, as gbrain allows.
   */
  edit(agent: Agent, slug: string, change: (whole: string) => string, quoted?: boolean): Promise<Reply>;
  /** What a person does at the command line in a folder that gbrain reads. */
  discard(slug: string): Promise<Reply>;
  /** Earlier versions of a page with their text, newest first. */
  versions(slug: string): Promise<{ id: number; text: string }[]>;
  revert(agent: Agent, slug: string, version: string): Promise<Reply>;
  /** The same brain opened by another checkout, or the one in another folder. */
  with(other: { checkout?: string; home?: string }): Brain;
}
/** kill -9 after so many milliseconds, counted from the start or from the moment the program prints `once`. */
export interface Kill { after: number; once?: string }
/** Managed: gbrain writes the files. Unmanaged: it only reads a folder the person owns. Older: whatever an older release makes by default. */
export type Kind = 'managed' | 'unmanaged' | 'older';
/** A program from start to end. */
export function run(command: readonly string[], env: Record<string, string>, cwd: string, kill?: Kill): Promise<Ran> {
  const began = performance.now(), child = start(command, env, cwd, 'ignore');
  let out = '', timer: Timer | undefined, fired = false;
  const arm = () => { timer ??= setTimeout(() => { fired = true; killGroup(child.pid!); }, kill!.after); };
  const patience = setTimeout(() => { out += `\nstopped by gbrain-crash-test: not done after ${PATIENCE / 60_000} minutes`; killGroup(child.pid!); }, PATIENCE);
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
  entry.isDirectory() ? files(join(folder, entry.name)) : [join(folder, entry.name)]);
/** What gbrain itself keeps below a page's text. An agent may be shown a heading without its table. */
const OWN = /\n+(?:(?:## (?:Facts|Takes|Timeline)\s*)+(?:<!--|$)|<!-- ?-? ?(?:gbrain:|timeline))/;
/** The person's own text of a whole page: without the header above it and what gbrain keeps below. */
const proper = (whole: string): string => whole.replace(/^---\n[\s\S]*?\n---\n/, '').split(OWN)[0]!.trim();
/** Words that an agent saved come back as a quotation. */
const unquoted = (text: string): string => text.match(/^\[quoted [^\n]*\n(`{3,})text\n([\s\S]*)\n\1$/)?.[2] ?? text;
function byTitle(all: readonly (Page & { title: string })[]): Pages {
  const pages = new Map<string, Page>();
  for (const { title, body, place } of all) pages.set(pages.has(title) ? `${title} (second page with this title: ${place})` : title, { body, place });
  return pages;
}
/** The JSON of an answer. Notices and warnings may stand around it. */
function parsed(text: string): any {
  for (const part of [text.split(/\n(?=\[gbrain |warning: )/)[0]!, ...text.split('\n')]) if (/^\s*[[{]/.test(part)) try { return JSON.parse(part); } catch { /* not this one */ }
  throw new Error(`no JSON in the answer: ${cut(text, 300)}`);
}
const absent = (reply: Reply) => /"(?:code|error)": ?"(?:page_)?not_found"/.test(reply.text);
const field = (text: string, name: string) => text.match(new RegExp(`"${name}": ?"([^"]+)"`))?.[1];

export class Gbrain implements Brain {
  readonly env: Record<string, string>;
  constructor(readonly engine: 'pglite' | 'postgres', readonly kind: Kind, readonly checkout: string, readonly home: string) {
    this.env = { PATH: process.env.PATH!, HOME: home, GBRAIN_HOME: home, GBRAIN_NO_UPDATE_CHECK: '1' };
  }
  readonly reusesNames = true; readonly keepsRecords = true;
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

  private async write(agent: Agent, tool: string, args: object): Promise<Reply> {
    const reply = await agent.call(tool, args);
    return { ...reply, revision: field(reply.text, 'revision') };
  }
  save(agent: Agent, slug: string, text: string, revision?: string): Promise<Reply> {
    return this.write(agent, 'put_page', { slug, content: note(slug, text), ...(revision ? { expected_revision: revision } : {}) });
  }
  remove(agent: Agent, slug: string, revision?: string): Promise<Reply> {
    return this.write(agent, 'delete_page', { slug, ...(revision ? { expected_revision: revision } : {}) });
  }
  async state(agent: Agent, slug: string): Promise<State | undefined> {
    const reply = await agent.call('get_page', { slug, include_deleted: true }); if (!reply.ok) return absent(reply) ? { live: false } : undefined;
    return { live: !field(reply.text, 'deleted_at'), revision: field(reply.text, 'revision') };
  }

  async everything(): Promise<Pages> {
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
    return byTitle(pages);
  }
  async page(agent: Agent, slug: string): Promise<Page | undefined> {
    const reply = await agent.call('get_page', { slug, include_content: true }); if (absent(reply)) return undefined;
    if (!reply.ok) throw new Error(`get_page: ${cut(reply.text, 300)}`); return { body: proper(unquoted(parsed(reply.text).content)), place: slug };
  }
  /** Without `source_id` an older brain searches only its first source. */
  async search(agent: Agent, word: string): Promise<Hit[]> {
    const reply = await agent.call('search', { query: word, source_id: '__all__' }); if (!reply.ok) throw new Error(`search: ${cut(reply.text, 300)}`);
    return (parsed(reply.text) as { slug: string; chunk_text: string }[]).map(hit => ({ place: hit.slug, text: hit.chunk_text }));
  }
  /** Exit code 10: taken, not done yet. */
  private async cli(...args: string[]): Promise<Reply> {
    const { code, out } = await this.run(args); return { ok: code === 0, text: out, undecided: code === 10 || (code !== 0 && !refuses(out)) };
  }
  async keep(kind: 'fact' | 'take' | 'date', slug: string, text: string, agent?: Agent): Promise<Reply> {
    if (kind === 'fact') return agent ? agent.call('remember', { fact: text, entity: slug, provenance: 'said in chat', visibility: 'world' })
      : this.cli('remember', text, '--entity', slug, '--provenance', 'said in chat', '--visibility', 'world');
    if (kind === 'date') return agent ? agent.call('add_timeline_entry', { slug, date: DAY, summary: text }) : this.cli('timeline-add', slug, DAY, text);
    return this.cli('takes', 'add', slug, '--claim', text, '--kind', 'bet', '--who', 'world');
  }
  grade(slug: string, take: Reply, text: string): Promise<Reply> {
    return this.cli('takes', 'resolve', slug, '--row', take.text.match(/take #(\d+)/)?.[1] ?? '', '--quality', VERDICT, '--evidence', text);
  }
  async read(agent: Agent, slug: string): Promise<Omit<Shown, 'page'>[]> {
    const ask = async (tool: string, args: object) => {
      const reply = await agent.call(tool, args); if (!reply.ok && !absent(reply)) throw new Error(`${tool}: ${cut(reply.text, 300)}`);
      return reply.ok ? parsed(reply.text) : undefined;
    };
    const facts = await ask('recall', { entity: slug, limit: 100 }), takes = await ask('takes_list', { page_slug: slug }), dates = await ask('get_timeline', { slug });
    const shown: Omit<Shown, 'page'>[] = [];
    for (const { fact } of facts?.facts ?? []) shown.push({ kind: 'fact', text: unquoted(fact) });
    for (const { claim, resolved_source, resolved_quality } of takes ?? []) {
      const text = unquoted(claim); shown.push({ kind: 'take', text });
      if (resolved_quality) shown.push({ kind: 'grade', text: unquoted(resolved_source ?? ''), as: `${resolved_quality}: ${text}` });
    }
    for (const { summary, date } of dates ?? []) shown.push({ kind: 'date', text: unquoted(summary), as: date.slice(0, 10) });
    return shown;
  }
  async forget(agent: Agent, slug: string, text: string): Promise<Reply> {
    const { facts } = parsed((await agent.call('recall', { entity: slug, limit: 100 })).text) as { facts: { id: number; fact: string }[] };
    return agent.call('forget', { fact_id: String(facts.find(one => one.fact.includes(text))?.id) });
  }
  async edit(agent: Agent, slug: string, change: (whole: string) => string, quoted = false): Promise<Reply> {
    const reply = await agent.call('get_page', { slug, include_content: true }); if (!reply.ok) return reply;
    const page = parsed(reply.text) as { content?: string; revision: string };
    if (typeof page.content !== 'string') throw new Error(`get_page gave no content: ${cut(reply.text, 300)}`);
    const inside = unquoted(page.content), changed = change(inside), content = quoted ? page.content.replace(inside, () => changed) : changed;
    return this.write(agent, 'put_page', { slug, content, expected_revision: page.revision });
  }
  discard(slug: string): Promise<Reply> { return this.cli('delete', slug, '--source', 'notes', '--force'); }
  async versions(slug: string): Promise<{ id: number; text: string }[]> {
    const { code, out } = await this.run(['history', slug, '--include-body', '--json']); if (code !== 0) throw new Error(`history (${code}): ${cut(out, -400)}`);
    return (parsed(out) as { id: number; compiled_truth: string }[]).map(({ id, compiled_truth }) => ({ id, text: proper(compiled_truth) }));
  }
  async revert(agent: Agent, slug: string, version: string): Promise<Reply> {
    return this.cli('revert', slug, version, '--expected-revision', (await this.state(agent, slug))?.revision ?? '');
  }
}

/** In the name of every folder and database of this start of the tool, so that nobody has to guess what is whose. */
export const RUN = crypto.randomUUID().slice(0, 12).replace('-', '');
/** What Postgres calls an error about a database that is there already. */
const EXISTS = '42P04';
/** A database of its own on a Postgres server. `server` is a connection string to any database there. */
export class Database {
  readonly name = `crashtest_${RUN}_${crypto.randomUUID().slice(0, 8)}_test`; readonly url: string;
  constructor(private readonly server: string) { const url = new URL(server); url.pathname = `/${this.name}`; this.url = url.href; hide(this.url); }
  /** Ours to drop: made by us, or perhaps made by a try whose answer got lost. */
  private ours = false;
  async create(): Promise<void> {
    // A server that refuses gives a code; without one, the answer got lost and the database may be there.
    await this.sql(this.server, `CREATE DATABASE "${this.name}"`, code => { if (!code) this.ours = true; return code === EXISTS && this.ours; });
    this.ours = true;
  }
  /** Tried again for half a minute: a server with all its connections taken says no for a while. */
  private async sql(where: string, text: string, done?: (code?: string) => boolean): Promise<unknown[]> {
    for (let tries = 1; ; tries++) {
      const db = new Bun.SQL(where, { max: 1 });
      try { return await db.unsafe(text); }
      catch (error) {
        const code = (error as { errno?: string }).errno; if (done?.(/^[0-9A-Z]{5}$/.test(code ?? '') ? code : undefined)) return [];
        if (tries === 15 || code === EXISTS) throw new Error(withoutAddresses(String(error)));
      }
      finally { await db.close(); }
      await Bun.sleep(2_000);
    }
  }
  async drop(): Promise<void> { if (this.ours) await this.sql(this.server, `DROP DATABASE IF EXISTS "${this.name}" WITH (FORCE)`); }
  /** The live pages in it, read without gbrain. */
  async pages(): Promise<Pages> {
    const rows = await this.sql(this.url, 'SELECT title, slug, compiled_truth FROM pages WHERE deleted_at IS NULL') as { title: string; slug: string; compiled_truth: string }[];
    return byTitle(rows.map(({ title, slug, compiled_truth }) => ({ title: title.normalize('NFC'), body: proper(compiled_truth), place: slug })));
  }
}
