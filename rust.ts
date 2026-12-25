// gbrain-next, the standalone Rust engine, from outside. It can save, read, list and delete pages; it has no sync, backup or nightly
// cleanup yet, so the cases that need them say "not supported".
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Agent, type Reply } from './agent.ts';
import { run, type Brain, type Kill, type Ran, type State } from './gbrain.ts';
import type { Hit, Page, Pages } from './judge.ts';
import { cut } from './text.ts';

const not = (what: string) => (): never => { throw new Error(`not supported by gbrain-next: ${what}`); };
export class RustBrain implements Brain {
  readonly engine = 'rust'; readonly kind = 'managed'; readonly keepsRecords = false; readonly reusesNames = false; readonly env: Record<string, string>;
  private constructor(private readonly program: string, readonly home: string) { this.env = { PATH: process.env.PATH!, HOME: home }; }
  private get folder() { return join(this.home, 'brain'); }
  static async create(program: string, home: string): Promise<RustBrain> {
    mkdirSync(home, { recursive: true }); const brain = new RustBrain(program, home); await brain.open(); return brain;
  }
  /** After a kill the store has to be opened for writing once before anybody can read it: `init` does that, and changes nothing. */
  private async open(): Promise<void> { const ran = await this.run(['init']); if (ran.code !== 0) throw new Error(`init failed (${ran.code}): ${cut(ran.out, -400)}`); }
  run(args: readonly string[], kill?: Kill): Promise<Ran> { return run([this.program, ...args, '--brain', this.folder], this.env, this.home, kill); }
  async agent(): Promise<Agent> { await this.open(); return Agent.start([this.program, 'serve', '--brain', this.folder], this.env, this.home); }
  async save(agent: Agent, slug: string, text: string): Promise<Reply> { return agent.call('put_page', { slug, title: slug, body: text }); }
  async remove(agent: Agent, slug: string): Promise<Reply> { return agent.call('delete_page', { slug }); }
  async state(agent: Agent, slug: string): Promise<State | undefined> {
    const { ok, text } = await agent.call('get_page', { slug }); return ok || JSON.parse(text).code === 'not_found' ? { live: ok } : undefined;
  }
  async everything(): Promise<Pages> {
    await this.open(); const listed = await this.run(['list', '--limit', '1000000', '--json']);
    if (listed.code !== 0) throw new Error(`list failed (${listed.code}): ${cut(listed.out, -400)}`);
    const pages = new Map<string, Page>();
    for (const { slug } of JSON.parse(listed.out) as { slug: string }[]) {
      const one = await this.run(['get', slug, '--json']); if (one.code !== 0) throw new Error(`get ${slug} failed (${one.code}): ${cut(one.out, -300)}`);
      if (pages.has(slug)) throw new Error(`list shows ${slug} twice`); pages.set(slug, { body: (JSON.parse(one.out) as { body: string }).body, place: slug });
    }
    return pages;
  }
  async search(agent: Agent, word: string): Promise<Hit[]> {
    const reply = await agent.call('search', { query: word }); if (!reply.ok) throw new Error(`search: ${cut(reply.text, 300)}`);
    const { response } = JSON.parse(reply.text) as { response: { hits: { slug: string; snippet: string }[] } };
    return response.hits.map(hit => ({ place: hit.slug, text: hit.snippet }));
  }
  page = not('page'); keep = not('keep'); grade = not('grade'); read = not('read'); forget = not('forget'); discard = not('discard');
  edit = not('edit as an agent does'); versions = not('versions'); revert = not('revert'); with = not('with');
}
