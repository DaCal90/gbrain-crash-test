// The door: whatever a program says of pages and of what is beside them is handed over before the next question is asked, and nothing that reads goes past it. An answer that is
// read and then dropped hides a loss as well as no answer does.
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Agent } from './agent.ts';
import { Database, Gbrain, ROOT, type Brain, type Ran, type State, type Tell } from './gbrain.ts';
import { RustBrain } from './rust.ts';
import { RustNextBrain } from './rust-next.ts';
setDefaultTimeout(30_000);   // on a busy machine

mkdirSync(ROOT);   // nothing here runs when it is there already: it is deleted at the end
const folder = mkdtempSync(join(tmpdir(), 'door-')); afterAll(() => { for (const one of [folder, ROOT]) rmSync(one, { recursive: true, force: true }); });
const PAGE = 'notes/one', GONE = JSON.stringify([PAGE, null]);
/** How every function of an adapter is called. Whatever reads takes the door last. One that isn't in here fails the test. */
const CALLS: Record<string, (brain: Brain, agent: Agent, tell: Tell, state: State) => unknown> = {
  state: (brain, agent, tell) => brain.state(agent, PAGE, tell), everything: (brain, _, tell) => brain.everything(tell), read: (brain, agent, tell) => brain.read(agent, PAGE, tell), told: (brain, agent, tell) => brain.told(agent, [PAGE, 'notes/two'], tell),
  save: (brain, agent, _, { revision }) => brain.save(agent, PAGE, 'New text', revision), remove: (brain, agent, _, { revision }) => brain.remove(agent, PAGE, revision), write: (brain, agent, _, state) => brain.write(agent, PAGE, '---\ntitle: notes/one\ntype: note\n---\n\nNew text\n', state),
  change: (brain, agent, _, state) => brain.change(agent, PAGE, 'Old', 'New', state), edit: (brain, agent, _, state) => brain.edit(agent, PAGE, state, whole => `${whole} And more.`), revert: (brain, agent, _, state) => brain.revert(agent, PAGE, '1', state),
  keep: async (brain, agent) => { for (const kind of ['fact', 'take', 'date'] as const) if (brain.can.includes(kind)) await brain.keep(kind, PAGE, 'A line.', agent); }, grade: brain => brain.grade(PAGE, { ok: true, text: 'take #1' }, 'Because.'), forget: (brain, agent) => brain.forget(agent, PAGE, 'A line.', 1),
  link: (brain, agent) => brain.link(agent, PAGE, 'notes/two', 'discusses', true), tag: (brain, agent) => brain.tag(agent, PAGE, 'boats'), discard: brain => brain.discard(PAGE),
};
/** These don't ask what a page is like, or are about something else than a page as it is now: a search, whose hits are pieces of pages, and gbrain's own history of one, which the case `revert` judges by itself. */
const OTHER = ['constructor', 'run', 'agent', 'with', 'folder', 'bring', 'connect', 'sync', 'open', 'search', 'versions'];
/** What only the functions above call. */
const INSIDE = ['ask', 'get', 'show', 'cli', 'facts', 'takes', 'dates', 'links', 'must', 'list', 'placed', 'tellDoc', 'load', 'put', 'query'];
/**
 * A program that has an answer to everything, in words that it says only once. `gone`: every page is missing when it is asked for. `hidden`: an agent hears that, and the command line shows the page.
 * `late`: the questions that came while something it had said wasn't handed over yet.
 */
class Talker {
  readonly late: string[] = []; private readonly waiting = new Set<string>(); private count = 0; asked = 0;
  constructor(readonly how: '' | 'gone' | 'hidden' = '') {}
  readonly tell: Tell = answer => { const text = JSON.stringify(answer, (_, value) => value instanceof Map ? [...value] : value); for (const word of this.waiting) if (text.includes(word)) this.waiting.delete(word); };
  check(next: string): void { if (this.waiting.size) this.late.push(`${next} is asked before this was handed over: ${[...this.waiting].join(', ')}`); }
  private say(): string { const word = `word${++this.count}x`; this.waiting.add(word); return word; }
  private missing(page = PAGE): string { this.waiting.add(JSON.stringify([page, null])); const code = this.next ? 'not_found' : 'page_not_found'; return JSON.stringify({ error: code, code }); }
  /** An agent's question. */
  readonly agent = { gone: false, close: () => Promise.resolve(), call: (tool: string, args: { slug?: string; types?: unknown }) => {
    this.check(tool); this.asked++; const say = () => this.say(), no = tool === 'get_page' && this.how !== '', page = args.slug ?? PAGE;
    const text = no ? this.missing(page) : tool === 'recall' ? JSON.stringify({ facts: [{ id: 1, fact: say(), entity_slug: PAGE }, { id: 2, fact: say(), entity_slug: 'notes/not-asked-for' }] }) : tool === 'takes_list' ? JSON.stringify([{ page_slug: page, claim: say(), resolved_quality: say(), resolved_source: say() }])
      : tool === 'get_timeline' ? JSON.stringify([{ summary: say(), date: '2026-11-30' }]) : tool === 'get_links' ? JSON.stringify([{ link_type: say(), to_slug: say() }]) : tool === 'query' ? JSON.stringify(args.types ? [this.row(PAGE), this.row('notes/not-asked-for')] : []) : tool === 'get_page' ? this.page() : '{"revision":"r2"}';
    return Promise.resolve({ ok: !no, text });
  } } as unknown as Agent;
  private row(slug: string) { return { slug, title: this.say(), type: this.say(), chunk_text: this.say() }; }
  /** Both kinds of `get_page` at once: gbrain's, and that of gbrain-next. */
  private page(): string {
    const text = `Old text ${this.say()}`, table = this.next ? `<!--- gbrain:facts:begin -->\n| # | claim | kind |\n|---|---|---|\n| 1 | ${this.say()} | fact |\n<!--- gbrain:facts:end -->` : '', header = `---\nmood: ${this.say()}\n---\n`, title = this.say(), type = this.say();
    return JSON.stringify(this.next ? { body: `${header}\n${text}\n\n## Facts\n${table}`, links: [{ link_type: this.say(), to_slug: this.say() }], meta: { title, page_type: type } } : { content: `${header}\n${text}\n`, revision: 'r1', deleted_at: null, title, type });
  }
  next = false; private lists = 0;
  /** A question at the command line. */
  readonly run = async (args: readonly string[]): Promise<Ran> => {
    this.check(args[0]!); this.asked++; let out = '', code = 0; const file = (name: string) => writeFileSync(join(args[2]!, `${name}.md`), `---\ntitle: ${this.say()}\n---\n\nText ${this.say()}\n`);
    if (args[0] === 'export') { mkdirSync(args[2]!, { recursive: true }); file('one'); file('two'); }
    if (args[0] === 'list') { const again = this.lists++ > 0; out = JSON.stringify(again && this.how === 'gone' ? [] : [{ slug: PAGE }]); this.waiting.add(again && this.how === 'gone' ? '"at":[],"all":true' : '"unread":true'); }
    if (args[0] === 'get') { if (this.how === 'hidden') { this.waiting.clear(); out = this.page(); } else { out = this.missing(); code = 1; } }
    return { code, out, ms: 0, killed: false };
  };
}
const ENGINES: Record<string, (home: string) => Promise<Brain>> = {
  pglite: async home => new Gbrain('pglite', 'managed', home, home), rust: async home => RustBrain.at('', home),
  'rust-next': home => { const program = join(folder, 'engine.ts'); writeFileSync(program, `#!${process.execPath}\nconsole.log('{}');`, { mode: 0o755 }); return RustNextBrain.create(home, program, home); },
};
/** Calls one function of one adapter on such a program. */
async function ask(engine: string, name: string, how: Talker['how'] = '', state: State = { live: true, revision: 'r1', content: 'Old text', type: 'note' }): Promise<Talker> {
  const brain = await ENGINES[engine]!(mkdtempSync(join(folder, 'b'))), talker = new Talker(how); talker.next = engine === 'rust'; Object.assign(brain, { run: talker.run, agent: () => Promise.resolve(talker.agent) });
  try { await CALLS[name]!(brain, talker.agent, talker.tell, state); } catch (error) { if (!/^not supported/.test((error as Error).message)) throw error; } talker.check('nothing more'); return talker;
}
for (const engine of Object.keys(ENGINES)) test(`every answer is handed over before the next question: ${engine}`, async () => {
  const brain = await ENGINES[engine]!(mkdtempSync(join(folder, 'b'))), own = [...Object.getOwnPropertyNames(Object.getPrototypeOf(brain)), ...Object.keys(brain).filter(name => typeof (brain as unknown as Record<string, unknown>)[name] === 'function')];
  expect(own.filter(name => !(name in CALLS) && !OTHER.includes(name) && !INSIDE.includes(name))).toEqual([]);
  for (const name of Object.keys(CALLS)) expect([name, ...(await ask(engine, name)).late]).toEqual([name]);
  for (const name of ['state', 'everything', 'read', 'told']) if (engine !== 'rust-next' || name !== 'read') expect([name, (await ask(engine, name)).asked > 0]).toEqual([name, true]);   // so it did ask
});
test('that a page is gone is handed over too, before the next question', async () => {
  for (const [engine, name] of [['pglite', 'state'], ['pglite', 'told'], ['rust', 'state'], ['rust', 'read'], ['rust', 'told']] as const) expect([engine, name, ...(await ask(engine, name, 'gone')).late]).toEqual([engine, name]);
});
test('what gbrain-next tells an agent of a page that is in its list waits for one more answer: whether it is gone, or only hidden', async () => {
  for (const how of ['gone', 'hidden'] as const) expect((await ask('rust', 'everything', how)).late).toEqual([`get is asked before this was handed over: ${GONE}`]);
});
/** Every question whose answer is taken apart, what is needed of that answer (`?`: or null), and what stands around it. */
const DOC = { body: 'Text', links: [], meta: { title: 'a', page_type: 'note' } }, ROW = { slug: 'name', title: 'text', type: 'text', chunk_text: 'text' }, row = (one: unknown) => [one];
const ANSWERS: [engine: string, call: string, question: string, needs: Record<string, string>, around: (one: any) => unknown][] = [
  ['pglite', 'state', 'get_page', { content: 'text', title: 'text', type: 'text', revision: 'name?', deleted_at: 'name?' }, one => one], ['pglite', 'read', 'recall', { id: 'number', fact: 'text', entity_slug: 'name?' }, one => ({ facts: [one] })],
  ['pglite', 'read', 'takes_list', { page_slug: 'name', claim: 'text', resolved_source: 'text?', resolved_quality: 'name?' }, row], ['pglite', 'read', 'get_timeline', { summary: 'text', date: 'name' }, row], ['pglite', 'told', 'get_links', { link_type: 'name', to_slug: 'name' }, row],
  ['pglite', 'search', 'search', { slug: 'name', chunk_text: 'text' }, row], ['pglite', 'versions', 'history', { id: 'number', compiled_truth: 'text' }, row],
  ...(['state', 'everything'] as const).flatMap((call): typeof ANSWERS => { const question = call === 'state' ? 'get_page' : 'get'; return [['rust', call, question, { body: 'text' }, one => one && { ...DOC, body: one.body }], ['rust', call, question, { title: 'text', page_type: 'text' }, meta => ({ ...DOC, meta })], ['rust', call, question, { link_type: 'name', to_slug: 'name' }, link => ({ ...DOC, links: [link] })]]; }),
  ['rust', 'everything', 'list', { slug: 'name' }, row], ['rust', 'search', 'search', { slug: 'name', snippet: 'text' }, hit => ({ response: { hits: [hit] } })], ['rust-next', 'state', 'query', ROW, row], ['rust-next', 'search', 'query', ROW, row],
];
for (const [engine, call, question, needs, around] of ANSWERS) test(`${engine}, ${call}: an answer to ${question} without its ${Object.keys(needs).join(', ')}, or with something else there, is none, and nobody hears of it`, async () => {
  /** How often somebody hears of this answer. An error ends that. */
  const heard = async (answer: unknown) => {
    const brain = await ENGINES[engine]!(mkdtempSync(join(folder, 'b'))); let said = false, count = 0; const say = (name: string) => { if (name === question) said = true; return name === question ? JSON.stringify(answer) : name === 'recall' ? '{"facts":[]}' : name === 'list' ? '[{"slug":"a"}]' : '[]'; };
    const agent = { close: async () => {}, call: async (name: string) => call === 'everything' ? { ok: false, text: '{"code":"not_found"}' } : { ok: true, text: say(name) } } as unknown as Agent, tell: Tell = () => { if (said) count++; }; Object.assign(brain, { agent: async () => agent, run: async ([name]: string[]) => ({ code: 0, out: say(name!), ms: 0, killed: false }) });
    const work = { search: () => brain.search(agent, 'word').then(() => { count++; }), versions: () => brain.versions('a').then(() => { count++; }) }[call] ?? (() => CALLS[call]!(brain, agent, tell, { live: true })); try { await work(); } catch { return count; } return Math.max(1, count);
  };
  const GOOD: Record<string, unknown> = { text: 'Text', name: 'a', number: 1 }, good = Object.fromEntries(Object.entries(needs).map(([field, kind]) => [field, GOOD[kind.replace('?', '')]])); expect(await heard(around(good))).toBeGreaterThan(0);
  for (const [field, kind] of Object.entries(needs)) for (const value of [undefined, null, '', 'x', 7, true, [], {}]) {
    const fits = (kind.endsWith('?') && value === null) || (kind === 'number' ? value === 7 : value === 'x' || (value === '' && kind.startsWith('text'))); expect([field, value, await heard(around({ ...good, [field]: value })) > 0]).toEqual([field, value, fits]);
  }
  for (const answer of [undefined, null, 7, 'x', true, {}, around(null), around(7), around([]), around({}), [null], [[]]]) expect([answer, await heard(answer)]).toEqual([answer, 0]);
});
test("only the code of the error itself says that a page isn't there, and only when the request failed", async () => {
  for (const [engine, gone] of [['pglite', 'page_not_found'], ['rust', 'not_found']] as const) {
    const brain = await ENGINES[engine]!(mkdtempSync(join(folder, 'b'))), hears = async (text: string, ok = false) => { let count = 0; await brain.state({ call: async () => ({ ok, text }) } as unknown as Agent, PAGE, () => { count++; }).catch(() => {}); return count > 0; };
    for (const text of [`{"code":"${gone}"}`, `{\n  "error": "${gone}",\n  "message": "Page not found"\n}`, `{"error":"${gone}","code":"${gone}"}\n[gbrain notice x]\n  why: y`, `{"code":"${gone}","error":"${gone}"}\nwarning: another job {"status":"pending"}`]) expect([text, await hears(text), await hears(text, true)]).toEqual([text, true, false]);
    for (const text of [`{"code":"storage_error","cause":{"code":"${gone}"}}`, `{"code":"storage_error","error":"${gone}"}`, `{"code":"${gone}","error":"storage_error"}`, `{"error":{"code":"${gone}"}}`, `{"status":"write_pending","error":"${gone}"}`, `{"status" : "pending","error":"${gone}"}`, `{"code":"storage_error","message":"{\\"code\\":\\"${gone}\\"}"}`, `Storage error:\n{"code":"${gone}"}`, `[{"code":"${gone}"}]`, `"${gone}"`, gone, 'null', '', '{}']) expect([text, await hears(text)]).toEqual([text, false]);
  }
  // This is not gbrain's word for a page.
  let heard = 0; await (await ENGINES.pglite!(mkdtempSync(join(folder, 'b')))).state({ call: async () => ({ ok: false, text: '{"code":"not_found","message":"Unknown source: x"}' }) } as unknown as Agent, PAGE, () => { heard++; }); expect(heard).toBe(0);
});
test('a list of rust-next that is full may leave out some pages, so it says nothing', async () => {
  const brain = await ENGINES['rust-next']!(mkdtempSync(join(folder, 'b'))), hears = async (count: number) => { let heard = 0; const text = JSON.stringify(Array.from({ length: count }, (_, i) => ({ slug: `p${i}`, title: '', type: '', chunk_text: '' }))); await brain.state({ call: async () => ({ ok: true, text }) } as unknown as Agent, PAGE, () => { heard++; }).catch(() => {}); return heard; };
  expect([await hears(99), await hears(100)]).toEqual([1, 0]);
});
test('what reads the database itself takes the door too, and hands over no row that lacks something', async () => {
  const good = { title: 'a', slug: 'a', compiled_truth: 'Text' }, hears = async (...all: object[]) => { let heard = 0; await Object.assign(Object.create(Database.prototype), { sql: async () => all }).pages(() => { heard++; }).catch(() => {}); return heard; };
  expect(Database.prototype.pages.length).toBe(1); expect([await hears(good), await hears(good, {}), await hears({ ...good, slug: null }), await hears({ ...good, title: null }), await hears({ ...good, compiled_truth: null })]).toEqual([1, 0, 0, 0, 0]);
});
