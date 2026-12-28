// The case `to-rust` with an old brain that lives in memory and a stand-in for gbrain-next that moves its pages in its own way.
import { afterAll, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Agent, Reply } from './agent.ts';
import { toRust } from './cases/to-rust.ts';
import type { Brain, Tell } from './gbrain.ts';
import { Trial } from './trial.ts';

const root = mkdtempSync(join(tmpdir(), 'to-rust-')); afterAll(() => rmSync(root, { recursive: true, force: true })); let made = 0;
/**
 * A brain that does what it is told. The first page it is asked for is another matter: it saves that too, but never says so. `quirk`: what else it never says:
 * that it kept the last fact, that it took one back, or that it was asked to and didn't.
 */
class Old {
  readonly engine = 'pglite'; readonly kind = 'managed'; readonly can = ['fact']; readonly reusesNames = true; readonly cleanup = []; readonly docs = new Map<string, { body: string; facts: string[] }>(); unsure = ''; doubt = '';
  constructor(readonly home: string, readonly quirk = '') { mkdirSync(home, { recursive: true }); }
  agent() { return Promise.resolve({ close: () => Promise.resolve() } as Agent); }
  private answer(slug: string): Promise<Reply> { this.unsure ||= slug; return Promise.resolve({ ok: slug !== this.unsure, text: '', undecided: slug === this.unsure }); }
  async state(_: Agent, slug: string, tell: Tell) { const doc = this.docs.get(slug); tell({ at: new Map([[slug, doc && { body: doc.body, place: slug }]]) }); return { live: !!doc }; }
  save(_: Agent, slug: string, body: string) { this.docs.set(slug, { body, facts: this.docs.get(slug)?.facts ?? [] }); return this.answer(slug); }
  remove(_: Agent, slug: string) { if (slug !== this.unsure) this.docs.delete(slug); return this.answer(slug); }
  private open(text: string): Promise<Reply> { this.doubt = text; return Promise.resolve({ ok: false, text: '', undecided: true }); }
  keep(_: string, slug: string, text: string) { const { facts } = this.docs.get(slug)!; facts.push(text); return this.quirk === 'kept' && facts.length === 2 ? this.open(text) : this.answer(slug); }
  forget(_: Agent, slug: string, text: string) {
    const doc = this.docs.get(slug)!; if (this.quirk === 'not taken back') return this.open(text);
    doc.facts = doc.facts.filter(one => one !== text); return this.quirk === 'taken back' ? this.open(text) : this.answer(slug);
  }
  async read(_: Agent, page: string, tell: Tell) { tell({ beside: this.docs.get(page)!.facts.map(text => ({ kind: 'fact', page, text })), of: { page, kinds: ['fact'] } }); }
  async everything(tell: Tell) { tell({ pages: new Map([...this.docs].map(([place, { body }]) => [place, { body, place }])), all: true }); }
  /** `export` */
  run([, , to]: string[]) { mkdirSync(to!); writeFileSync(join(to!, 'all.json'), JSON.stringify({ unsure: this.unsure, doubt: this.doubt, docs: [...this.docs] })); return Promise.resolve({ code: 0, out: '', ms: 0, killed: false }); }
}
/** `after`: what is different from the second completed move on, or how a second move into the same folder is answered. */
const next = (after: string): string => {
  const path = join(root, `next-${++made}.ts`), count = join(root, `count-${made}`); writeFileSync(path, `#!${process.execPath}
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2), folder = args[args.indexOf('--brain') + 1], file = folder + '/all.json', all = () => JSON.parse(readFileSync(file, 'utf8')) as [string, { body: string; facts: string[] }][];
const table = (facts: string[]) => facts.length ? '\\n\\n## Facts\\n<!--- gbrain:facts:begin -->\\n' + facts.map((one, i) => '| ' + (i + 1) + ' | ' + one + ' | fact |\\n').join('') + '<!--- gbrain:facts:end -->' : '';
const page = (slug: string) => { const doc = all().find(([name]) => name === slug)?.[1]; return doc && { body: doc.body + table(doc.facts), links: [], meta: { title: slug, page_type: 'note' } }; };
if (args[0] === 'get') { console.log(JSON.stringify(page(args[1]))); process.exit(0); }
if (args[0] === 'migrate') {
  if (existsSync(folder + '/begun')) { if (${JSON.stringify(after)} === 'wants an empty one') { console.log('target brain must be empty before migration'); process.exit(2); } if (${JSON.stringify(after)} === 'fails') { console.log('something else'); process.exit(1); } }
  mkdirSync(folder, { recursive: true }); writeFileSync(folder + '/begun', ''); await Bun.sleep(400); const { unsure, doubt, docs } = JSON.parse(readFileSync(args[2] + '/all.json', 'utf8')); appendFileSync(${JSON.stringify(count)}, '.');
  const later = readFileSync(${JSON.stringify(count)}).length > 1, kept = docs.filter(([slug]) => !(slug === unsure && (${JSON.stringify(after)} === 'loses it each time' || (later && ${JSON.stringify(after)} === 'loses a page'))));
  if (later && ${JSON.stringify(after)} === 'repeats a fact') kept.find(([, doc]) => doc.facts.length)[1].facts.push(kept.find(([, doc]) => doc.facts.length)[1].facts[0]);
  const kind = ${JSON.stringify(after)}, carol = kept.find(([slug]) => slug === 'people/carol-example')[1];
  if (kind === 'loses that fact each time') for (const [, doc] of kept) doc.facts = doc.facts.filter(one => one !== doubt);
  if (kind === 'brings that fact back each time') carol.facts.push(doubt);
  if (later && kind === 'hides a page and loses its facts') carol.facts = [];
  writeFileSync(file, JSON.stringify(kept)); console.log('{"ok":true}');
}
if (args[0] === 'list') console.log(JSON.stringify([...all(), ...${JSON.stringify(after)} === 'lists a page twice' ? all().slice(0, 1) : []].map(([slug]) => ({ slug }))));
if (args[0] === 'serve') for await (const line of console) {
  const { id, method, params } = JSON.parse(line); if (!id) continue; const { slug, query } = params.arguments ?? {}, found = slug && !(slug === 'people/carol-example' && ${JSON.stringify(after)}.startsWith('hides a page')) && page(slug);
  const answer = query ? { response: { hits: all().filter(([, doc]) => doc.body.includes(query)).map(([slug, doc]) => ({ slug, snippet: doc.body })) } } : found || { code: 'not_found' };
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? {} : { content: [{ type: 'text', text: JSON.stringify(answer) }], isError: !!slug && !found } }));
}
`); chmodSync(path, 0o755); return path;
};
const move = async (after: string, quirk = '') => {
  const home = join(root, `home-${++made}`), old = new Old(home, quirk), trial = new Trial(old as unknown as Brain, 'to-rust', '1', home, { checkout: '', next: next(after) }, []); try { await toRust(trial); } catch (error) { throw Object.assign(error as Error, { findings: trial.findings }); } finally { trial.journal.close(); }
  return { unsure: old.unsure, findings: trial.findings.map(({ check, slug, what, during }) => `${check}: ${slug} ${what} (${during})`) };
};
for (const how of ['does it', 'wants an empty one']) test(`a move that is stopped and then completed: gbrain-next ${how}`, async () => expect((await move(how)).findings).toEqual([]), 30_000);
test('a second move that fails for another reason is said, and the pages are still compared', async () => {
  const { findings } = await move('fails'); expect(findings.length).toBe(1); expect(findings[0]).toMatch(/^goes on: migrate neither moves nor says that it wants an empty brain: something else/);
}, 30_000);
test('two moves of the same export have to agree, also on a page that nobody was promised', async () => {
  const { unsure, findings } = await move('loses a page'); expect(findings.some(line => line.startsWith(`same: ${unsure} `))).toBe(true);
}, 30_000);
test('a page lost in both moves is detected too: before the move nothing is left open', async () => {
  const { unsure, findings } = await move('loses it each time'); expect(findings.some(line => line.startsWith(`kept: ${unsure} lost`))).toBe(true);
}, 30_000);
for (const [quirk, after, line] of [['kept', 'loses that fact each time', /^same: people\/carol-example fact \w+ is ".*" in the old brain, nothing after the first move and nothing after the second/],
  ['not taken back', 'loses that fact each time', /^same: people\/carol-example fact \w+ is ".*" in the old brain, nothing after/], ['taken back', 'brings that fact back each time', /^same: people\/carol-example fact \w+ is nothing in the old brain, ".*" after/]] as const)
  test(`what the old brain shows of a fact nobody was promised has to arrive: never said that it was ${quirk}, gbrain-next ${after}`, async () => {
    expect((await move('does it', quirk)).findings).toEqual([]); expect((await move(after, quirk)).findings.some(one => line.test(one))).toBe(true);
  }, 30_000);
test('the facts of a page that no agent gets are compared too', async () => {
  const hidden = /^kept: people\/carol-example isn't given to an agent any more/, fine = (await move('hides a page')).findings; expect(fine.length).toBe(2); for (const line of fine) expect(line).toMatch(hidden);
  const { findings } = await move('hides a page and loses its facts'); expect(findings.some(line => hidden.test(line))).toBe(true); expect(findings.some(line => /^same: people\/carol-example fact \w+ is ".*" in the old brain, ".*" after the first move and nothing after the second/.test(line))).toBe(true);
}, 30_000);
test('a page that is listed twice after a move is not taken for one', async () => {
  const error = await move('lists a page twice').catch(error => error); expect(error.message).toMatch(/twice/); expect(error.findings).toEqual([]);
}, 30_000);
test('and on the facts', async () => expect((await move('repeats a fact')).findings.some(line => /^same: \S+ fact /.test(line))).toBe(true), 30_000);
