// The case `same` against engines that live in memory: one that keeps its word, and ones that break it in one way each.
import { afterAll, expect, setDefaultTimeout, spyOn, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Died, type Agent, type Reply } from './agent.ts';
import { plan, same } from './cases/same.ts';
import { Gbrain, HEADER, proper, type Answer, type Brain, type Skill, type State, type Tell } from './gbrain.ts';
import { DAY, VERDICT, type Kept } from './journal.ts';
import type { Shown } from './judge.ts';
import { rng, withoutAccents } from './text.ts';
import { NotTested, Trial } from './trial.ts';
setDefaultTimeout(30_000);   // on a busy machine

// Nothing here goes on by itself, so nobody has to wait for it.
const folder = mkdtempSync(join(tmpdir(), 'same-')), sleep = spyOn(Bun, 'sleep').mockImplementation(() => Promise.resolve()); afterAll(() => { sleep.mockRestore(); rmSync(folder, { recursive: true }); }); let runs = 0;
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
  constructor(readonly engine: string, readonly breaks = '', readonly can: readonly Skill[] = ['fact', 'take', 'grade', 'date', 'link', 'tag', 'header', 'import', 'cleanup']) { this.home = join(folder, `${engine}-${++runs}`); this.reader = new Gbrain('pglite', 'managed', '', this.home); }
  /** It is read as gbrain is, by the same code: one question after the other. `pageByPage`: all about one page at once, then the next one, as the Rust engine. */
  private readonly reader: Gbrain; protected readonly pageByPage: boolean = false;
  /** Before each of its answers, where something that was waiting may be done. */
  protected before(_next: string): void {}
  run() { return Promise.resolve({ code: 0, out: '', ms: 0, killed: false }); }
  agent(quiet = false) {
    const call = (tool: string, { slug = '' }: { slug?: string }) => { if (!quiet) this.before(`${tool} ${slug}`); if (this.breaks === 'drops facts and dies at a reading' && this.lostSome && tool === 'get_links') throw new Died('the program ended before it answered: '); const answer = this.answer(tool, slug); return Promise.resolve({ ok: !!answer, text: JSON.stringify(answer ?? { code: 'page_not_found' }) }); };
    return Promise.resolve({ close: () => Promise.resolve(), call } as unknown as Agent);
  }
  /** What it shows beside its pages although it isn't there. */
  protected more(): Shown[] { return []; }
  private answer(tool: string, slug: string): object | undefined {
    const doc = this.docs.get(slug), all = [...this.docs].flatMap(([page, { beside }]) => [...beside, ...this.breaks === 'shows a fact now and then' && this.looks % 7 < 2 ? [{ kind: 'fact' as const, text: 'marker zzz' }] : []].map(one => ({ ...one, page }))).concat(this.more());
    if (tool === 'recall') return { facts: all.filter(({ kind }) => kind === 'fact').map(({ text, page }, id) => ({ id, fact: text, entity_slug: page })) };
    if (tool === 'takes_list') return all.filter(({ kind }) => kind === 'take').map(({ text, page }) => { const grade = all.find(({ kind, as }) => kind === 'grade' && text.startsWith(as!.slice(VERDICT.length + 2))); return { page_slug: page, claim: text, resolved_quality: grade ? VERDICT : null, resolved_source: grade?.text ?? null }; });
    if (tool === 'get_timeline') return (doc?.beside ?? []).filter(({ kind }) => kind === 'date').map(({ text, as }) => ({ summary: text, date: as }));
    if (tool === 'get_links') return [...doc?.links ?? [], ...this.breaks === 'shows links twice' ? doc?.links ?? [] : []].map(link => link.split(' ') as [string, string]).filter(([kind, to]) => this.shows(slug, to, kind)).map(([link_type, to_slug]) => ({ link_type, to_slug }));
    if (!doc) return undefined; const [header] = doc.whole.match(HEADER)!, { title, type } = Bun.YAML.parse(header.slice(4, -4)) as { title: string; type: string }; return { title, type, revision: null, deleted_at: null, content: (this.can.includes('header') ? header : '') + proper(doc.whole) };
  }
  /** A link goes with the page it leads to. */
  protected shows(_from: string, to: string, _kind: string): boolean { return this.loose || this.docs.has(to); }
  async state(agent: Agent, slug: string, tell: Tell): Promise<State> { if (!this.pageByPage) return this.reader.state(agent, slug, tell); await this.wholePage(slug, tell); return this.reader.state(await this.agent(true), slug, () => {}); }
  /** All about one page in one answer. */
  private async wholePage(slug: string, tell: Tell): Promise<void> {
    this.before(`page ${slug}`); const beside: Shown[] = []; let all: Answer = {};
    await this.reader.told(await this.agent(true), [slug], answer => { beside.push(...(answer.beside ?? []).filter(one => one.page === slug)); all = { ...all, ...answer }; });
    tell(all.at!.values().next().value ? { ...all, beside, of: { page: slug, kinds: ['fact', 'take', 'grade', 'date'] } } : { at: all.at });
  }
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
    for (const file of docs) void this.write({} as Agent, file.slice(0, -3), readFileSync(join(from, file), 'utf8')); return this.breaks === 'imports and says that it refuses' ? no() : ok(); }
  search(_: Agent, word: string) { this.before('search'); if (this.breaks === 'drops facts and fails at a search' && this.lostSome) throw new Error('something else went wrong'); return Promise.resolve(this.breaks === 'finds nothing' ? [] : [...this.docs].filter(([, doc]) => doc.whole.includes(word)).map(([place, { whole }]) => ({ place, text: whole }))); }
  /** An export; the Rust engine lists its pages and then gives each. */
  async everything(tell: Tell) {
    this.before('everything'); if (!this.pageByPage) { tell({ pages: new Map([...this.docs].map(([place, { whole }]) => [place, { body: proper(whole), place: withoutAccents(place) }])), all: true }); return; }   // gbrain makes the name of a file plain
    const places = [...this.docs.keys()]; tell({ at: new Map(places.map(place => [place, { body: '', place, unread: true }])), all: true }); for (const place of places) await this.wholePage(place, tell);
  }
  async told(agent: Agent, slugs: readonly string[], tell: Tell): Promise<void> { this.looks++; if (!this.pageByPage) return this.reader.told(agent, slugs, tell); for (const slug of slugs) await this.wholePage(slug, tell); }
}
/** One request of the kind `what` gets no clear answer. It is done, or not yet; after some readings it is taken back, or done after all. */
class Unclear extends Memory {
  private then: { at: number; work(): void } | undefined; private once = false;
  constructor(engine: string, readonly what: 'write' | 'change' | 'keep' | 'forget' | 'link' | 'remove', readonly how: 'takes it back' | 'does it later', readonly after = 1) { super(engine); }
  private unclear(what: string, slug: string, work: () => Promise<Reply>): Promise<Reply> {
    if (this.once || what !== this.what) return work(); this.once = true; const at = this.looks + this.after;
    if (this.how === 'does it later') { this.then = { at, work: () => { void work(); } }; return no(true); }
    const old = this.docs.get(slug), before = old && { whole: old.whole, beside: [...old.beside], links: new Set(old.links) }; void work(); this.then = { at, work: () => { if (before) this.docs.set(slug, before); else this.docs.delete(slug); } }; return no(true);
  }
  override write(agent: Agent, slug: string, whole: string) { return this.unclear('write', slug, () => super.write(agent, slug, whole)); }
  override change(agent: Agent, slug: string, from: string, to: string) { return this.unclear('change', slug, () => super.change(agent, slug, from, to)); }
  override keep(kind: 'fact' | 'take' | 'date', slug: string, text: string) { return kind === 'fact' ? this.unclear('keep', slug, () => super.keep(kind, slug, text)) : super.keep(kind, slug, text); }
  override forget(agent: Agent, slug: string, text: string) { return this.unclear('forget', slug, () => super.forget(agent, slug, text)); }
  override link(agent: Agent, from: string, to: string, kind: string, there: boolean) { return this.unclear('link', from, () => super.link(agent, from, to, kind, there)); }
  override remove(agent: Agent, slug: string) { return this.unclear('remove', slug, () => super.remove(agent, slug)); }
  override told(agent: Agent, slugs: readonly string[], tell: Tell) { if (this.then && this.looks >= this.then.at) { this.then.work(); this.then = undefined; } return super.told(agent, slugs, tell); }
}
const compare = async (seed: string, ...brains: Memory[]) => {
  // The name decides the history, together with the seed: here it is the one of the command line. So each run has a folder of its own for its journals.
  const own = mkdtempSync(join(folder, 'run-')), trials = brains.map(brain => new Trial(brain as unknown as Brain, 'same', seed, own, { checkout: '' }, [])); let ended = '';
  try { await same(...trials); } catch (error) { if (!(error instanceof NotTested)) throw error; ended = error.message; } finally { for (const { journal } of trials) journal.close(); }
  return { ended, counted: trials[0]!.said.filter(line => line.includes(' steps acknowledged')), findings: trials.flatMap(({ findings }) => findings).map(({ slug, what, during }) => `${slug} ${what} (${during})`), apart: trials[0]!.apart };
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
test('a document that came in although its import was refused is said', async () => {
  for (const seed of SEEDS) { const { findings } = await compare(seed, new Memory('one'), new Memory('two', 'imports and says that it refuses')); expect([seed, findings.some(line => /^\S+ page: two has "there"; asked for: nothing \(first seen after step \d+ of \d+: import/.test(line))]).toEqual([seed, true]); }
});
test('an engine is read after every step, also after one that it leaves out', async () => {
  const one = new Memory('one'), two = new Memory('two', '', ['link']); await compare('1', one, two); expect([one.looks, two.looks]).toEqual([46, 46]);   // and once at the end
});
test('every step is counted once, for what became of it', async () => {
  const lines = [...(await compare('1', new Memory('one', 'grows silent at a grade'), new Memory('two', 'dies'))).counted, ...(await compare('1', new Memory('one', 'refuses to delete'), new Memory('two', '', ['link']))).counted];
  expect(lines[0]).toMatch(/^one: \d+ of 45 steps acknowledged, .*\d+ left open, \d+ left out$/); expect(lines[1]).toMatch(/^two: \d+ of 45 steps acknowledged, .*1 ended the program/);
  expect(lines[2]).toMatch(/ refused/); expect(lines[3]).toMatch(/^two: \d+ of 45 steps acknowledged, \d+ left out$/);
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
/** What is said when it is there in one reading and gone in a later one: what was asked for, and what there is instead. */
const BACK: Record<Unclear['what'], RegExp> = {
  write: /^\S+ page: two has nothing; asked for: "there"/, change: /^\S+ text: two has ".*"; asked for: ".*"/, keep: /^\S+ fact \w+: two has nothing; asked for: ".*"/,
  forget: /^\S+ fact \w+: two has ".*"; asked for: nothing/, link: /^\S+ link \S+ \S+: two has nothing; asked for: "there"/, remove: /^\S+ page: two has "there"; asked for: nothing/,
};
for (const what of Object.keys(BACK) as Unclear['what'][]) test(`what was seen of a request without a clear answer has to stay, and may still come as long as it wasn't seen: ${what}`, async () => {
  await Promise.all(SEEDS.map(async seed => {
    // The reading right after the request shows it, complete and correct. A later one shows what was there before. Nobody has touched the page since.
    const [back, ...late] = await Promise.all([new Unclear('two', what, 'takes it back'), new Unclear('two', what, 'does it later', 1), new Unclear('two', what, 'does it later', 3)].map(two => compare(seed, new Memory('one'), two)));
    expect(back!.ended).toBe(''); expect(back!.findings.some(line => BACK[what].test(line))).toBe(true); expect(back!.findings.filter(line => / one has /.test(line))).toEqual([]); for (const { findings } of late) expect(findings).toEqual([]);
  }));
}, 60_000);
/** It keeps its word, at its most confusing: any request may be refused, or get no clear answer and be done now, some answers later, also between two answers of one reading, or never. */
class Confusing extends Memory {
  private readonly random: () => number; private readonly later: { at: number; work(): unknown }[] = []; private inside = false; private answers = 0;
  constructor(engine: string, seed: string, protected override readonly pageByPage: boolean) { super(engine); this.random = rng(`confusing/${seed}`); }
  private unclear(work: () => Promise<Reply>, late = true, doubt = 1): Promise<Reply> {
    if (this.inside) return work(); const chance = 1 - doubt * this.random(), really = () => { this.inside = true; try { return work(); } finally { this.inside = false; } };
    if (chance < 0.8) return really(); if (chance < 0.84) return no(); if (chance < 0.89) { void really(); return no(true); }
    if (chance < 0.97 && late) this.later.push({ at: this.answers + this.random() * (this.random() < 0.5 ? 30 : 600), work: really }); return no(true);
  }
  /** What still waits when everything is read for the last time is done during that, or before one of the searches, or never. */
  protected override before() { this.answers++; for (const one of this.later.splice(0)) if (this.answers >= one.at || (this.looks > 45 && this.random() < 0.02)) one.work(); else this.later.push(one); }
  override write(agent: Agent, slug: string, whole: string) { return this.unclear(() => super.write(agent, slug, whole)); }
  override change(agent: Agent, slug: string, from: string, to: string) { return this.unclear(() => super.change(agent, slug, from, to)); }
  override keep(kind: 'fact' | 'take' | 'date', slug: string, text: string) { return this.unclear(() => super.keep(kind, slug, text)); }
  override grade(slug: string, take: Reply, why: string) { return this.unclear(() => super.grade(slug, take, why)); }
  override forget(agent: Agent, slug: string, text: string) { return this.unclear(() => super.forget(agent, slug, text)); }
  override link(agent: Agent, from: string, to: string, kind: string, there: boolean) { return this.unclear(() => super.link(agent, from, to, kind, there)); }
  override tag(agent: Agent, slug: string, tag: string) { return this.unclear(() => super.tag(agent, slug, tag)); }
  override remove(agent: Agent, slug: string) { return this.unclear(() => super.remove(agent, slug), true, 0.4); }   // only half of them are simply done: a deletion touches other pages too
  override bring(from: string) { return this.unclear(() => super.bring(from), false); }   // the folder is another one later
}
test('an engine that keeps its word is not accused, whatever it leaves unclear', async () => {
  const [first, last] = (process.env.SAME ?? '1-60').split('-').map(Number) as [number, number];
  for (let i = first; i <= last; i++) { const { ended, findings } = await compare(String(i), new Confusing('two', String(i), i % 2 === 0)); expect([i, ended, ...findings]).toEqual([i, '']); }
}, 600_000);
/** Seeds in which a page with a link to it is deleted, and the first such page. */
const GONE = new Map(Array.from({ length: 40 }, (_, i) => String(i + 1)).flatMap((seed): [string, string][] => {
  const pages = new Map<string, Map<string, string>>(), first = plan({ random: rng(`same/${seed}`), seed }).find(step => { const linked = step.request.op === 'delete' && [...pages.values()].some(records => [...records.keys()].some(name => name.startsWith('link ') && name.endsWith(` ${step.request.slug}`))); step.then(pages); return linked; });
  return first ? [[seed, first.request.slug]] : [];
})), LINKED = [...GONE.keys()].slice(0, 4);
/** It keeps its word. The deletion of `page` gets no clear answer, and is done between two answers of a later reading: when `when` says so of the one that comes next, by what was read before in the same look. */
class Late extends Memory {
  protected waits = false; private read: string[] = []; /** How often it answered since it was asked for that deletion. */ answers = 0; done = false;
  constructor(engine: string, private readonly page: string, private readonly when: (next: string, look: { read: readonly string[]; from: readonly string[]; last: boolean; looks: number; answers: number }) => boolean, protected override readonly pageByPage = false) { super(engine); }
  /** The pages with a link to that one. */
  private from(): string[] { return [...this.docs].filter(([, { links }]) => [...links].some(link => link.endsWith(` ${this.page}`))).map(([slug]) => slug); }
  override remove(agent: Agent, slug: string) { if (slug !== this.page) return super.remove(agent, slug); this.waits = true; return no(true); }
  protected override before(next: string) {
    if (!this.waits) return; if (!this.done && this.when(next, { read: this.read, from: this.from(), last: this.looks > 45, looks: this.looks, answers: this.answers })) { this.done = true; void super.remove({} as Agent, this.page); } this.answers++; this.read.push(next);
  }
  override told(agent: Agent, slugs: readonly string[], tell: Tell) { this.read = []; return super.told(agent, slugs, tell); }
}
/** Each was called a loss once, though every answer was right when it was given. */
const MOMENTS: Record<string, (page: string) => ConstructorParameters<typeof Late>[2]> = {
  'in the last reading, after a link to the page and before the page itself': page => (next, { read, from, last }) => last && next === `get_page ${page}` && from.some(one => read.includes(`get_links ${one}`)),
  'in the last reading, after the page and before a link to it': page => (next, { read, from, last }) => last && read.includes(`get_page ${page}`) && from.some(one => next === `get_links ${one}`),
  'between two answers about the page itself': page => (next, { read }) => next.endsWith(` ${page}`) && !!read.at(-1)?.endsWith(` ${page}`),
  'after the last reading and before the search': () => (next, { read }) => next === 'search' && read.includes('everything'),
};
/** It breaks its word, and only in the last reading: `first` of the two is gone there already when the other one, asked for after it, is still shown. The export after that has neither. `half`: of two links in one answer only one is. */
class Torn extends Late {
  private hidden = false; private half = ''; /** Whether both answers were given. */ torn = false;
  constructor(engine: string, private readonly goes: string, private readonly first: 'page' | 'link' | 'half', pageByPage: boolean) { super(engine, goes, (next, { looks }) => first === 'page' ? looks === 47 && next.endsWith(` ${goes}`) : next === 'everything', pageByPage); }
  protected override before(next: string) { if (this.hidden && this.looks === 47 && next.endsWith(` ${this.goes}`)) this.torn = true; super.before(next); }
  protected override shows(from: string, to: string, kind: string) {
    if (to !== this.goes || this.looks !== 47) return super.shows(from, to, kind); if (this.first === 'link') { this.hidden = true; return false; }
    if (this.first === 'half') { const link = `${from} ${kind}`; this.half ||= link; this.torn ||= this.half.startsWith(`${from} `) && this.half !== link; return this.half !== link; }
    this.torn ||= this.done; return true;
  }
}
for (const first of ['page', 'link'] as const) test(`two answers of the last reading that no order explains are said: the ${first} is gone, and ${first === 'page' ? 'a link to it' : 'the page it leads to'} is still there after that`, async () => {
  let happened = 0; for (const [seed, page] of GONE) for (const pageByPage of [false, true]) {
    const two = new Torn('two', page, first, pageByPage), { findings } = await compare(seed, new Memory('one'), two), words = `${first === 'page' ? ` ${page}` : `${page} page`}: two has "there"; asked for: nothing`;
    if (two.torn) { happened++; expect([seed, findings.some(line => line.includes(words))]).toEqual([seed, true]); } else expect([seed, ...findings]).toEqual([seed]);   // there the answers came in the other order
  } expect(happened).toBeGreaterThan(0);
});
/** The same, and it ends before it says anything more of that page. */
class Halved extends Torn { protected override before(next: string) { super.before(next); if (this.torn && next.startsWith('get_page')) throw new Died('the program ended before it answered: '); } }
for (const ends of [false, true]) test(`one answer that lacks one link to a page and shows another is said, for a deletion takes both${ends ? ': also when the program ends right after it' : ''}`, async () => {
  for (const [seed, page] of Object.entries({ 62: 'projects/north-shed', 75: 'trips/lake', 294: 'people/bob-example' })) for (const pageByPage of ends ? [false] : [false, true]) {
    const two = new (ends ? Halved : Torn)('two', page, 'half', pageByPage), { ended, findings } = await compare(seed, new Memory('one'), two);
    expect([seed, two.torn, findings.some(line => line.includes(` ${page}: two has nothing; asked for: "there"`))]).toEqual([seed, true, true]); expect(ended !== '').toBe(ends);
  }
});
/** The first edit of a page with a fact gets no clear answer; `does` says whether it is done. In the next reading that isn't about that page, the list of all facts lacks its facts, once. */
class Omitting extends Memory {
  private page = ''; private kept?: Doc['beside']; private hides = false; omitted = '';
  constructor(engine: string, private readonly does: boolean) { super(engine); }
  override change(agent: Agent, slug: string, from: string, to: string) { if (this.page || !this.docs.get(slug)?.beside.some(({ kind }) => kind === 'fact')) return super.change(agent, slug, from, to); this.page = slug; if (this.does) void super.change(agent, slug, from, to); return no(true); }
  override told(agent: Agent, slugs: readonly string[], tell: Tell) { this.hides = !!this.page && !this.omitted && !slugs.includes(this.page); return super.told(agent, slugs, tell); }
  protected override before(next: string) {
    const doc = this.docs.get(this.page); if (this.kept) { doc!.beside = this.kept; this.kept = undefined; }
    if (this.hides && next === 'recall ') { this.hides = false; this.omitted = this.page; this.kept = doc!.beside; doc!.beside = doc!.beside.filter(({ kind }) => kind !== 'fact'); }
  }
}
for (const does of [true, false]) test(`a fact that is missing once in the list of all of them is said, also while an edit of its page is open that keeps it either way: ${does ? 'it is done' : 'it never is'}`, async () => {
  let happened = 0; for (let seed = 1; seed <= 20; seed++) {
    const two = new Omitting('two', does), { findings } = await compare(String(seed), new Memory('one'), two); if (!two.omitted) continue; happened++; expect([seed, findings.length > 0]).toEqual([seed, true]);
    for (const line of findings) expect(line).toMatch(new RegExp(`^${two.omitted} fact \\w+: two has nothing; asked for: "`));
  } expect(happened).toBeGreaterThan(0);
});
/** Every reading of the history is right. The very last one, which is the one before the last searches, lacks the links, has another type, or has pages that no agent gets. */
class Afterwards extends Memory {
  protected override readonly pageByPage = true; private over = false;
  constructor(engine: string, private readonly what: 'link' | 'type' | 'page' | 'title' | 'mood' | 'tags' | Kept) { super(engine); }
  protected override shows(from: string, to: string, kind: string) { return !(this.over && this.what === 'link') && super.shows(from, to, kind); }
  override everything(tell: Tell) {
    this.over = true; for (const doc of this.docs.values()) { doc.whole = doc.whole.replace(new RegExp(`^${this.what}: .*$`, 'm'), `${this.what}: ${this.what === 'tags' ? '[other]' : 'other'}`); doc.beside = doc.beside.filter(({ kind }) => kind !== this.what); }
    return super.everything(this.what === 'page' ? ({ at, ...rest }) => tell({ ...rest, at: new Map([...at!].map(([place, page]) => [place, page && { ...page, hidden: !page.unread }])) }) : tell);
  }
}
for (const what of ['link', 'type', 'page', 'title', 'mood', 'tags', 'fact', 'take', 'grade', 'date'] as const) test(`the very last reading is compared as every other: a ${what}`, async () => {
  const findings = (await Promise.all(SEEDS.map(seed => compare(seed, new Memory('one'), new Afterwards('two', what))))).flatMap(({ findings }) => findings).filter(line => what !== 'take' || !/^\S+ grade /.test(line));   // a grade is shown with its take
  expect(findings.length).toBeGreaterThan(0); for (const line of findings) expect(line).toMatch(new RegExp(`^\\S+ ${what}( \\S+)*: two has .* \\(first seen after step 45 of 45`));
});
/** Every reading is right. The export at the end writes one page, with its title and its text, under another file name, or lacks it, or has a page that nobody saved, or no search after it finds anything. */
class Misplaced extends Memory {
  private over = false; constructor(engine: string, private readonly what: 'name' | 'page' | 'no page' | 'search') { super(engine); }
  override everything(tell: Tell) {
    this.over = true; const [first] = this.docs.keys() as Iterable<string>; return super.everything(({ pages, ...rest }) => {
      const all = new Map(pages), page = all.get(first!)!; if (this.what === 'name') all.set(first!, { ...page, place: 'wrong/file' }); if (this.what === 'no page') all.delete(first!); if (this.what === 'page') all.set('notes/more', { body: 'More.', place: 'notes/more' }); tell({ ...rest, pages: all });
    });
  }
  override search(agent: Agent, word: string) { return this.over && this.what === 'search' ? Promise.resolve([]) : super.search(agent, word); }
}
for (const [what, words, all] of [['name', / name: two has "wrong\/file"; asked for: "/, false], ['page', /^notes\/more page: two has "there"; asked for: nothing/, false], ['no page', / page: two has nothing; asked for: "there"/, false], ['search', / search: two has "doesn't find it"/, true]] as const) test(`what only the end of a history shows is said: a ${what}`, async () => {
  for (const seed of SEEDS) { const { findings } = await compare(seed, new Memory('one'), new Misplaced('two', what)); expect([seed, all ? findings.length > 5 : findings.length === 1]).toEqual([seed, true]); for (const line of findings) { expect(line).toMatch(words); expect(line).toContain('(first seen after step 45 of 45'); } }
});
/** The first fact beside a page gets no clear answer; `does`: it is done all the same. The page isn't deleted. Every reading is right, and at the end no search finds that page. */
class Unfound extends Memory {
  page = ''; private over = false; constructor(engine: string, private readonly does: boolean) { super(engine); }
  override keep(kind: 'fact' | 'take' | 'date', slug: string, text: string) { if (this.page || kind !== 'fact') return super.keep(kind, slug, text); this.page = slug; if (this.does) void super.keep(kind, slug, text); return no(true); }
  override remove(agent: Agent, slug: string) { return slug === this.page ? no() : super.remove(agent, slug); }
  override everything(tell: Tell) { this.over = true; return super.everything(tell); }
  override async search(agent: Agent, word: string) { return (await super.search(agent, word)).filter(({ place }) => !this.over || place !== this.page); }
}
for (const does of [true, false]) test(`a page beside which a fact got no clear answer is looked for all the same, for its text is known: the fact ${does ? 'is' : "isn't"} there`, async () => {
  for (const seed of SEEDS) { const two = new Unfound('two', does), { findings } = await compare(seed, new Memory('one'), two); expect([seed, ...findings]).toEqual([seed, expect.stringMatching(new RegExp(`^${two.page} search: two has "doesn't find it"; asked for: "finds it"(, as on one)? \\(first seen after step 45 of 45`))]); }   // with one seed the other engine has deleted it
});
test("a page that can't be read before a change ends the history: the change isn't asked for", async () => {
  for (const seed of SEEDS) {
    const two = new Memory('two'), state = two.state.bind(two); let asked = ''; two.state = async (agent, slug, tell) => two.docs.has(slug) ? { live: false, unclear: 'storage error' } : state(agent, slug, tell);
    for (const name of ['write', 'change', 'remove'] as const) { const as = two[name].bind(two) as (...args: unknown[]) => Promise<Reply>; two[name] = ((agent: Agent, slug: string, ...rest: unknown[]) => { if (two.docs.has(slug)) asked = slug; return as(agent, slug, ...rest); }) as never; }
    await expect(compare(seed, new Memory('one'), two)).rejects.toThrow(/^can't read \S+: storage error$/); expect(asked).toBe('');
  }
});
/** Seeds in which a page is deleted that has nothing beside it and no link to or from it, and the first such page. */
const BARE = Array.from({ length: 60 }, (_, i) => String(i + 1)).flatMap((seed): [string, string][] => {
  const pages = new Map<string, Map<string, string>>(), first = plan({ random: rng(`same/${seed}`), seed }).find(step => { const { op, slug } = step.request, bare = op === 'delete' && [...pages].every(([page, records]) => [...records.keys()].every(name => !(page === slug ? name.includes(' ') : name.endsWith(` ${slug}`)))); step.then(pages); return bare; });
  return first ? [[seed, first.request.slug]] : [];
}).slice(0, 6);
/** The deletion of `page` gets no clear answer, and is never done. At the end the list still has the page, an agent hears that it isn't there, and the command line shows it. */
class Veiled extends Memory {
  protected override readonly pageByPage = true; constructor(engine: string, private readonly page: string, private readonly veils: boolean) { super(engine); }
  override remove(agent: Agent, slug: string) { return slug === this.page ? no(true) : super.remove(agent, slug); }
  override everything(tell: Tell) { return super.everything(({ at, ...rest }) => tell({ ...rest, at: new Map([...at!].map(([place, page]) => [place, page && place === this.page && !page.unread ? { ...page, hidden: this.veils } : page])) })); }
}
test('a page that the command line shows and no agent gets is said, also while its deletion is open', async () => {
  expect(BARE.length).toBe(6); for (const [seed, page] of BARE) for (const veils of [true, false]) expect([seed, ...(await compare(seed, new Memory('one'), new Veiled('two', page, veils))).findings]).toEqual([seed, ...veils ? [expect.stringContaining(`${page} page: two has "there, and no agent gets it"; asked for: "there"`)] : []]);
});
/** The first save of a page gets no clear answer. It is done, with one character changed. */
class Slipped extends Memory {
  page = ''; override write(agent: Agent, slug: string, whole: string) { if (this.page || this.docs.size !== 3) return super.write(agent, slug, whole); this.page = slug; void super.write(agent, slug, whole.replace(/\.(\s*)$/, '!$1')); return no(true); }
}
test('a page that may have been saved, and is there with another character: its text is wrong, not that it is there', async () => {
  for (const seed of SEEDS) { const two = new Slipped('two'), { findings } = await compare(seed, new Memory('one'), two); expect([seed, ...findings]).toEqual([seed, expect.stringMatching(new RegExp(`^${two.page} text: two has `))]); }
});
/** It shows a fact that nobody told it, but only when a page is read right before a change. gbrain isn't asked for facts then, the Rust engine gives them all the same. */
class Sudden extends Memory {
  protected override readonly pageByPage = true; private reading = '';
  override async state(agent: Agent, slug: string, tell: Tell) { this.reading = slug; try { return await super.state(agent, slug, tell); } finally { this.reading = ''; } }
  protected override more(): Shown[] { return this.reading ? [{ kind: 'fact', page: this.reading, text: 'marker zzz' }] : []; }
}
test('an engine that was not asked is not named as one that shows it right', async () => {
  const { findings } = await compare('1', new Memory('one'), new Sudden('two')); expect(findings.length).toBeGreaterThan(0); for (const line of findings) expect(line).toMatch(/^\S+ fact zzz: two has "marker zzz"; asked for: nothing \(first seen right before step/);
});
test('an engine that leaves more than ten requests open can\'t be compared', async () => {
  const ends = new Set<string>(); for (let seed = 1; seed <= 20; seed++) { const two = new Memory('two'); two.write = two.bring = () => no(true); const { ended, findings } = await compare(String(seed), new Memory('one'), two); ends.add(ended); expect(findings).toEqual([]); }
  expect([...ends].sort()).toEqual(['', 'two left more than ten requests without a clear answer']);   // not every history names so many pages
});
/** Seeds in which a page is deleted while another one has a link to it, and that other one is deleted later: the other one, and the first. */
const BOTH = { 4: ['ideas/two-boats', 'meetings/2026-12-01'], 99: ['notes/harbor', 'notes/caf\u00e9'], 136: ['notes/budget', 'people/alice-example'], 165: ['plans/spring', 'people/alice-example'], 198: ['companies/acme-example', 'meetings/2026-12-01'] } as const;
/** The deletion of `page` gets no clear answer, and is done in the next reading, after the question for its links and before the one for the page itself. `returns`: that answer shows a link to `gone` once more, a page that was deleted long before. */
class Returning extends Late {
  returned = false;
  constructor(engine: string, private readonly source: string, private readonly gone: string, private readonly returns: boolean) { super(engine, source, (next, { read }) => next === `get_page ${source}` && read.includes(`get_links ${source}`)); }
  protected override shows(from: string, to: string, kind: string) { return super.shows(from, to, kind) || (this.returns && this.waits && !this.done && from === this.source && to === this.gone && (this.returned = true)); }
}
test('a link that is shown once more after the page it leads to was gone is said, also when the page that has it is deleted before it is read itself', async () => {
  for (const [seed, [page, gone]] of Object.entries(BOTH)) for (const returns of [true, false]) {
    const two = new Returning('two', page, gone, returns), { findings } = await compare(seed, new Memory('one'), two), words = new RegExp(`^${page} link \\S+ ${gone}: two has "there"; asked for: nothing`);
    expect([seed, two.done, two.returned]).toEqual([seed, true, returns]); expect([seed, returns, findings.filter(line => words.test(line)).length, findings.filter(line => !words.test(line))]).toEqual([seed, returns, returns ? 1 : 0, []]);
  }
});
/** Seeds in which a fact beside a page is taken back, and the page is deleted later; that page. */
const TAKEN = { 4: 'meetings/2026-12-01', 9: 'notes/caf\u00e9', 10: 'notes/harbor', 17: 'notes/budget', 18: 'notes/budget' };
/** The deletion of `page` gets no clear answer, and is done right before the page is read the next time. The fact that was taken back there is in the list of all facts once more: in that reading, before the page goes, or in every one after that. */
class Recalled extends Late {
  private text = ''; shown = false;
  constructor(engine: string, private readonly source: string, private readonly returns: 'before' | 'after' | 'never') { super(engine, source, next => next === `get_page ${source}`); }
  override forget(agent: Agent, slug: string, text: string) { if (slug === this.source) this.text = text; return super.forget(agent, slug, text); }
  protected override more(): Shown[] { if (!this.waits || this.done !== (this.returns === 'after') || this.returns === 'never') return []; this.shown = true; return [{ kind: 'fact', page: this.source, text: this.text }]; }
}
for (const returns of ['before', 'after', 'never'] as const) test(`a fact that was taken back and is shown once more beside a page that is being deleted: ${returns} the page goes`, async () => {
  for (const [seed, page] of Object.entries(TAKEN)) {
    const two = new Recalled('two', page, returns), { findings } = await compare(seed, new Memory('one'), two), words = new RegExp(`^${page} fact \\w+: two has ".*"; asked for: nothing`);
    expect([seed, two.done, two.shown]).toEqual([seed, true, returns !== 'never']); expect([seed, findings.filter(line => words.test(line)).length, findings.filter(line => !words.test(line))]).toEqual([seed, returns === 'never' ? 0 : 1, []]);
  }
});
test('a line that is missing in the list of all of them is said, also when the program ends before the page itself is read', async () => {
  const { ended, findings } = await compare('1', new Memory('one'), new Memory('two', 'drops facts and dies at a reading')); expect(ended).toMatch(/^the history ended early/); expect(findings.length).toBeGreaterThan(0);
  for (const line of findings) expect(line).toMatch(/^\S+ (fact|take|grade) \w+: two has nothing; asked for: "/);
});
for (const [moment, when] of Object.entries(MOMENTS)) test(`a deletion without a clear answer may be done at any moment: ${moment}`, async () => {
  let happened = 0; for (const [seed, page] of GONE) { const two = new Late('two', page, when(page)), { findings } = await compare(seed, new Memory('one'), two); expect([seed, ...findings]).toEqual([seed]); if (two.done) happened++; } expect(happened).toBeGreaterThan(0);
});
test('a deletion without a clear answer may be done at any moment: before each answer that comes after it', async () => {
  for (const seed of LINKED.slice(0, Number(process.env.MOMENTS ?? 1))) for (const pageByPage of [false, true]) for (let at = 0, all = 1; at < all; at++) {
    const two = new Late('two', GONE.get(seed)!, (_, { answers }) => answers === at, pageByPage), { ended, findings } = await compare(seed, two); expect([seed, pageByPage, at, ended, ...findings]).toEqual([seed, pageByPage, at, '']); all = two.answers;
  }
}, 600_000);
/**
 * No request for a link to `page` gets a clear answer, and nor does the deletion of `page`, which isn't done. `made`: the link is there, is missing in one
 * reading after that all the same, and is back in the next. Otherwise it was never made, and one that was to be taken away is gone.
 */
class Flickering extends Memory {
  missing = -1; private readonly linked = new Set<string>();
  constructor(engine: string, private readonly page: string, private readonly made = true) { super(engine); }
  override link(agent: Agent, from: string, to: string, kind: string, there: boolean) { if (to !== this.page) return super.link(agent, from, to, kind, there); if (this.made || !there) void super.link(agent, from, to, kind, there); if (this.made) this.linked.add(from); return no(true); }
  override remove(agent: Agent, slug: string) { if (slug !== this.page) return super.remove(agent, slug); this.missing = this.looks + 1; return no(true); }
  protected override shows(from: string, to: string, kind: string) { return super.shows(from, to, kind) && !(to === this.page && this.linked.has(from) && this.looks === this.missing); }
}
test('a link that may never have been made, or that was to be taken away, says nothing about the page it leads to when it is missing', async () => {
  for (const [seed, page] of GONE) expect([seed, ...(await compare(seed, new Memory('one'), new Flickering('two', page, false))).findings]).toEqual([seed]);
});
test('a link that only a reading confirmed can\'t disappear and return, as if the page it leads to had been deleted and had not', async () => {
  for (const seed of LINKED) { const { findings } = await compare(seed, new Memory('one'), new Flickering('two', GONE.get(seed)!)); expect(findings.some(line => /^\S+ (link \S+ \S+|page): two has "there"; asked for: nothing/.test(line))).toBe(true); expect(findings.filter(line => / one has /.test(line))).toEqual([]); }
});
/** Seeds in which a link is made, is to be taken away again, and then the page it leads to is deleted; that page. */
const TWICE = { 9: 'meetings/2026-12-01', 31: 'notes/\u0627\u062c\u062a\u0645\u0627\u0639', 170: 'companies/acme-example', 245: 'notes/harbor', 762: 'projects/north-shed' };
/**
 * A link to `page` is made, and that is acknowledged. Taking it away gets no clear answer, and nor does the deletion of the page. `after`: how many answers later each
 * of the two is done. Without it neither ever is, and all the same the link is missing in the reading before the last. In the last one it is back.
 */
class Removals extends Memory {
  readonly asked: string[] = []; answers = 0; private link_ = '';
  constructor(engine: string, private readonly page: string, private readonly after?: { unlink: number; delete: number }) { super(engine); }
  override link(agent: Agent, from: string, to: string, kind: string, there: boolean) { if (to !== this.page || there) return super.link(agent, from, to, kind, there); this.asked.push('unlink'); this.link_ = `${from} ${kind}`; return no(true); }
  override remove(agent: Agent, slug: string) { if (slug !== this.page) return super.remove(agent, slug); this.asked.push('delete'); return no(true); }
  protected override before() {
    if (this.asked.length < 2) return; const [from, kind] = this.link_.split(' ') as [string, string];
    if (this.answers === this.after?.unlink) void super.link({} as Agent, from, this.page, kind, false); if (this.answers === this.after?.delete) void super.remove({} as Agent, this.page); this.answers++;
  }
  protected override shows(from: string, to: string, kind: string) { return super.shows(from, to, kind) && !(!this.after && this.looks === 46 && to === this.page && this.link_ === `${from} ${kind}`); }
}
test('a link that two open requests may have taken away can\'t return: either of them is for good', async () => {
  for (const [seed, page] of Object.entries(TWICE)) {
    const two = new Removals('two', page), { findings } = await compare(seed, new Memory('one'), two); expect([seed, ...two.asked]).toEqual([seed, 'unlink', 'delete']);
    expect([seed, findings.filter(line => new RegExp(`^\\S+ link \\S+ ${page}: two has "there"; asked for: nothing`).test(line)).length]).toEqual([seed, 1]); expect(findings.filter(line => / one has /.test(line))).toEqual([]);
  }
});
test('two open requests that take the same link away may be done at any moment, in either order, or one of them never', async () => {
  for (const [seed, page] of Object.entries(TWICE)) for (let at = 0, all = 1; at < all; at++) for (const [unlink, remove] of [[at, all - at], [all - at, at], [at, at], [at, -1], [-1, at]] as const) {
    const two = new Removals('two', page, { unlink, delete: remove }), { ended, findings } = await compare(seed, two); expect([seed, unlink, remove, ended, ...findings]).toEqual([seed, unlink, remove, '']); all = Math.min(two.answers, Number(process.env.MOMENTS ?? 1) * 40);
  }
}, 600_000);
test('a deletion without a clear answer was done with its links or not at all', async () => {
  expect(LINKED.length).toBe(4); const said = (breaks: string) => Promise.all(LINKED.map(async seed => (await compare(seed, new Memory('one'), new Memory('two', breaks))).findings));
  const [whole, links, rest] = await Promise.all([said('never says that it deleted'), said('never says that it deleted only the links'), said('never says that it deleted all but the links')]);
  expect(whole.flat()).toEqual([]); for (const lines of links!) expect(lines.some(line => /^\S+ page: two has "there"; asked for: nothing/.test(line))).toBe(true);   // the links that are gone say that it was done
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
