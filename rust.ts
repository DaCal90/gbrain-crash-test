// gbrain-next, the standalone Rust engine, from outside. It saves, reads, lists and deletes pages, keeps facts beside them and imports a
// folder; it has no sync, history, takes, dates, backup or nightly cleanup yet, so the cases that need them say "not supported".
import { mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Agent, refuses, type Reply } from './agent.ts';
import { byTitle, files, HEADER, proper, run, type Brain, type Kill, type Ran, type Skill, type State, type Told } from './gbrain.ts';
import type { Hit, Page, Pages, Shown } from './judge.ts';
import type { Kept } from './journal.ts';
import { cut } from './text.ts';

const not = (what: string) => (): never => { throw new Error(`not supported by gbrain-next: ${what}`); };
/** What it said about a page: the page, or that it isn't there. */
interface Doc { body: string; meta: { title: string; page_type: string }; links: { link_type: string; to_slug: string }[] }
/** The tables of facts that it keeps in the page: one, unless something went wrong. No command lists them. A row that was taken back stays: struck through, or without its words. */
const factsIn = ({ body }: Doc): Omit<Shown, 'page'>[] => [...body.matchAll(/<!--- gbrain:facts:begin -->\n([\s\S]*?)<!--- gbrain:facts:end -->/g)]
  .flatMap(([, table]) => [...table!.matchAll(/^\| \d+ \| (.*?) \| /gm)]).filter(([, words]) => !/^~~.*~~$/.test(words!)).map(([, words]) => ({ kind: 'fact', text: words!.replaceAll('\\|', '|') }));
export class RustBrain implements Brain {
  readonly engine = 'rust'; readonly kind = 'managed'; readonly can: readonly Skill[] = ['fact', 'link', 'header', 'import', 'cleanup']; readonly reusesNames = false;
  /** It has no nightly cleanup. This makes its index and its store anew, which is as near as it gets. */
  readonly cleanup = ['index', 'compact', '--full', '--storage']; readonly env: Record<string, string>;
  /**
   * Pages whose text may have come in with `import`, which writes an accent and its letter as one character; `put` keeps them as they were typed.
   * A refusal changes nothing here, and after a lost answer either text may be there.
   */
  private readonly imported = new Set<string>();
  /** The pages that only the command line showed at the last look, as it showed them. */
  private readonly hidden = new Map<string, Doc>();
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
    const ran = await this.run(['import', folder, '--json'], kill); if (ran.killed || ran.code === 0 || !refuses(ran.out)) for (const name of names) this.imported.add(name);
    return ran.code === 0 && !ran.out.includes('"failed_docs":0') ? { ...ran, code: 1 } : ran;
  }
  async agent(): Promise<Agent> { return Agent.start([this.program, 'serve', '--brain', this.folder], this.env, this.home); }
  async save(agent: Agent, slug: string, text: string): Promise<Reply> { const reply = await agent.call('put_page', { slug, title: slug, body: text }); if (reply.ok) this.imported.delete(slug); return reply; }
  async remove(agent: Agent, slug: string): Promise<Reply> { return agent.call('delete_page', { slug }); }
  private async get(agent: Agent, slug: string): Promise<Doc | undefined> {
    const { ok, text } = await agent.call('get_page', { slug, source: this.source }), answer = JSON.parse(text); if (ok) return answer;
    if (answer.code !== 'not_found') throw new Error(`get_page ${slug}: ${cut(text, 300)}`); return undefined;
  }
  async state(agent: Agent, slug: string): Promise<State | undefined> {
    const { ok, text } = await agent.call('get_page', { slug }); return ok || JSON.parse(text).code === 'not_found' ? { live: ok } : undefined;
  }
  async everything(): Promise<Pages> {
    await this.open(); const listed = await this.run(['list', '--limit', '1000000', '--json']);
    if (listed.code !== 0) throw new Error(`list failed (${listed.code}): ${cut(listed.out, -400)}`);
    const agent = await this.agent(), pages: (Page & { title: string })[] = [], hidden: string[] = []; this.hidden.clear();
    for (const { slug } of JSON.parse(listed.out) as { slug: string }[]) {
      const doc = await this.get(agent, slug); if (doc) pages.push({ title: doc.meta.title.normalize('NFC'), body: proper(doc.body), place: slug, composed: this.imported.has(doc.meta.title) }); else hidden.push(slug);
    }
    await agent.close();
    for (const slug of hidden) {   // the owner at the command line sees every page
      const one = await this.run(['get', slug, '--source', this.source, '--json']); if (one.code !== 0) throw new Error(`list shows ${slug}, and get fails (${one.code}): ${cut(one.out, -300)}`);
      const doc = JSON.parse(one.out) as Doc; this.hidden.set(slug, doc); pages.push({ title: doc.meta.title.normalize('NFC'), body: proper(doc.body), place: slug, composed: this.imported.has(doc.meta.title), hidden: true });
    }
    // A brain that was moved here has the names it had, and each of its pages was saved with its name for a title.
    if (this.source !== 'migrated') return byTitle(pages);
    const all = new Map(pages.map(page => [page.place, page])); if (all.size < pages.length) throw new Error('list shows a page twice'); return all;
  }
  async page(agent: Agent, slug: string): Promise<Page | undefined> { const doc = await this.get(agent, slug); return doc && { body: proper(doc.body), place: slug, composed: this.imported.has(doc.meta.title) }; }
  async search(agent: Agent, word: string): Promise<Hit[]> {
    const reply = await agent.call('search', { query: word }); if (!reply.ok) throw new Error(`search: ${cut(reply.text, 300)}`);
    const { response } = JSON.parse(reply.text) as { response: { hits: { slug: string; snippet: string }[] } };
    return response.hits.map(hit => ({ place: hit.slug, text: hit.snippet }));
  }
  async keep(kind: Kept, slug: string, fact: string, agent?: Agent): Promise<Reply> {
    if (kind !== 'fact' || !agent) return not(`a ${kind} from here`)();
    return agent.call('remember', { entity_slug: slug, source: 'notes', fact, provenance: 'said in chat' });
  }
  /** Also beside a page that an agent doesn't get: that is a finding of its own. */
  async read(agent: Agent, slug: string): Promise<Omit<Shown, 'page'>[]> { const doc = await this.get(agent, slug) ?? this.hidden.get(slug); return doc ? factsIn(doc) : []; }
  async forget(agent: Agent, slug: string, text: string): Promise<Reply> {
    const reply = await agent.call('forget', { entity_slug: slug, source: 'notes', claim: text }); return reply.text.includes('"withdrawn_count":0') ? { ...reply, ok: false } : reply;
  }
  async edit(agent: Agent, slug: string, change: (whole: string) => string): Promise<Reply> {
    const doc = await this.get(agent, slug); if (!doc) return { ok: false, text: `${slug} isn't there` };
    return agent.call('put_page', { slug, title: doc.meta.title, body: change(doc.body) });
  }
  write(agent: Agent, slug: string, whole: string): Promise<Reply> { return this.save(agent, slug, whole); }
  change(agent: Agent, slug: string, from: string, to: string): Promise<Reply> { return agent.call('edit_page', { slug, old_text: from, new_text: to }); }
  link(agent: Agent, from: string, to: string, kind: string, there: boolean): Promise<Reply> { return agent.call(there ? 'add_link' : 'remove_link', { from_slug: from, to_slug: to, kind }); }
  /** Links that it found in the text by itself are `wiki_link`. */
  async told(agent: Agent, slugs: readonly string[]): Promise<Map<string, Told>> {
    const pages = new Map<string, Told>();
    for (const slug of slugs) {
      const doc = await this.get(agent, slug); if (!doc) continue; const [header] = doc.body.match(HEADER) ?? [''], { title, page_type: type } = doc.meta;
      const links = doc.links.filter(link => link.link_type !== 'wiki_link').map(link => `${link.link_type} ${link.to_slug}`);
      pages.set(slug, { place: slug, whole: `${header}${proper(doc.body)}`, title, type, beside: factsIn(doc), links, composed: this.imported.has(title) });
    }
    return pages;
  }
  tag = not('tag'); grade = not('grade'); discard = not('discard'); versions = not('versions'); revert = not('revert'); with = not('with');
}
