// gbrain-next, the standalone Rust engine, from outside. It saves, reads, lists and deletes pages, keeps facts beside them and imports a
// folder; it has no sync, history, takes, dates, backup or nightly cleanup yet, so the cases that need them say "not supported".
import { mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Agent, refuses, type Reply } from './agent.ts';
import { byTitle, checked, files, has, HEADER, isGone, LINKS, NAME, proper, rows, run, TEXT, type Brain, type Kill, type Ran, type Skill, type State, type Tell } from './gbrain.ts';
import type { Hit, Page, Shown } from './judge.ts';
import type { Kept } from './journal.ts';
import { cut, withoutAccents } from './text.ts';

const not = (what: string) => (): never => { throw new Error(`not supported by gbrain-next: ${what}`); };
/** What it says about a page that is there. */
interface Doc { body: string; meta: { title: string; page_type: string }; links: { link_type: string; to_slug: string }[] }
const docIn = (text: string): Doc => checked<Doc>(JSON.parse(text), has({ body: TEXT, meta: has({ title: TEXT, page_type: TEXT }), links: LINKS }), 'get_page');
/** The tables of facts that it keeps in the page: one, unless something went wrong. No command lists them. A row that was taken back stays: struck through, or without its words. */
const factsIn = ({ body }: Doc, page: string): Shown[] => [...body.matchAll(/<!--- gbrain:facts:begin -->\n([\s\S]*?)<!--- gbrain:facts:end -->/g)]
  .flatMap(([, table]) => [...table!.matchAll(/^\| \d+ \| (.*?) \| /gm)]).filter(([, words]) => !/^~~.*~~$/.test(words!)).map(([, words]) => ({ kind: 'fact', page, text: words!.replaceAll('\\|', '|') }));
export class RustBrain implements Brain {
  readonly engine = 'rust'; readonly kind = 'managed'; readonly can: readonly Skill[] = ['fact', 'link', 'header', 'import', 'cleanup']; readonly reusesNames = false;
  /** It has no nightly cleanup. This makes its index and its store anew, which is as near as it gets. */
  readonly cleanup = ['index', 'compact', '--full', '--storage']; readonly env: Record<string, string>;
  /**
   * What was given to `import` since it was last saved, and whether its text may have come in: `import` writes an accent and its letter as one character; `put` keeps them as they
   * were typed. A refusal changes no text, and after a lost answer either text may be there.
   */
  private readonly imported = new Map<string, boolean>();
  /** Where a page was put. An import may change the accents of its name (caf\u00e9 becomes cafe), also of some documents while it refuses another one. Nothing else may. */
  private placed(slug: string): string { return this.imported.has(slug) ? slug : [...this.imported.keys()].find(name => withoutAccents(name) === withoutAccents(slug)) ?? slug; }
  /** `source`: where its pages are. It keeps a brain's sources apart, and puts what it is given in `notes`. */
  private constructor(private readonly program: string, readonly home: string, private readonly source = 'notes') { this.env = { PATH: process.env.PATH!, HOME: home }; }
  private get folder() { return join(this.home, 'b'); }
  static async create(program: string, home: string): Promise<RustBrain> {
    mkdirSync(home, { recursive: true }); const brain = new RustBrain(program, home); await brain.open(); return brain;
  }
  /** A brain that isn't there yet, for `migrate` to make. Its pages will be in a source of their own. */
  static at(program: string, home: string): RustBrain { mkdirSync(home, { recursive: true }); return new RustBrain(program, home, 'migrated'); }
  /** After a kill the store has to be opened for writing once before anybody can read it: `init` does that, and changes nothing. */
  private async open(): Promise<void> { const ran = await this.run(['init']); if (ran.code !== 0) throw new Error(`init failed (${ran.code}): ${cut(ran.out, -400)}`); }
  run(args: readonly string[], kill?: Kill): Promise<Ran> { return run([this.program, ...args, '--brain', this.folder], this.env, this.home, kill); }
  async bring(folder: string): Promise<Reply> { const ran = await this.sync(folder), ok = ran.code === 0; return { ok, text: ran.out, undecided: !ok && !refuses(ran.out) }; }
  async connect(): Promise<Ran> { return { code: 0, out: '', ms: 0, killed: false }; }
  /** `import` is all it has. It counts the files it couldn't read, and ends with 0. */
  async sync(folder: string, _: readonly string[] = [], kill?: Kill): Promise<Ran> {
    let names: string[] = []; try { names = files(folder).map(file => relative(folder, file).replace(/\.md$/, '')); } catch { /* it can't be read, and then nothing comes in */ }
    const ran = await this.run(['import', folder, '--json'], kill), came = ran.killed || ran.code === 0 || !refuses(ran.out); for (const name of names) this.imported.set(name, came || this.imported.get(name) === true);
    return ran.code === 0 && !ran.out.includes('"failed_docs":0') ? { ...ran, code: 1 } : ran;
  }
  async agent(): Promise<Agent> { return Agent.start([this.program, 'serve', '--brain', this.folder], this.env, this.home); }
  async save(agent: Agent, slug: string, text: string): Promise<Reply> { const reply = await agent.call('put_page', { slug, title: slug, body: text }); if (reply.ok) this.imported.delete(slug); return reply; }
  async remove(agent: Agent, slug: string): Promise<Reply> { return agent.call('delete_page', { slug }); }
  /** A page, its facts and its links are one answer. Links that it found in the text by itself are `wiki_link`. */
  private tellDoc(tell: Tell, place: string, doc: Doc, more: Partial<Page> = {}): void {
    const { title, page_type: type } = doc.meta, [header] = doc.body.match(HEADER) ?? [''], body = proper(doc.body), links = doc.links.filter(link => link.link_type !== 'wiki_link').map(link => `${link.link_type} ${link.to_slug}`);
    tell({ at: new Map([[this.placed(place), { body, place, title: title.normalize('NFC'), composed: this.imported.get(title) === true, told: { whole: `${header}${body}`, title, type }, ...more }]]), beside: factsIn(doc, place), of: { page: place, kinds: ['fact'] }, links: { page: place, links } });
  }
  /** `waits`: when an agent doesn't get it, the next question says what that means. */
  async state(agent: Agent, slug: string, tell: Tell, waits = false): Promise<State> {
    const { ok, text } = await agent.call('get_page', { slug, source: this.source }); if (ok) { const doc = docIn(text); this.tellDoc(tell, slug, doc); return { live: true, content: doc.body }; }
    if (!isGone(true, text, 'not_found')) return { live: false, unclear: text }; if (!waits) tell({ at: new Map([[this.placed(slug), undefined]]) }); return { live: false };
  }
  /** The same where an answer has to come. */
  private async must(...asked: Parameters<RustBrain['state']>): Promise<boolean> { const { live, unclear } = await this.state(...asked); if (unclear !== undefined) throw new Error(`get_page ${asked[1]}: ${cut(unclear, 300)}`); return live; }
  private async list(tell: Tell): Promise<string[]> {
    const { code, out } = await this.run(['list', '--limit', '1000000', '--json']); if (code !== 0) throw new Error(`list failed (${code}): ${cut(out, -400)}`);
    const slugs = checked<{ slug: string }[]>(JSON.parse(out), rows({ slug: NAME }, 'slug'), 'list').map(({ slug }) => slug); tell({ at: byTitle(slugs.map(slug => ({ title: this.placed(slug), body: '', place: slug, unread: true }))), all: true }); return slugs;
  }
  async everything(tell: Tell): Promise<void> {
    await this.open(); let agent: Agent | undefined;
    for (const slug of await this.list(tell)) {
      if (await this.must(agent ??= await this.agent(), slug, tell, true)) continue;
      // Hidden or gone? The next question says which: the owner at the command line sees every page.
      await agent.close(); agent = undefined; const one = await this.run(['get', slug, '--source', this.source, '--json']);
      const gone = isGone(one.code === 1, one.out, 'not_found'); if (gone) tell({ at: new Map([[this.placed(slug), undefined]]) }); if (gone && !(await this.list(tell)).includes(slug)) continue;
      if (one.code !== 0) throw new Error(`list shows ${slug}, an agent hears that it isn't there, and get fails (${one.code}): ${cut(one.out, -300)}`);
      this.tellDoc(tell, slug, docIn(one.out), { hidden: true });
    }
    await agent?.close();
  }
  async search(agent: Agent, word: string): Promise<Hit[]> {
    const reply = await agent.call('search', { query: word }); if (!reply.ok) throw new Error(`search: ${cut(reply.text, 300)}`);
    const { response } = checked<{ response: { hits: { slug: string; snippet: string }[] } }>(JSON.parse(reply.text), has({ response: has({ hits: rows({ slug: NAME, snippet: TEXT }) }) }), 'search');
    return response.hits.map(hit => ({ place: hit.slug, text: hit.snippet }));
  }
  async keep(kind: Kept, slug: string, fact: string, agent?: Agent): Promise<Reply> {
    if (kind !== 'fact' || !agent) return not(`a ${kind} from here`)();
    return agent.call('remember', { entity_slug: slug, source: 'notes', fact, provenance: 'said in chat' });
  }
  async read(agent: Agent, slug: string, tell: Tell): Promise<void> { await this.must(agent, slug, tell); }
  async forget(agent: Agent, slug: string, text: string): Promise<Reply> {
    const reply = await agent.call('forget', { entity_slug: slug, source: 'notes', claim: text }); return reply.text.includes('"withdrawn_count":0') ? { ...reply, ok: false } : reply;
  }
  async edit(agent: Agent, slug: string, { content }: State, change: (whole: string) => string): Promise<Reply> {
    return content === undefined ? { ok: false, text: `${slug} isn't there` } : agent.call('put_page', { slug, title: slug, body: change(content) });
  }
  write(agent: Agent, slug: string, whole: string): Promise<Reply> { return this.save(agent, slug, whole); }
  change(agent: Agent, slug: string, from: string, to: string): Promise<Reply> { return agent.call('edit_page', { slug, old_text: from, new_text: to }); }
  link(agent: Agent, from: string, to: string, kind: string, there: boolean): Promise<Reply> { return agent.call(there ? 'add_link' : 'remove_link', { from_slug: from, to_slug: to, kind }); }
  async told(agent: Agent, slugs: readonly string[], tell: Tell): Promise<void> { for (const slug of slugs) await this.must(agent, slug, tell); }
  tag = not('tag'); grade = not('grade'); discard = not('discard'); versions = not('versions'); revert = not('revert'); with = not('with');
}
