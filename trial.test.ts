// An agent at work on a brain in memory. What a reading showed is known from then on: each test here is a history that a judge without memory lets pass, or one that it must not call a loss.
import { afterAll, expect, mock, setDefaultTimeout, spyOn, test } from 'bun:test';
import * as fs from 'node:fs';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Died, type Agent, type Reply } from './agent.ts';
import { fullDisk, signOf } from './cases/full-disk.ts';
import { kill } from './cases/kill.ts';
import { move } from './cases/move.ts';
import { revert } from './cases/revert.ts';
import { threeWriters } from './cases/three-writers.ts';
import { twice } from './cases/twice.ts';
import { Database, type Brain, type Skill, type State, type Tell } from './gbrain.ts';
import { keepsake, Worker } from './history.ts';
import type { Entry } from './journal.ts';
import { judge, type Page, type Shown } from './judge.ts';
import { body, line, rng } from './text.ts';
import { NotTested, Trial, type Look } from './trial.ts';
setDefaultTimeout(30_000);   // on a busy machine

const root = mkdtempSync(join(tmpdir(), 'trial-')), agent = { close: () => Promise.resolve() } as Agent; let made = 0; const running = new Set<Trial>(), end = (trial: Trial) => { running.delete(trial); trial.journal.close(); };
afterAll(() => { for (const trial of running) end(trial); rmSync(root, { recursive: true, force: true }); });
const done: Reply = { ok: true, text: '' }, open: Reply = { ok: false, text: 'not yet', undecided: true };
/** It never asks for a version, as the Rust engines. `loses`: which request it only says that it did. */
class Memory {
  readonly engine = 'rust'; readonly kind = 'managed'; readonly reusesNames = true; readonly pages = new Map<string, string>(); /** Without a page: beside every one. */ facts: (Omit<Shown, 'page'> & { page?: string })[] = []; private asked = 0;
  constructor(readonly home: string, private readonly loses = 0, readonly can: readonly Skill[] = []) {}
  agent() { return Promise.resolve(agent); }
  state(_: Agent, slug: string, tell: Tell): Promise<State> { const body = this.pages.get(slug), live = body !== undefined; tell({ at: new Map([[slug, live ? { body, place: slug } : undefined]]) }); return Promise.resolve({ live }); }
  save(_: Agent, slug: string, text: string): Promise<Reply> { if (++this.asked !== this.loses) this.pages.set(slug, text); return Promise.resolve(done); }
  remove(_: Agent, slug: string): Promise<Reply> { if (++this.asked !== this.loses) this.pages.delete(slug); return Promise.resolve(done); }
  /** It makes the page when it isn't there. */
  keep(kind: 'fact', slug: string, text: string): Promise<Reply> { if (!this.pages.has(slug)) this.pages.set(slug, 'A page that gbrain made by itself.'); this.facts.push({ kind, text, page: slug }); return Promise.resolve(done); }
  forget(_: Agent, __: string, text: string): Promise<Reply> { this.facts = this.facts.filter(one => one.text !== text); return Promise.resolve(done); }
  async read(_: Agent, slug: string, tell: Tell) { tell({ beside: this.facts.filter(({ page = slug }) => page === slug).map(one => ({ ...one, page: slug })), of: { page: slug, kinds: ['fact'] } }); }
  search(_: Agent, word: string) { return Promise.resolve([...this.pages].filter(([, text]) => text.includes(word)).map(([place, text]) => ({ place, text }))); }
  /** What it has in one go. */
  all(): Map<string, Page> { return new Map([...this.pages].map(([place, body]) => [place, { body, place }])); }
  async everything(tell: Tell) { tell({ pages: this.all(), all: true }); }
}
const start = (loses = 0, can: readonly Skill[] = []) => {
  const brain = new Memory(root, loses, can), trial = new Trial(brain as unknown as Brain, `trial-${++made}`, '1', root, { checkout: '' }, []), { journal, seed } = trial; running.add(trial);
  const send = (rev: number | null, more: Partial<Entry> = {}) => journal.sent({ op: rev === null ? 'delete' : 'save', slug: 'a', rev, ...more }), ok = (entry: Entry, made?: string) => journal.answered(entry, 'ok', undefined, made);
  /** The page is now as this revision left it, or as no revision did, or gone. */
  const is = (rev: number | string | null) => { if (rev === null) brain.pages.delete('a'); else brain.pages.set('a', typeof rev === 'string' ? rev : body(seed, 'a', rev)); };
  /** What is said for the first time when the page is read again. */
  const said = async (work: () => Promise<unknown>) => { const before = trial.findings.length; await work(); return trial.findings.slice(before).map(({ check, what }) => `${check}: ${what}`); };
  return { brain, trial, journal, send, ok, is, said, read: (during = 'read') => said(() => trial.glance(agent, 'a', during)), look: () => said(() => trial.look('at the end')) };
};
const STEPS = 40, work = async (loses: number) => {
  const { trial } = start(loses); await new Worker(trial, ['a', 'b', 'c'], 0, rng('the same work each time')).steps(agent, STEPS); return trial;
};
test('a brain that keeps its word is never said to have lost something', async () => { const trial = await work(0); await trial.look('at the end'); expect(trial.findings).toEqual([]); });
test('one lost request in forty is seen, whichever it is, also when a later one covers it', async () => {
  const covered: number[] = []; for (let lost = 1; lost <= STEPS; lost++) {
    const trial = await work(lost), [one] = trial.findings; expect(one?.during).toMatch(/^read again right after (revision \d+ was saved|it was deleted)$/); expect(one?.what).toMatch(/^(lost|is at revision|came back)/);
    // What a comparison at the end finds by itself: only that one reading, and nothing remembered.
    await trial.look('at the end'); const { entries, readings } = trial.journal; if (!judge({ entries, readings: readings.filter(({ during }) => during === 'at the end') }).length) covered.push(lost);
  }
  expect(covered.length).toBeGreaterThan(STEPS / 2); expect(covered).not.toContain(STEPS);   // nothing covers the last one
});
test('a page that is read while a save of it goes on may be as before or as asked, and nothing else', async () => {
  for (const [now, expected] of [[1, []], [2, []], [null, ['kept: lost: should be revision 1 or revision 2']], ['Half', ['whole: a text nobody wrote, from character 0 on "Half": should be revision 1 or revision 2']]] as const) {
    const { send, ok, is, read } = start(); ok(send(1)); send(2); is(now); expect(await read()).toEqual([...expected]);
  }
});
test('of two saves at the same moment the one that a reading showed has won: the other can\'t come back', async () => {
  for (const how of ['read', 'look'] as const) { const { send, ok, is, read, [how]: again } = start(), a = send(1), b = send(2); ok(a); ok(b); is(2); expect(await read()).toEqual([]); is(1); expect(await again()).toEqual(['kept: is at revision 1: should be revision 2']); }
});
test('a save that was done while the page was being read may have come after what the reading showed', async () => {
  const { brain, send, ok, is, read } = start(), a = send(1), b = send(2); ok(b); is(2);
  const state = brain.state.bind(brain); brain.state = (agent, slug, tell) => state(agent, slug, answer => { ok(a); tell(answer); }); expect(await read()).toEqual([]);
  brain.state = state; is(1); expect(await read()).toEqual([]); is(2); expect(await read()).toEqual(['kept: is at revision 2: should be revision 1']);   // now it is known that the first came last
});
test('two readings at the same moment that no order of the saves explains are said, also when another save covers them', async () => {
  // Each agent reads the page as soon as its own save is acknowledged. The first reading is still going on when the second one begins.
  const both = async (first: number, second: number) => {
    const { brain, send, ok, is, read } = start(), a = send(1), b = send(2), state = brain.state.bind(brain), answer: (() => void)[] = [];
    brain.state = (...args) => new Promise(resolve => { answer.push(() => resolve(state(...args))); });
    ok(a); const one = read('the first agent reads'); ok(b); const other = read('the second agent reads'); is(first); answer[0]!(); const said = [await one]; is(second); answer[1]!(); said.push(await other);
    brain.state = state; ok(send(3)); is(3); said.push(await read()); return said;
  };
  expect(await both(2, 1)).toEqual([[], ['kept: is at revision 1: should be revision 2'], []]);   // the first shows that 2 came after 1, and 2 was done before the second began
  for (const [first, second] of [[1, 1], [1, 2], [2, 2]] as const) expect(await both(first, second)).toEqual([[], [], []]);
});
test('two readings of a restored backup are held against each other, and the brain it was made of has nothing to do with them', async () => {
  const { trial, journal, send, ok, is, said, look } = start(), copy = new Memory(join(root, 'restored')), text = (rev: number) => body(trial.seed, 'a', rev); ok(send(1)); send(2); is(1);
  const restored = { brain: copy as unknown as Brain, journal: journal.copy() }; copy.pages.set('a', text(1)); expect(await said(() => trial.look('restored', restored))).toEqual([]);
  copy.pages.set('a', text(2)); expect(await said(() => trial.look('restored, a moment later', restored))).toEqual([]);   // it came late
  copy.pages.set('a', text(1)); expect(await said(() => trial.search(restored))).toEqual(['kept: is at revision 1: should be revision 2']);
  expect(await look()).toEqual([]); is(2); expect(await look()).toEqual([]); is(1); expect(await look()).toEqual(['kept: is at revision 1: should be revision 2']);
});
/** A brain that can be moved. Once it was, its first save of a new page gets no clear answer: gbrain doesn't show the page, and the database has it. */
class Moved extends Memory {
  readonly env: Record<string, string> = {}; private moved = false; late?: { slug: string; text: string };
  constructor(home: string) { super(home, 0, ['fact']); }
  run([, how]: string[]) { this.moved ||= how === '--resume'; return Promise.resolve({ code: 0, out: '"plan_hash": "x"', ms: 0, killed: how !== '--resume' }); }
  override save(agent: Agent, slug: string, text: string) { if (!this.moved || this.late || this.pages.has(slug)) return super.save(agent, slug, text); this.late = { slug, text }; return Promise.resolve(open); }
}
test('after a move, a page that only the database itself showed has to stay for gbrain too', async () => {
  const create = spyOn(Database.prototype, 'create').mockResolvedValue(), pages = spyOn(Database.prototype, 'pages'); let seen = 0;
  try {
    for (let seed = 1; seed <= 12; seed++) {
      const brain = new Moved(join(root, `moved-${seed}`)), trial = new Trial(brain as unknown as Brain, 'move', String(seed), root, { checkout: '', postgres: 'postgres://example.invalid/x' }, []); running.add(trial);
      pages.mockImplementation(async tell => tell({ pages: new Map([...brain.all(), ...(brain.late ? [[brain.late.slug, { body: brain.late.text, place: brain.late.slug }] as const] : [])]), all: true }));
      await move(trial); expect(trial.findings).toEqual([]); const { slug } = brain.late ?? {}, asked = trial.journal.entries.filter(entry => entry.slug === slug); if (asked.length !== 1) continue;   // the agent did something else to it later
      await trial.search(); expect(trial.findings.map(({ check, slug, what }) => `${check}: ${slug} ${what}`)).toEqual([`kept: ${slug} lost: should be revision ${asked[0]!.rev}`]); seen++;
    }
  } finally { create.mockRestore(); pages.mockRestore(); }
  expect(seen).toBeGreaterThan(0);
});
test('a page on which something is still open is only looked for by a word that it has either way', async () => {
  for (const next of [null, 2] as const) {   // its deletion, or another text
    const { brain, trial, send, ok, is, said } = start(), search = brain.search.bind(brain); ok(send(1)); is(1); send(next);
    brain.search = (...args) => { is(next); return search(...args); }; expect(await said(() => trial.search())).toEqual([]);   // every reading before showed the first text; it is done just before the search
  }
  for (const seen of [false, true]) {
    const { brain, trial, send, ok, is, said, read } = start(); ok(send(1)); if (seen) { send(2); is(2); expect(await read()).toEqual([]); } else is(1);
    brain.search = () => Promise.resolve([]); expect(await said(() => trial.search())).toEqual([expect.stringMatching(/^found: a search for \w+, a word of this page, doesn't find it$/)]);
  }
});
test('what a reading showed of a request that is refused later is said, also when another save covers it', async () => {
  const { journal, send, ok, is, read } = start(); ok(send(1)); const x = send(2); is(2); expect(await read('another agent read it')).toEqual([]);
  ok(send(3)); is(3); expect(await read()).toEqual([]); journal.answered(x, 'refused'); expect(await read()).toEqual(['kept: is at revision 2, which was refused: should be revision 1']);
});
test('a save without a clear answer doesn\'t excuse the loss of one that was sent after it had been read', async () => {
  for (const settled of [false, true]) {
    const { journal, send, ok, is, read, look } = start(); ok(send(1)); send(2); is(2); expect(await read()).toEqual([]); ok(send(3));
    if (settled) journal.settle(); expect(await (settled ? look : read)()).toEqual(['kept: is at revision 2: should be revision 3']);
  }
  const { send, ok, is, read } = start(); send(2); ok(send(3)); is(2); expect(await read()).toEqual([]);   // never read in between: it may have come late
});
test('a save that nobody was promised has to stay once it was read, and so has a fact', async () => {
  const { send, ok, is, read } = start(); ok(send(1)); send(2); is(2); await read(); is(1); expect(await read()).toEqual(['kept: is at revision 1: should be revision 2']);
  const { brain, trial, journal, send: more, is: now, ok: yes, look } = start(0, ['fact']); yes(more(1)); now(1);
  journal.sent({ op: 'add a fact', slug: 'f', rev: 2, record: 'fact', page: 'a' }); expect(await look()).toEqual([]); brain.facts = [{ kind: 'fact', text: line(trial.seed, 'f', 2) }]; expect(await look()).toEqual([]);
  brain.facts = []; expect(await look()).toEqual(["kept: this fact can't be found any more"]);
});
test('a change that was read counts as accepted on top of its version, though nobody said so', async () => {
  const { send, ok, is, read } = start(); ok(send(1), 'v1'); send(2, { base: 'v1' }); is(2); expect(await read()).toEqual([]); ok(send(3, { base: 'v1' })); is(3); expect(await read()).toEqual(['kept: 2 changes were all accepted on top of version v1']);
});
test('that two changes were accepted on one version is dated by the comparison that found it, not by a reading from before them', async () => {
  const { brain, trial, journal, send, ok, is, read } = start(); ok(send(1), 'v1'); is(1); for (let i = 0; i < 2; i++) expect(await read('an agent read it before a change')).toEqual([]);
  const both = [2, 3].map(rev => send(rev, { base: 'v1' })); for (const one of both) ok(one); trial.add('at the end', judge(journal));   // the server died: nobody read it after them
  is(3); brain.search = () => Promise.resolve([]); await trial.search();   // a page with which something is wrong is not looked for
  expect(trial.findings.map(({ what, during }) => [what, during])).toEqual([['2 changes were all accepted on top of version v1', 'at the end']]);
});
/**
 * A brain that keeps its word, at its most confusing: up to four requests and readings at once, each done at some moment between its start and its
 * answer; refusals; answers that never come, for something that was done, is done later, or never is; crashes. `versions`: a change needs the last one.
 * Now and then a backup is restored: what wasn't done yet may be done in the copy too, or never, and two readings of the copy at once overlap as well.
 * It is judged once as if the run ended there. Then a word of the page is looked for, in each of them; what is still waiting may be done right before that.
 */
async function confusing(name: string, versions: boolean): Promise<string[]> {
  const { brain, trial, journal, send, ok } = start(), random = rng(name), chance = (p: number) => random() < p; let is: { rev: number | null; version?: string } = { rev: null }; const known: (string | undefined)[] = [undefined];
  type Active = { entry?: Entry; tell?: Tell; late?: true; made?: string; refused?: true; shown?: { rev: number | null } }; let active: Active[] = [];
  const page = (rev: number | null) => new Map([['a', rev === null ? undefined : { body: body(trial.seed, 'a', rev), place: 'a' }]]), pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)];
  /** Done or refused, whether or not anybody was told. */
  const finished = new Set<Entry>();
  type Copy = Look & { is: typeof is; waiting: Entry[]; readings: { tell: Tell; rev?: number | null }[] }; const copies: Copy[] = [];
  /** A request that was waiting is done after all, or refused. */
  const finish = (one: Active) => { const entry = one.entry!; if (chance(0.05) || (versions && entry.base !== is.version)) one.refused = true; else { one.made = `of ${entry.n}`; is = { rev: entry.rev, version: one.made }; known.push(one.made); } finished.add(entry); };
  const arrive = (copy: Copy, late: Entry) => { copy.waiting.splice(copy.waiting.indexOf(late), 1); if (!versions || late.base === copy.is.version) copy.is = { rev: late.rev, version: `of ${late.n}` }; };
  /** Something happens to a copy: that, or a reading begins, sees the page, or ends. */
  const stir = (copy: Copy) => {
    const late = pick(copy.waiting), reading = pick(copy.readings);
    if (late && chance(0.2)) arrive(copy, late);
    else if (!reading || (copy.readings.length < 3 && chance(0.3))) copy.readings.push({ tell: trial.door(`copy ${copies.indexOf(copy)}`, copy) });
    else if (reading.rev === undefined) reading.rev = copy.is.rev;
    else { copy.readings.splice(copy.readings.indexOf(reading), 1); reading.tell({ pages: page(reading.rev) }); }
  };
  for (let i = 0; i < 90; i++) {
    if (chance(0.03)) copies.push({ brain: new Memory(join(root, `copy ${copies.length} of ${trial.name}`)) as unknown as Brain, journal: journal.copy(), is: { ...is }, readings: [],
      waiting: journal.entries.filter(entry => !entry.answer && !active.some(one => one.entry === entry && (one.made || one.refused)) && !finished.has(entry)) });
    for (const copy of copies) if (chance(0.3)) stir(copy);
    const one = active[Math.floor(random() * 4)];
    if (!one) {
      if (active.length === 4) continue; if (chance(0.4)) { active.push({ tell: trial.door(`step ${i}`) }); continue; }
      active.push({ entry: send(chance(0.25) ? null : journal.entries.length + 1, versions ? { base: chance(0.7) ? is.version : known[Math.floor(random() * known.length)] } : {}) });
    } else if (chance(0.02)) { active = []; journal.settle(); }   // what wasn't done by now never will be
    else if (!one.entry) {
      if (!one.shown) one.shown = { rev: is.rev };
      else { active.splice(active.indexOf(one), 1); one.tell!({ pages: page(one.shown.rev) }); }
    } else if (!one.made && !one.refused) {
      if (!one.late && chance(0.1)) { one.late = true; if (chance(0.3)) active.splice(active.indexOf(one), 1); continue; }   // "not yet", or nothing at all
      finish(one); if (one.late) active.splice(active.indexOf(one), 1);
    } else { active.splice(active.indexOf(one), 1); if (chance(0.1)) continue; if (one.refused) journal.answered(one.entry, 'refused'); else ok(one.entry, versions ? one.made : undefined); }
  }
  const search = (of: Memory, now: () => number | null, wait: () => void, look?: Look) => {
    const text = () => { if (chance(0.5)) wait(); const rev = now(); return rev === null ? undefined : body(trial.seed, 'a', rev); };
    of.everything = async tell => { const body = text(); tell({ pages: new Map(body === undefined ? [] : [['a', { body, place: 'a' }]]), all: true }); }; of.search = async (_, word) => { const body = text(); return body?.includes(word) ? [{ place: 'a', text: body }] : []; }; return trial.search(look);
  };
  trial.add('ended there', judge(journal)); await search(brain, () => is.rev, () => { const one = pick(active.filter(({ entry, made, refused }) => entry && !made && !refused)); if (one) finish(one); });
  for (const copy of copies) await search(copy.brain as unknown as Memory, () => copy.is.rev, () => { const late = pick(copy.waiting); if (late) arrive(copy, late); }, copy);
  end(trial); return trial.findings.map(({ check, what, during }) => `${name}: ${check}: ${what} (${during})`);
}
test('a brain that keeps its word is not accused, however its requests and readings overlap, and neither is a copy of it', async () => {
  const [first, last] = (process.env.HISTORIES ?? '1-300').split('-').map(Number) as [number, number]; for (let i = first; i <= last; i++) for (const versions of [false, true]) expect(await confusing(`history ${i}`, versions)).toEqual([]);
}, 600_000);
test('a page whose save was never acknowledged gets nothing beside it, and gbrain is not blamed for one it makes there', async () => {
  for (const answer of [open, { ok: false, text: '{"side_effects":"none"}' }]) {
    const { brain, trial } = start(0, ['fact']); brain.save = () => Promise.resolve(answer); expect(await keepsake(trial, agent).catch(error => error)).toBeInstanceOf(NotTested); await trial.look('at the end'); expect(trial.findings).toEqual([]);
  }
});
test('a refused first save of that page, or of a fact beside it, that was done all the same is said, though the case ends there', async () => {
  const no: Reply = { ok: false, text: '{"side_effects":"none"}' }, ends = async (spoil: (brain: Memory) => void) => {
    const { brain, trial } = start(0, ['fact']); spoil(brain); expect(await keepsake(trial, agent).catch(error => error)).toBeInstanceOf(NotTested); return trial.findings.map(({ check, what }) => `${check}: ${what}`);   // nobody looks after that
  };
  expect(await ends(brain => { const save = brain.save.bind(brain); brain.save = async (...args) => { await save(...args); return no; }; })).toEqual(['kept: is there at revision 1, though it was refused: should be absent']);
  expect(await ends(brain => { const keep = brain.keep.bind(brain); brain.keep = async (...args) => { await keep(...args); return no; }; })).toEqual(['kept: this fact is there, though it was refused', 'kept: this fact is there, though it was refused']);
});
test('a new page that turns up after a crash without an answer was read, not acknowledged', async () => {
  const { brain, trial, journal, look } = start(), save = brain.save.bind(brain); brain.save = async (...args) => { await save(...args); return open; };
  await trial.recover('after a kill', new Worker(trial)); expect(journal.entries.map(({ answer }) => answer)).toEqual(['unknown']); expect(trial.findings).toEqual([]); brain.pages.clear(); expect(await look()).toEqual(['kept: lost: should be revision 1']);
});
test('a new page that turns up after it was looked for was not there in time: nobody says that it was never saved', async () => {
  const { brain, trial } = start(), sleep = spyOn(Bun, 'sleep').mockImplementation(() => Promise.resolve()); let late: (() => void) | undefined; try {
    brain.save = (_, slug, text) => { late = () => { brain.pages.set(slug, text); }; return Promise.resolve(open); }; brain.agent = () => Promise.resolve({ close: async () => { late?.(); } } as Agent);
    await expect(trial.recover('after a kill', new Worker(trial))).rejects.toThrow("after a kill, a new page didn't appear in 15 attempts, and its save got no clear answer: not yet"); expect(brain.pages.size).toBe(1); expect(trial.findings).toEqual([]);
  } finally { sleep.mockRestore(); }
});
test('after a crash, and when the trouble never came, everything is read; and a new page has to be saved', async () => {
  for (const [end, more] of [[(trial: Trial) => trial.recover('after a kill', new Worker(trial)), []], [(trial: Trial) => trial.giveUp('it never came').catch(() => {}), []], [(trial: Trial) => trial.recover('after a kill', new Worker(trial)), ["goes on: can't save a new page: no"]]] as const) {
    const { brain, trial, send, ok, said } = start(); ok(send(1)); if (more.length) brain.save = async () => ({ ok: false, text: 'no' }); expect(await said(() => end(trial))).toEqual([...more, 'kept: lost: should be revision 1']);
  }
});
test('a page that no agent gets is not looked for too', async () => {
  const { brain, trial, send, ok, is, said } = start(); ok(send(1)); is(1); brain.everything = async tell => tell({ pages: new Map([...brain.all()].map(([slug, page]) => [slug, { ...page, hidden: true }])), all: true }); brain.search = async () => []; expect(await said(() => trial.search())).toEqual([expect.stringMatching(/^kept: isn't given to an agent any more/)]);
});
test('a move that can\'t be resumed is said', async () => {
  const create = spyOn(Database.prototype, 'create').mockResolvedValue(), pages = spyOn(Database.prototype, 'pages').mockResolvedValue(); try {
    const brain = new Moved(join(root, 'stuck')), run = brain.run.bind(brain), trial = new Trial(brain as unknown as Brain, 'move', '99', root, { checkout: '', postgres: 'postgres://example.invalid/x' }, []); running.add(trial); brain.run = async args => { const ran = await run(args); return args[1] === '--resume' ? { ...ran, code: 1, out: 'Error: no' } : ran; };
    await move(trial); expect(trial.findings.map(({ check, slug, what }) => `${check}: ${slug} ${what}`)).toEqual(['goes on: migrate --resume refuses: Error: no']);
  } finally { create.mockRestore(); pages.mockRestore(); }
});
test('a fact that is gone after the same documents were imported again, and back after the next import, is said', async () => {
  const { brain, trial, journal } = start(0, ['fact']); let imports = 0, away: Memory['facts'] = []; Object.assign(brain, { bring: async () => { for (const { slug, rev, size, record } of journal.entries) if (!record) brain.pages.set(slug, body(trial.seed, slug, rev!, size)); if (++imports === 2) away = brain.facts.splice(0); if (imports === 3) brain.facts = away; return done; } });
  mkdirSync(join(root, 'docs'), { recursive: true }); await twice(trial); expect(trial.findings.map(({ what, during }) => [what, during])).toEqual([["this fact can't be found any more", 'the same documents were imported again']]);
});
test('a text in the history of a page that nobody wrote is said', async () => {
  const { brain, trial } = start(), old: string[] = [], save = async (_: Agent, slug: string, text: string) => { old.push(text); brain.pages.set(slug, text); return done; };
  Object.assign(brain, { save, edit: (agent: Agent, slug: string, _: State, change: (whole: string) => string) => save(agent, slug, change(brain.pages.get(slug)!).trim()), keep: async () => open, versions: async () => [...old, 'Nobody wrote this.'].map((text, id) => ({ id, text })), revert: (agent: Agent, slug: string, id: string) => save(agent, slug, old[Number(id)]!) });
  await revert(trial); expect(trial.findings.map(({ what }) => what)).toEqual(['version 5 is a text nobody wrote']);
});
test('an import that fails ends the run, whether it says that nothing was done or not, and nothing is said of what came in', async () => {
  for (const undecided of [false, true]) {
    const { brain, trial, journal } = start(); Object.assign(brain, { bring: async () => { for (const { slug, rev, size } of journal.entries) brain.pages.set(slug, body(trial.seed, slug, rev!, size)); return { ok: false, text: 'no', undecided }; } });
    await expect(twice(trial)).rejects.toThrow(/^import: no/); expect(trial.findings).toEqual([]); expect(journal.entries.map(({ answer }) => answer)).toEqual(Array.from({ length: 4 }, () => undefined));
  }
});
test('three agents that are never at the same page at the same moment have tested nothing', async () => {
  for (const apart of [true, false]) {
    const { brain, trial } = start(), begun = new Set<Agent>(), state = brain.state.bind(brain); brain.agent = async () => ({ close: async () => {} } as Agent);
    // Nothing in this brain waits for a timer but the first question of each agent: one has done all its work before the next one begins.
    if (apart) brain.state = async (agent, slug, tell) => { if (!begun.has(agent)) await Bun.sleep(begun.add(agent).size); return state(agent, slug, tell); };
    const ended = await threeWriters(trial).catch(error => error); if (apart) { expect(ended).toBeInstanceOf(NotTested); expect(ended.message).toBe('no two requests were ever at the same page at the same moment'); } else expect(ended).toBeUndefined();
  }
});
test('what was read before the program is gone is said, whatever it was that was being read', async () => {
  const dies = (): Promise<never> => Promise.reject(new Died('the program ended before it answered: ')), LOST = 'kept: a lost: should be revision 1', FACT = "kept: f this fact can't be found any more";
  /** Two pages, and a fact beside the first of them. All of it was acknowledged. */
  const after = async (spoil: (brain: Memory) => void, work: (trial: Trial) => Promise<unknown>) => {
    const { brain, trial, journal, send, ok } = start(0, ['fact']); ok(send(1)); ok(send(2, { slug: 'b' })); ok(send(3, { op: 'add a fact', slug: 'f', record: 'fact', page: 'a' })); for (const [slug, rev] of [['a', 1], ['b', 2]] as const) brain.pages.set(slug, body(trial.seed, slug, rev));
    brain.facts = [{ kind: 'fact', page: 'a', text: line(trial.seed, 'f', 3) }]; expect(journal.entries.length).toBe(3); spoil(brain); await expect(work(trial)).rejects.toThrow(Died); return trial.findings.map(({ check, slug, what }) => `${check}: ${slug} ${what}`);
  };
  const onB = <T extends 'state' | 'read'>(brain: Memory, name: T) => { const as = brain[name].bind(brain) as (...args: any[]) => any; brain[name] = ((agent: Agent, slug: string, tell: Tell) => slug === 'b' ? dies() : as(agent, slug, tell)) as Memory[T]; };
  expect(await after(brain => { brain.pages.delete('a'); brain.agent = dies; }, trial => trial.look('read'))).toEqual([LOST]);
  expect(await after(brain => { brain.facts = []; onB(brain, 'read'); }, trial => trial.look('read'))).toEqual([FACT]);
  expect(await after(brain => { brain.pages.delete('a'); onB(brain, 'state'); }, trial => trial.lookWith(agent, 'read'))).toEqual([LOST]);
  expect(await after(brain => { brain.facts = []; onB(brain, 'read'); }, trial => trial.lookWith(agent, 'read'))).toEqual([FACT]);
  expect(await after(brain => { let asked = 0; brain.search = () => asked++ ? dies() : Promise.resolve([]); }, trial => trial.search())).toEqual([expect.stringMatching(/^found: [ab] a search for/)]);
  expect(await after(brain => { brain.pages.delete('a'); }, trial => trial.write(agent, 'edit', 'a', 'New', dies))).toEqual([LOST]);
  expect(await after(brain => { brain.facts = []; brain.forget = dies; }, trial => trial.forget(agent, 'a'))).toEqual([FACT]);
});
test('a save that was read, covered and then refused is said also of a page that was found out of date before', async () => {
  const { trial, journal, send, ok, is, read } = start(); ok(send(1)); ok(send(2)); is(1); expect(await read()).toEqual(['kept: is at revision 1: should be revision 2']); is(2); expect(await read()).toEqual([]);
  const late = send(3); is(3); expect(await read()).toEqual([]); ok(send(4)); is(4); expect(await read()).toEqual([]); journal.answered(late, 'refused'); for (let i = 0; i < 2; i++) trial.add('at the end', judge(journal));
  expect(trial.findings.slice(1).map(({ what }) => what)).toEqual(['is at revision 3, which was refused: should be revision 2']);   // and once only
});
test('and also of a page that had come back after its deletion before', async () => {
  const { trial, journal, send, ok, is, read } = start(); ok(send(1)); ok(send(null)); is(1); expect(await read()).toEqual(['gone: came back at revision 1']); is(null); expect(await read()).toEqual([]);
  const late = send(3); is(3); expect(await read()).toEqual([]); ok(send(4)); is(4); expect(await read()).toEqual([]); journal.answered(late, 'refused'); for (let i = 0; i < 2; i++) trial.add('at the end', judge(journal));
  expect(trial.findings.slice(1).map(({ what }) => what)).toEqual(['came back at revision 3, though it was refused']);
});
test('the program gets its kill -9 also when no page could be read before', async () => {
  const { brain, trial } = start(); let dead = false, reads = 0, kills = 0; brain.agent = async () => { dead = false; return { close: async () => {}, kill: async () => { kills++; return dead = true; } } as Agent; };
  brain.state = async () => { await Bun.sleep(1); if (dead) throw new Died('gone'); if (++reads > 6_000) throw new Error('nobody killed it'); return { live: false, unclear: 'storage error' }; };
  await expect(kill(trial)).rejects.toThrow('no kill fell on a request'); expect(kills).toBe(8);
});
/** What fails from the moment the disk is filled until the agent goes, and has nothing to do with the disk. */
const UNRELATED: Record<string, (brain: Memory) => void> = {
  'revision conflicts': brain => { brain.save = brain.remove = async () => ({ ok: false, text: '{"code":"revision_conflict","side_effects":"none"}' }); }, 'failed readings': brain => { brain.state = async () => ({ live: false, unclear: '{"code":"internal_error"}' }); },
  refusals: brain => { brain.save = brain.remove = async () => ({ ok: false, text: '{"code":"invalid_params","side_effects":"none"}' }); },
};
for (const [what, fail] of Object.entries(UNRELATED)) test(`ten ${what} in a row are no full disk`, async () => {
  const real = { ...fs }; let stuck = 0; for (let seed = 1; seed <= 8; seed++) {   // which pages an agent has to read depends on the seed
    const brain = new Memory(join(root, `disk-${what}-${seed}`, 'b')), { save, remove, state } = brain, trial = new Trial(brain as unknown as Brain, 'full-disk', String(seed), root, { checkout: '' }, []), heal = async () => { Object.assign(brain, { save, remove, state }); }; running.add(trial); mkdirSync(brain.home, { recursive: true });
    brain.agent = async () => { await heal(); return { close: heal } as Agent; };
    // The disk is as small as they get, so nothing is written, and it is filled when the file for that is opened.
    mock.module('node:fs', () => ({ ...real, statfsSync: () => ({ blocks: 1, bsize: 1, bavail: 0 }), openSync: (...args: Parameters<typeof fs.openSync>) => { if (String(args[0]).endsWith('ballast')) fail(brain); return real.openSync(...args); } }));
    try { await expect(fullDisk(trial)).rejects.toThrow(NotTested); } finally { mock.module('node:fs', () => real); } expect(trial.findings).toEqual([]); if (/first sign: none; 10 consecutive steps/.test(trial.said.join())) stuck++; end(trial); rmSync(trial.journal.path);
  } expect(stuck).toBeGreaterThan(0);
});
test('a full disk is known by what the engine says', () => {
  for (const said of ['ENOSPC: no space left on device, write', 'could not extend file "base/5/2619"', '{"code":"storage_error"}', 'outcome unknown, restart: stopped after a disk error',
    'line 1: "The disk with the brain is full, so nothing can be saved there. What was confirmed is safe."', "The disk with the brain didn't take what was written last, so nothing can be saved for some seconds."]) expect(signOf(said)).not.toBe('');
  expect(signOf('{"code":"revision_conflict"}')).toBe('');
});
