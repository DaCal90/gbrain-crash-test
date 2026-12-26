// The Rust engine that gbrain itself uses with `"engine": "rust-next"`, from outside. `gbrain-engine load` saves and deletes pages, `gbrain serve`
// lists and finds them. The engine takes headers, facts, takes, links and dates too, but nothing shows them yet, so they can't be checked.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Agent, Died, killGroup, NeverSent, PATIENCE, start, type Reply } from './agent.ts';
import { HEADER, proper, ROOT, run, type Brain, type Kill, type Ran, type Skill, type State, type Told } from './gbrain.ts';
import type { Hit, Pages } from './judge.ts';
import { cut } from './text.ts';

const not = (what: string) => (): never => { throw new Error(`not supported by gbrain on rust-next: ${what}`); };
const TYPES = ['note', 'person', 'company', 'project'], NOW = () => new Date().toISOString();
interface Row { slug: string; title: string; type: string; chunk_text: string }
export class RustNextBrain implements Brain {
  readonly engine = 'rust-next'; readonly kind = 'managed'; readonly can: readonly Skill[] = []; readonly reusesNames = true; readonly env: Record<string, string>;
  private constructor(private readonly checkout: string, private readonly program: string, readonly home: string) {
    this.env = { PATH: process.env.PATH!, HOME: home, GBRAIN_HOME: home, GBRAIN_NO_UPDATE_CHECK: '1', GBRAIN_SEARCH_ARMS: 'keyword' };
  }
  private get folder() { return join(this.home, 'b'); }
  static async create(checkout: string, program: string, home: string): Promise<RustNextBrain> {
    mkdirSync(join(home, '.gbrain'), { recursive: true }); const brain = new RustNextBrain(checkout, program, home);
    // One column for embeddings is the least it takes. It stays empty.
    const made = await run([program, 'create', brain.folder, '--columns', '{"none":4}'], brain.env, home); if (made.code !== 0) throw new Error(`create failed (${made.code}): ${cut(made.out, -400)}`);
    writeFileSync(join(home, '.gbrain/config.json'), JSON.stringify({ engine: 'rust-next', database_path: brain.folder, rust_next_bin: program, embedding_disabled: true }));
    const source = await brain.load({ PutSource: { id: 'default' } }); if (!source.ok) throw new Error(`load: ${cut(source.text, 400)}`); return brain;
  }
  run(args: readonly string[], kill?: Kill): Promise<Ran> { return run([process.execPath, '--no-env-file', 'src/cli.ts', ...args], this.env, this.checkout, kill); }
  /** One change. `load` goes through the program that has the brain open, or opens the brain itself when there is none. */
  private async load(change: object, agent?: Agent): Promise<Reply> {
    if (agent?.gone) throw new NeverSent('the engine is not running');
    const file = join(ROOT, `${crypto.randomUUID()}.jsonl`); writeFileSync(file, `${JSON.stringify({ change })}\n`);   // not in the home folder: its disk may be full
    const { code, out } = await run([this.program, 'load', this.folder, '--changes', file, '--vectors', '/dev/null'], this.env, this.home); rmSync(file);
    if (code !== 0) { await Bun.sleep(50); if (agent?.gone) throw new Died(`the engine ended before it answered: ${cut(out, -300)}`); }
    return { ok: code === 0, text: out, undecided: code !== 0 && !/"line 1: \\"[^ "]+\\""/.test(out) };   // a refusal is one word: its code, or the page that is not there
  }
  /** gbrain starts the engine by itself when it needs it, and leaves it running for a minute. Here it is started first, so that a kill finds it. */
  async agent(patience = PATIENCE): Promise<Agent> {
    const child = start([this.program, 'serve', this.folder], this.env, this.home, 'ignore'); let said = '', timer: Timer | undefined;
    await new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => { killGroup(child.pid!); reject(new Error(`gbrain-engine serve wasn't ready after ${patience / 1_000} seconds: ${cut(said, -300)}`)); }, patience);
      for (const stream of [child.stdout!, child.stderr!]) stream.setEncoding('utf8').on('data', (data: string) => { said += data; if (said.includes('"ready":true')) resolve(); });
      child.once('exit', code => reject(new Error(`gbrain-engine serve ended with ${code}: ${cut(said, -300)}`))).once('error', reject);
    }).finally(() => clearTimeout(timer));
    return Agent.start([process.execPath, '--no-env-file', 'src/cli.ts', 'serve'], this.env, this.checkout, { child, stop: () => run([this.program, 'stop', this.folder], this.env, this.home) });
  }
  private put(agent: Agent, slug: string, text: string, kind = 'note', frontmatter: object = {}): Promise<Reply> {
    const hash = new Bun.CryptoHasher('sha256').update(text).digest('hex');
    return this.load({ PutPage: { page: { source: 'default', slug, kind, title: slug, content_hash: hash, revision: hash, frontmatter }, body: { truth: text, timeline: '' }, chunks: [{ text }], links: [], entries: [], expected_revision: null, at: NOW() } }, agent);
  }
  save(agent: Agent, slug: string, text: string): Promise<Reply> { return this.put(agent, slug, text); }
  remove(agent: Agent, slug: string): Promise<Reply> { return this.load({ DeletePage: { source: 'default', slug, at: NOW() } }, agent); }
  private async query(agent: Agent, args: object): Promise<Row[]> {
    const { ok, text } = await agent.call('query', args); if (!ok) throw new Error(`query: ${cut(text, 300)}`); return JSON.parse(text.split('\n[gbrain ')[0]!) as Row[];
  }
  /** It has no command that reads one page, but one that lists all of them with their text. */
  private async list(agent: Agent): Promise<Row[]> {
    const rows: Row[] = [];
    for (;;) { const more = await this.query(agent, { types: TYPES, limit: 100, offset: rows.length }); rows.push(...more); if (more.length < 100) return rows; }
  }
  /** By name. A page that is listed twice isn't one. */
  private bySlug(rows: readonly Row[]): Map<string, Row> { const all = new Map<string, Row>(); for (const row of rows) { if (all.has(row.slug)) throw new Error(`query lists ${row.slug} twice`); all.set(row.slug, row); } return all; }
  async state(agent: Agent, slug: string): Promise<State | undefined> { return { live: (await this.list(agent)).some(row => row.slug === slug) }; }
  async everything(): Promise<Pages> {
    const agent = await this.agent(), rows = this.bySlug(await this.list(agent)); await agent.close();
    return new Map([...rows].map(([slug, { chunk_text }]) => [slug, { body: chunk_text, place: slug }]));
  }
  async search(agent: Agent, word: string): Promise<Hit[]> { return (await this.query(agent, { query: word })).map(({ slug, chunk_text }) => ({ place: slug, text: chunk_text })); }
  async told(agent: Agent, slugs: readonly string[]): Promise<Map<string, Told>> {
    const rows = [...this.bySlug(await this.list(agent)).values()].filter(row => slugs.includes(row.slug)); return new Map(rows.map(({ slug, chunk_text: whole, title, type }) => [slug, { place: slug, whole, title, type, beside: [], links: [] }]));
  }
  write(agent: Agent, slug: string, whole: string): Promise<Reply> {
    const { type, title: _, ...header } = Bun.YAML.parse(whole.match(HEADER)![0].slice(4, -4)) as { type: string; title: string }; return this.put(agent, slug, proper(whole), type, header);
  }
  /** An edit is a whole new save. */
  async change(agent: Agent, slug: string, from: string, to: string): Promise<Reply> {
    const page = (await this.told(agent, [slug])).get(slug); return page ? this.put(agent, slug, page.whole.replace(from, () => to), page.type) : { ok: false, text: `${slug} isn't there` };
  }
  readonly cleanup = []; page = not('page'); keep = not('keep'); grade = not('grade'); read = not('read'); forget = not('forget'); discard = not('discard'); link = not('link'); tag = not('tag');
  edit = not('edit as an agent does'); versions = not('versions'); revert = not('revert'); with = not('with'); bring = not('bring'); connect = not('connect'); sync = not('sync');
}
