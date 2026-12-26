// The case `same` against engines that live in memory: one that keeps its word, and ones that break it in one way each.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Died, type Agent, type Reply } from './agent.ts';
import { plan, same } from './cases/same.ts';
import { HEADER, proper, type Brain, type Skill, type Told } from './gbrain.ts';
import { DAY, VERDICT } from './journal.ts';
import type { Shown } from './judge.ts';
import { rng } from './text.ts';
import { NotTested, Trial } from './trial.ts';

const folder = mkdtempSync(join(tmpdir(), 'same-')); afterAll(() => rmSync(folder, { recursive: true })); let runs = 0;
const ok = (text = ''): Promise<Reply> => Promise.resolve({ ok: true, text }), no = (undecided = false): Promise<Reply> => Promise.resolve({ ok: false, text: 'refused', undecided });
type Doc = { whole: string; beside: Omit<Shown, 'page'>[]; links: Set<string> };
/** An engine that does what it is told, unless `breaks` says otherwise. */
class Memory {
  readonly home: string; readonly kind = 'managed'; readonly cleanup = []; readonly docs = new Map<string, Doc>(); private readonly taken = new Set<string>(); private readonly refused = new Set<string>();
  /** Requests that make no sense after what it answered before. */
  readonly strange: string[] = []; private takes = 0; private died = false; private loose = false; private lostSome = false;
  /** How often it was read. */
  looks = 0;
  /** Pages that nothing more may be asked of: one that it left open, one that it lost. */
  private readonly closed = new Set<string>();
  constructor(readonly engine: string, readonly breaks = '', readonly can: readonly Skill[] = ['fact', 'take', 'grade', 'date', 'link', 'tag', 'header', 'import', 'cleanup']) { this.home = join(folder, `${engine}-${++runs}`); }
  run() { return Promise.resolve({ code: 0, out: '', ms: 0, killed: false }); }
  agent() { return Promise.resolve({ close: () => Promise.resolve() } as Agent); }
  state(_: Agent, slug: string) { return Promise.resolve({ live: this.docs.has(slug) }); }
  write(_: Agent, slug: string, whole: string) {
    if (this.breaks.startsWith('dies') && this.docs.size === 3 && !this.died && (this.died = true)) throw new Died(`the program ended before it answered: ${this.breaks === 'dies' ? 'panicked' : ''}`);
    const old = this.docs.get(slug); if (old && this.breaks === 'only says that it saves again') return ok();
    this.lostSome ||= !!old?.beside.length; if (old && this.breaks === 'saves half and dies' && !this.died && (this.died = true)) { old.whole = old.whole.match(HEADER)![0] + proper(whole); throw new Died('the program ended before it answered: '); }
    this.docs.set(slug, { whole, beside: this.breaks.startsWith('drops facts') || this.breaks === 'changes a fact and then drops it' ? [] : old?.beside ?? [], links: old?.links ?? new Set() });
    if (this.breaks === 'saves and dies' && this.docs.size === 4 && !this.died && (this.died = true)) throw new Died('the program ended before it answered: '); return old && this.breaks === 'saves again and says that it refuses' ? no() : ok();
  }
  change(_: Agent, slug: string, from: string, to: string) {
    const doc = this.docs.get(slug); if (!doc?.whole.includes(from)) return no(); doc.whole = doc.whole.replace(from, to); if (this.breaks !== 'never says that it edited') return ok();
    this.closed.add(slug); return no(true);
  }
  keep(kind: 'fact' | 'take' | 'date', slug: string, text: string) {
    if (this.breaks === 'saves half and dies' && !this.refused.size && this.refused.add(text)) return no(true);
    if (this.taken.has(text) || this.breaks === `refuses a ${kind}` || (this.breaks === 'refuses a fact the first time' && kind === 'fact' && !this.refused.has(text) && this.refused.add(text))) return no();
    this.docs.get(slug)!.beside.push({ kind, text: this.breaks === 'changes a fact and then drops it' ? `${text} Or so.` : text, as: kind === 'date' ? DAY : undefined }); if (this.breaks === `keeps a ${kind} twice`) this.docs.get(slug)!.beside.push(this.docs.get(slug)!.beside.at(-1)!); return ok(`take #${++this.takes} ${text}`);
  }
  grade(slug: string, take: Reply, why: string) { if (this.breaks === 'fails at a grade') throw new Error('something else went wrong'); if (this.breaks === 'grows silent at a grade') return no(true); if (!take.ok) this.strange.push(`a grade for a take it refused: ${why}`); this.docs.get(slug)!.beside.push({ kind: 'grade', text: why, as: `${VERDICT}: ${take.text.replace(/^take #\d+ /, '')}` }); return ok(); }
  forget(_: Agent, slug: string, text: string) { const doc = this.docs.get(slug)!; if (!doc.beside.some(one => one.text === text)) this.strange.push(`taking back a fact that isn't there: ${text}`); doc.beside = doc.beside.filter(one => one.text !== text); if (this.breaks !== 'forgets that it forgot') this.taken.add(text); return ok(); }
  link(_: Agent, from: string, to: string, kind: string, there: boolean) {
    if (this.breaks === 'drops facts and dies at a link') { this.docs.get(from)!.beside = []; throw new Died('the program ended before it answered: '); }
    const { links } = this.docs.get(from)!; if (there) links.add(`${kind} ${to}`); else links.delete(`${kind} ${to}`); return ok(); }
  tag(_: Agent, slug: string, tag: string) { const doc = this.docs.get(slug)!; doc.whole = doc.whole.replace(/^tags: \[/m, `tags: [${JSON.stringify(tag)}, `); return ok(); }
  remove(_: Agent, slug: string) {
    const linked = () => { for (const { links } of this.docs.values()) for (const link of links) if (link.endsWith(` ${slug}`)) links.delete(link); };
    if (this.breaks === 'refuses to delete') return no(); if (this.breaks === 'refuses to delete and drops the links') { linked(); return no(); }
    if (this.breaks === 'never says that it deleted') { this.docs.delete(slug); return no(true); } if (this.breaks === 'never says that it deleted only the links') { linked(); return no(true); }
    if (this.breaks === 'never says that it deleted all but the links') { this.docs.delete(slug); this.loose = true; return no(true); }
    if (this.breaks !== 'only says that it deletes') this.docs.delete(slug); return ok(); }
  bring(from: string) {
    const docs = readdirSync(from, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.md')); for (const file of docs) if (this.closed.has(file.slice(0, -3))) this.strange.push(`${file} is imported again`);
    if (this.breaks === 'loses a document' && !this.closed.size && docs.length === 1) { this.closed.add(docs[0]!.slice(0, -3)); return ok(); }
    for (const file of docs) void this.write({} as Agent, file.slice(0, -3), readFileSync(join(from, file), 'utf8')); return ok(); }
  search(_: Agent, word: string) { if (this.breaks === 'drops facts and fails at a search' && this.lostSome) throw new Error('something else went wrong'); return Promise.resolve(this.breaks === 'finds nothing' ? [] : [...this.docs].filter(([, doc]) => doc.whole.includes(word)).map(([place]) => ({ place, text: '' }))); }
  told(_: Agent, slugs: readonly string[]): Promise<Map<string, Told>> {
    this.looks++;
    return Promise.resolve(new Map([...this.docs].filter(([place]) => slugs.includes(place)).map(([place, { whole, beside, links }]) => {
      const [header] = whole.match(HEADER)!, { title, type } = Bun.YAML.parse(header.slice(4, -4)) as { title: string; type: string };
      return [place, { place, whole: header + proper(whole), title, type, beside: this.breaks === 'shows a fact now and then' && this.looks % 7 < 2 ? [...beside, { kind: 'fact', text: 'marker zzz' }] : beside, links: [...links, ...this.breaks === 'shows links twice' ? links : []].filter(link => this.loose || this.docs.has(link.split(' ')[1]!)) }];
    })));
  }
}
const compare = async (seed: string, ...brains: Memory[]) => {
  // The name decides the history, together with the seed: here it is the one of the command line. So each run has a folder of its own for its journals.
  const own = mkdtempSync(join(folder, 'run-')), trials = brains.map(brain => new Trial(brain as unknown as Brain, 'same', seed, own, { checkout: '' }, [])); let ended = '';
  await same(...trials as [Trial, ...Trial[]]).catch(error => { if (!(error instanceof NotTested)) throw error; ended = error.message; });
  for (const { journal } of trials) journal.close();
  return { ended, counted: trials[0]!.said.filter(line => line.includes(' steps done')), findings: trials[0]!.findings.map(({ slug, what, during }) => `${slug} ${what} (${during})`), apart: trials[0]!.apart };
};
for (const seed of ['1', '2', '3', '4', '5']) test(`two engines that keep their word are the same, seed ${seed}`, async () => {
  expect(await compare(seed, new Memory('one'), new Memory('two'))).toMatchObject({ ended: '', findings: [], apart: [] });
});
test('an engine that can do less is only asked for what it can', async () => expect(await compare('1', new Memory('one'), new Memory('two', '', ['link']))).toMatchObject({ ended: '', findings: [], apart: [] }));
/** What is said of a second engine that breaks its word like this. */
const FAULTS: Record<string, RegExp> = {
  'drops facts': /^\S+ (fact|take|grade|date) \w+: two has nothing; asked for: ".*", as on one \(first seen after step \d+ of \d+: (save it again|import)/,
  'only says that it deletes': /^\S+ page: two has "there"; asked for: nothing, as on one \(first seen after step \d+ of \d+: delete/,
  'finds nothing': /^\S+ search: two has "doesn't find it"; asked for: "finds it", as on one \(first seen after step 1 of/,
  dies: /^\S+ two ended by itself: panicked; one did the same step \(at step \d+ of \d+: save/,
  'dies without a word': /^\S+ two ended by itself: it said nothing; one did the same step/,
  'keeps a fact twice': /^\S+ fact (\w+): two has ".*\1\., and again: .*"; asked for: ".*", as on one \(first seen after step \d+ of \d+: keep a fact/,
  'shows links twice': /^\S+ link \S+ \S+: two has "there, and again: there"; asked for: "there", as on one/,
};
for (const [fault, words] of Object.entries(FAULTS)) test(`the second engine ${fault}`, async () => {
  const { findings } = await compare('1', new Memory('one'), new Memory('two', fault)); expect(findings.filter(line => words.test(line)).length).toBeGreaterThan(0);
  expect(findings.filter(line => / one has /.test(line))).toEqual([]);
});
test('the second engine takes back what it was told, and then lets somebody say it again', async () => {
  const all = await Promise.all(['1', '2', '3', '4', '5', '6'].map(seed => compare(seed, new Memory('one'), new Memory('two', 'forgets that it forgot'))));
  expect(all.flatMap(({ findings }) => findings).some(line => /^\S+ fact \w+: two has ".*"; asked for: nothing, as on one \(first seen after step \d+ of \d+: say again what was taken back/.test(line))).toBe(true);
}, 60_000);
const SEEDS = ['1', '2', '3', '4', '5', '6'];
test('an answer that stays open leaves only that request open', async () => {
  const all = await Promise.all(SEEDS.map(seed => compare(seed, new Memory('one', 'grows silent at a grade'), new Memory('two', 'drops facts'))));
  for (const { ended, findings } of all) { expect(ended).toBe(''); expect(findings.filter(line => / one has /.test(line))).toEqual([]); }
  expect(all.some(({ findings }) => findings.some(line => /^\S+ (fact|take|date) \w+: two has nothing; asked for: "/.test(line)))).toBe(true);
}, 60_000);
for (const refuses of ['refuses a take', 'refuses a fact']) test(`an engine that ${refuses} isn't asked to change it`, async () => {
  for (const seed of SEEDS) {
    const two = new Memory('two', refuses), { findings, apart } = await compare(seed, new Memory('one'), two);
    expect(two.strange).toEqual([]); expect(findings).toEqual([]); expect(apart.length).toBeGreaterThan(0);
  }
}, 60_000);
test('words that were never kept there can\'t come back', async () => {
  for (const seed of SEEDS) { const two = new Memory('two', 'refuses a fact the first time'); expect((await compare(seed, new Memory('one'), two)).findings).toEqual([]); expect(two.strange).toEqual([]); }
}, 60_000);
test('another engine is only named for what it showed after that step', async () => {
  const { findings } = await compare('1', new Memory('one', 'refuses to delete'), new Memory('two', 'only says that it deletes'));
  expect(findings.some(line => /^\S+ page: two has "there"; asked for: nothing \(/.test(line))).toBe(true); expect(findings.filter(line => /as on one/.test(line))).toEqual([]);
});
test('two engines that go wrong in opposite ways are told apart', async () => {
  const { findings } = await compare('1', new Memory('one', 'saves again and says that it refuses'), new Memory('two', 'only says that it saves again'));
  expect(findings.some(line => /^\S+ text: one has /.test(line))).toBe(true); expect(findings.some(line => /^\S+ text: two has /.test(line))).toBe(true);
});
test('an engine is read after every step, also after one that it leaves out', async () => {
  const one = new Memory('one'), two = new Memory('two', '', ['link']); await compare('1', one, two); expect([one.looks, two.looks]).toEqual([46, 46]);   // and once at the end
});
test('every step is counted once, for what became of it', async () => {
  const lines = [...(await compare('1', new Memory('one', 'grows silent at a grade'), new Memory('two', 'dies'))).counted, ...(await compare('1', new Memory('one', 'refuses to delete'), new Memory('two', '', ['link']))).counted];
  expect(lines[0]).toMatch(/^one: \d+ of 45 steps done, .*\d+ left open, \d+ left out$/); expect(lines[1]).toMatch(/^two: \d+ of 45 steps done, .*1 ended the program/);
  expect(lines[2]).toMatch(/ refused/); expect(lines[3]).toMatch(/^two: \d+ of 45 steps done, \d+ left out$/);
  for (const line of lines) expect([...line.replace(' of 45', '').matchAll(/\d+/g)].reduce((sum, [n]) => sum + Number(n), 0)).toBe(45);
});
test('a fact that was changed and then disappears is said twice', async () => {
  const { findings } = await compare('1', new Memory('one'), new Memory('two', 'changes a fact and then drops it')), of = (words: RegExp) => findings.flatMap(line => line.match(words)?.[1] ?? []);
  const changed = of(/^(\S+ fact \w+): two has ".* Or so\."; asked for: "/), gone = of(/^(\S+ fact \w+): two has nothing; asked for: "/); expect(gone.length).toBeGreaterThan(0); for (const one of gone) expect(changed).toContain(one);
});
test('when the program ends over a request, what was kept on that page before is still asked for', async () => {
  const all = await Promise.all(SEEDS.map(seed => compare(seed, new Memory('one'), new Memory('two', 'drops facts and dies at a link'))));
  expect(all.flatMap(({ findings }) => findings).some(line => /^\S+ (fact|take|date) \w+: two has nothing; asked for: ".*"/.test(line))).toBe(true);
}, 60_000);
for (const how of ['dies without a word', 'saves and dies']) test(`a request over which the program ended may have been done or not: ${how}`, async () => {
  for (const seed of SEEDS) { const { findings } = await compare(seed, new Memory('one'), new Memory('two', how)); expect(findings.length).toBe(1); expect(findings[0]).toMatch(/ two ended by itself: it said nothing/); }
}, 60_000);
test('but not half of it', async () => {
  // Another request, on another page, is open already.
  for (const seed of SEEDS) { const { findings } = await compare(seed, new Memory('one'), new Memory('two', 'saves half and dies')); expect(findings.some(line => /^\S+ (mood|tags|text): two has ".*"; asked for: "/.test(line))).toBe(true); }
}, 60_000);
/** Seeds in which a page with a link to it is deleted. */
const LINKED = Array.from({ length: 40 }, (_, i) => String(i + 1)).filter(seed => {
  const pages = new Map(); return plan({ random: rng(`same/${seed}`), seed }).some(step => { const linked = step.request.op === 'delete' && [...pages.values()].some((records: Map<string, string>) => [...records.keys()].some(name => name.startsWith('link ') && name.endsWith(` ${step.request.slug}`))); step.then(pages); return linked; });
}).slice(0, 4);
test('a deletion without a clear answer was done with its links or not at all', async () => {
  expect(LINKED.length).toBe(4); const said = (breaks: string) => Promise.all(LINKED.map(async seed => (await compare(seed, new Memory('one'), new Memory('two', breaks))).findings));
  const [whole, links, rest] = await Promise.all([said('never says that it deleted'), said('never says that it deleted only the links'), said('never says that it deleted all but the links')]);
  expect(whole.flat()).toEqual([]); for (const lines of links!) expect(lines.some(line => /^\S+ link \S+ \S+: two has nothing; asked for: "there"/.test(line))).toBe(true);
  expect(rest!.flat().some(line => /^\S+ link \S+ \S+: two has "there"; asked for: nothing/.test(line))).toBe(true);   // where the page with the link isn't deleted later, too
}, 60_000);
test('an engine that shows no link is not named for one', async () => {
  const all = await Promise.all(LINKED.map(seed => compare(seed, new Memory('one', 'never says that it deleted'), new Memory('two', 'refuses to delete and drops the links'))));
  const links = all.flatMap(({ findings }) => findings).filter(line => /^\S+ link \S+ \S+: two has nothing; asked for: "there"/.test(line)); expect(links.length).toBeGreaterThan(0); for (const line of links) expect(line).not.toMatch(/as on one/);
}, 60_000);
for (const how of ['never says that it edited', 'loses a document']) test(`a page that is closed for requests is in no later import either: ${how}`, async () => {
  for (const seed of ['4', '5', '6']) { const two = new Memory('two', how); await compare(seed, new Memory('one'), two); expect(two.strange).toEqual([]); }   // each of them imports a page again after that
}, 60_000);
test('what is wrong with a page is said even if the search for it fails', async () => {
  const { ended, findings } = await compare('1', new Memory('one'), new Memory('two', 'drops facts and fails at a search')); expect(ended).toMatch(/something else went wrong/); expect(findings.some(line => /^\S+ (fact|take|date) \w+: two has nothing/.test(line))).toBe(true);
});
test('something nobody asked for is said again when it comes back', async () => {
  const { findings } = await compare('1', new Memory('one'), new Memory('two', 'shows a fact now and then')); const pages = findings.flatMap(line => line.match(/^(\S+) fact zzz: two has "marker zzz"; asked for: nothing/)?.[1] ?? []); expect(pages.length).toBeGreaterThan(new Set(pages).size);
});
test('what was found stands when something else goes wrong later', async () => {
  const { ended, findings } = await compare('1', new Memory('one', 'fails at a grade'), new Memory('two', 'dies'));
  expect(ended).toMatch(/^the history ended early: Error: something else went wrong/); expect(findings.length).toBeGreaterThan(0);
  await expect(compare('1', new Memory('one', 'fails at a grade'), new Memory('two'))).rejects.toThrow(/^something else went wrong$/);
});
test('a history has 45 steps', () => { for (let seed = 1; seed <= 500; seed++) expect(plan({ random: rng(`same/${seed}`), seed: String(seed) }).length).toBe(45); });
