// One run of one case: the brain, a seeded generator, the journal, and what was found wrong so far.
import { join } from 'node:path';
import type { Agent, Reply } from './agent.ts';
import type { Brain, Ran, State, Tell } from './gbrain.ts';
import type { Worker } from './history.ts';
import { DAY, Journal, VERDICT, type Entry, type Kept, type Listed, type Reading, type Story } from './journal.ts';
import { askable, found, judge, seePages, seeRecords, type Finding, type Page, type Shown } from './judge.ts';
import { cut, line, marker, rng, withoutAccents } from './text.ts';

/** What a case may need besides its brain: the checkout under test, a Postgres server to move to, the program `gbrain-next`, the program `gbrain-engine`. */
export interface Given { checkout: string; postgres?: string; next?: string; engine?: string }
/** Another brain or another moment than now: a restored backup is compared with the journal as it was when the backup was made. */
export interface Look { brain?: Brain; journal?: Story }
/** What a reading found, answer by answer: the last one about a page or about what is beside it counts. `right`: the readings that found a page as it should be. */
export class Seen {
  readonly pages = new Map<string, Page>(); shown: readonly Shown[] = []; readonly right = new Map<string, Reading>();
  take(read: ReadonlyMap<string, Page | undefined>, shown: readonly Shown[], of: { page?: string; kinds: readonly Listed[] } | undefined, right: readonly Reading[]): void {
    for (const [name, page] of read) { this.right.delete(name); if (!page) this.pages.delete(name); else if (!page.unread) this.pages.set(name, page); }
    this.shown = [...this.shown.filter(({ page, kind }) => !(of?.kinds.includes(kind) && (of.page ?? page) === page) && !(read.has(page) && !read.get(page))), ...shown]; for (const one of right) if (!read.get(one.slug)?.unread) this.right.set(one.slug, one);
  }
}
/** When an agent looks at what it is about to change. */
export const BEFORE = 'an agent read it before a change';
/** The trouble of this case never came, so the run says nothing about gbrain. */
export class NotTested extends Error {}
/** This gbrain has no command for what the case is about, and says so. */
export class NotSupported extends NotTested {}
/** The results of all of them, or the first error once every one has ended: nothing goes on while a run is cleared away. */
export async function allOf<T>(work: readonly Promise<T>[]): Promise<T[]> {
  const ended = await Promise.allSettled(work); for (const one of ended) if (one.status === 'rejected') throw one.reason;
  return ended.map(one => (one as PromiseFulfilledResult<T>).value);
}

export class Trial {
  readonly random: () => number; readonly journal: Journal;
  readonly findings: (Omit<Finding, 'reading'> & { during: string })[] = []; readonly said: string[] = [];
  /** Only when engines are compared: what one refused and another did. */
  readonly apart: string[] = [];
  /** What `gbrain engine back` says it couldn't put into the old brain. */
  readonly held: { name: string; how: string }[] = [];
  /** Pages that gbrain lists and doesn't show, because the engine it uses now can't. */
  readonly unreadable: { name: string; why: string; during: string }[] = [];
  /** Where a page is now. Undefined once it was deleted. */
  where: (page: string) => string | undefined = page => page;
  private opened = 0;
  /** Brains of another engine that were looked at too, by its name. */
  readonly looked = new Map<string, Brain>();
  private readonly told = new Set<string>();
  /** What was still wrong after `settled` had waited for it: a page or a record, and the last request for it. */
  private readonly waited = new Set<string>();

  /** `leftovers`: what has to be cleared away after the last look. */
  constructor(public brain: Brain, readonly name: string, readonly seed: string, folder: string, readonly given: Given, readonly leftovers: (() => Promise<void> | void)[]) {
    this.random = rng(`${name}/${seed}`); this.journal = Journal.create(join(folder, `${brain.engine}-${name}-${seed}.journal`));
  }
  /** Written down for whoever reads the run with --verbose, and in the journal. */
  say(what: string, { code, out }: Pick<Ran, 'code' | 'out'>): void {
    const end = cut(out, -240); this.said.push(`${what}: ${code} ${end}`); this.journal.did(what, code, end);
  }
  /** The first time something is seen to be wrong in a brain. Later looks find the same again: the words up to the first number or name tell. Each write that was refused and done is a finding of its own. */
  add(during: string, findings: readonly Finding[], brain = this.brain): void {
    for (const { reading, ...one } of findings) {
      const key = [brain.home, one.check, one.slug, one.what.match(/^[^:"]*refused/)?.[0] ?? one.what.split(/[\d:"]/)[0]].join('\n'); if (!this.told.has(key)) this.findings.push({ ...one, during: reading?.during ?? during }); this.told.add(key);
    }
  }

  /** Keep one line beside a page. A grade comes with a take of its own. */
  async keep(kind: Kept, page: string, agent?: Agent): Promise<void> {
    const { brain, journal, seed } = this, place = this.where(page)!;
    const record = async (kind: Kept, send: (text: string) => Promise<Reply>, as?: string) => {
      const rev = journal.entries.length + 1, slug = `${kind} ${rev} on ${page}`, text = line(seed, slug, rev);
      const { reply } = await journal.ask({ op: `add a ${kind}`, slug, rev, record: kind, page, as }, () => send(text)); return { reply, text };
    };
    if (kind !== 'grade') { await record(kind, text => brain.keep(kind, place, text, agent), kind === 'date' ? DAY : undefined); return; }
    const take = await record('take', text => brain.keep('take', place, text, agent)); if (!take.reply.ok) return;
    await record('grade', text => brain.grade(place, take.reply, text), `${VERDICT}: ${take.text}`);
  }
  /** The facts beside a page that gbrain said it kept, without those that anybody asked to take back since, oldest first. */
  private standing(page: string): Entry[] {
    const facts = this.journal.entries.filter(entry => entry.record === 'fact' && entry.page === page); return facts.filter(({ slug, rev, answer }) => rev !== null && answer === 'ok' && !facts.some(other => other.slug === slug && other.rev === null && other.answer !== 'refused'));
  }
  /** Put a tag on a page. */
  async label(agent: Agent, page: string): Promise<void> {
    const rev = this.journal.entries.length + 1, slug = `tag ${rev} on ${page}`, text = `marker ${marker(this.seed, slug, rev)}`; await this.journal.ask({ op: 'tag', slug, rev, text, record: 'tag', page }, () => this.brain.tag(agent, page, text));
  }
  /** What is needed to name a fact to gbrain, which wants the number that it gave it: an agent looks there first. */
  private async named(agent: Agent, kept: Entry | undefined, what: string): Promise<{ kept: Entry; text: string; id?: number | string }> {
    if (!kept) throw new NotTested(`gbrain acknowledged no fact that could be ${what}`);
    const text = line(this.seed, kept.slug, kept.rev!), seen = new Seen(); await this.brain.read(agent, kept.page!, this.door(`an agent read it before a fact was ${what}`, {}, seen));
    return { kept, text, id: seen.shown.find(one => one.text.includes(text))?.id };
  }
  /** Take back the fact that was kept last beside a page. */
  async forget(agent: Agent, page: string): Promise<void> {
    const { kept, text, id } = await this.named(agent, this.standing(page).at(-1), 'taken back');
    await this.journal.ask({ op: 'forget', slug: kept.slug, rev: null, record: 'fact', page }, () => this.brain.forget(agent, page, text, id));
  }
  /** Put right the oldest fact that still holds beside a page. It is one request with two ends: a new fact, and the old one gone. */
  async correct(agent: Agent, page: string): Promise<void> {
    const { journal } = this, { kept, id } = await this.named(agent, this.standing(page)[0], 'put right'), rev = journal.entries.length + 2, slug = `fact ${rev} on ${page}`;
    const old = journal.sent({ op: 'take back what a correction replaces', slug: kept.slug, rev: null, record: 'fact', page });
    const { entry } = await journal.ask({ op: 'correct a fact', slug, rev, record: 'fact', page }, () => this.brain.keep('fact', page, line(this.seed, slug, rev), agent, id));
    if (entry.answer) journal.answered(old, entry.answer, entry.said);
  }
  /** Read a page and change its text to `text`, the whole of it as the person wrote it. When gbrain won't, the run ends here, and what it did all the same is read first. */
  async write(agent: Agent, op: string, page: string, text: string, send: (state: State) => Promise<Reply>): Promise<void> {
    const state = await this.glance(agent, page, BEFORE); if (state.unclear !== undefined) throw new Error(`${op}: can't read ${page}: ${cut(state.unclear, 300)}`);   // so nothing was asked for
    const { reply } = await this.journal.ask({ op, slug: page, rev: this.journal.entries.length + 1, text }, () => send(state));
    this.said.push(`${op}: ${reply.ok} ${cut(reply.text, 240)}`); if (reply.ok) return;
    await this.lookWith(agent, 'at the end, which came early').catch(() => {});   // the error below is the one to tell
    throw new Error(`${op} ${reply.undecided ? "wasn't finished" : 'was refused'}: ${cut(reply.text, 300)}`);
  }

  /** All that was asked and read of a brain. Another one than this, a restored backup for example, goes on from what this one had shown, and has a memory of its own from there: it says nothing about this one. */
  private known(brain: Brain, { entries, readings }: Story): Story { return { entries, readings: brain === this.brain ? readings : [...readings, ...this.journal.shownBy(brain.home)] }; }
  /**
   * Where every answer about a brain goes, before anybody else sees it: into the journal, and then to the judge, against everything that is known. An answer counts from the
   * moment this was made, or the one before it was here. `during` says at which moment that was. `seen`: for whoever needs to know what was read, too.
   */
  door(during: string, { brain = this.brain, journal = this.journal }: Look = {}, seen = new Seen()): Tell {
    if (brain.engine !== this.brain.engine) this.looked.set(brain.engine, brain); let from = this.journal.now();
    return ({ pages = [], at = [], all, beside = [], of }) => {
      const to = this.journal.now(), other = brain === this.brain ? undefined : brain.home, entries = journal.entries.filter(({ record }) => !record || brain.can.includes(record)), saved = entries.filter(({ record }) => !record);
      // A page is the one that belongs at its place, to the letter. What is beside it goes by the name of its file, which gbrain may have made plain.
      const places = new Map(saved.map(({ slug }) => [this.where(slug), slug])), names = new Map(saved.map(({ slug }) => [withoutAccents(this.where(slug) ?? ''), slug])), title = (place: string) => places.get(place) ?? names.get(withoutAccents(place)) ?? place;
      const read = new Map<string, Page | undefined>([...pages, ...[...at].map(([place, page]) => [places.get(place) ?? place, page] as const)]); if (all) for (const { slug } of saved) if (!read.has(slug)) read.set(slug, undefined);
      const shown = beside.map(one => ({ ...one, page: title(one.page) })), whole = of && { page: of.page === undefined ? undefined : title(of.page), kinds: of.kinds }, records = seeRecords(this.seed, entries, shown, whole, page => this.where(page) !== undefined);
      const now = [...seePages(this.seed, entries, read, this.where), ...records].map((sight): Reading => ({ ...sight, from, to, during })), touched = new Set(now.map(({ slug }) => slug));
      this.journal.saw(now, other); const { readings } = this.known(brain, journal), own = other === undefined ? readings : this.journal.shownBy(other);
      // What the source showed was said when it was read. An answer that came later may question what this one showed before.
      const findings = judge({ entries: entries.filter(({ slug }) => touched.has(slug)), readings: readings.filter(({ slug }) => touched.has(slug)) }).filter(({ reading }) => !reading || own.some(one => one.from === reading.from));
      this.add(during, findings, brain); seen.take(read, shown, whole, now.filter(({ slug, record }) => !record && !findings.some(one => one.slug === slug && (one.reading?.from ?? from) === from))); from = this.journal.now();
    };
  }
  /**
   * How a page stands, for an agent at work. A look at the end sees only the last save of a page: one that was lost before it, and that a later
   * one covered, is seen here or never.
   */
  glance(agent: Agent, page: string, during: string): Promise<State> { return this.brain.state(agent, page, this.door(during)); }
  /** Compare the brain with the journal: every page, and then, page by page, everything beside them. Of a page that no agent gets, the command line has shown that already. Returns what was read. */
  async look(during: string, look: Look = {}): Promise<Seen> {
    const { brain = this.brain } = look, seen = new Seen(), tell = this.door(during, look, seen); await brain.everything(tell); if (!brain.can.length) return seen;
    const agent = await brain.agent(); for (const { place, hidden } of [...seen.pages.values()]) if (!hidden) await brain.read(agent, place, tell); await agent.close(); return seen;
  }
  /**
   * Everything, both ways: as the command line gives it out, and as an agent is told. When something isn't as it was acknowledged, it is looked at again, up to half a minute
   * later: a save that comes late is another thing than one that is lost (verdict.ts). Nobody waits twice for the same.
   */
  async settled(during: string, waits: readonly number[] = [2_000, 8_000, 20_000]): Promise<void> {
    let wrong: string[] = []; for (const [i, wait] of [0, ...waits].entries()) {
      await Bun.sleep(wait); const from = this.journal.now(), when = i ? `${during}, look ${i + 1}` : during;
      await this.look(when); const agent = await this.brain.agent(); await this.lookWith(agent, `${when}, as an agent`); await agent.close();
      wrong = judge(this.journal).flatMap(({ slug, reading }) => reading && reading.from >= from ? `${slug} ${this.journal.entries.findLastIndex(entry => entry.slug === slug)}` : []); if (wrong.every(one => this.waited.has(one))) return;
    }
    for (const one of wrong) this.waited.add(one);
  }
  /** The pages in the journal, and what is beside them, through an agent that is at work. */
  async lookWith(agent: Agent, during: string): Promise<void> {
    const seen = new Seen(), tell = this.door(during, {}, seen); for (const page of new Set(this.journal.entries.map(entry => entry.page ?? entry.slug))) {
      const { unclear } = await this.brain.state(agent, page, tell); if (unclear !== undefined) throw new Error(`can't read ${page}: ${cut(unclear, 300)}`);
    }
    for (const { place } of [...seen.pages.values()]) await this.brain.read(agent, place, tell);
  }
  /** Ten pages, each looked for by a word that only it has. */
  async search(look: Look = {}): Promise<void> {
    const { brain = this.brain, journal = this.journal } = look, seen = new Seen(); await brain.everything(this.door('at the end', look, seen));
    const asked = askable(this.seed, this.known(brain, journal), [...seen.right.values()], seen.pages, this.random); if (!asked.length) return;
    const agent = await brain.agent(); for (const one of asked) this.add('searched at the end', found([one], [await brain.search(agent, one.word)]), brain); await agent.close();
    this.said.push(`searched for ${asked.length} pages`);
  }

  /** After a crash: open the brain again and save one new page. gbrain writes in the order it was asked, so whatever was still waiting is done before that. Then compare. */
  async recover(during: string, worker: Worker): Promise<void> {
    const agent = await this.brain.agent(), page = `notes/open-again-${++this.opened}`; worker.forgetVersions(); const saved = await worker.save(agent, page);
    // "Not yet" is an answer too: it is looked for fifteen times, with two seconds before each.
    let there = saved.answer === 'ok'; for (let tries = 0; !saved.answer && !there && tries < 15; tries++) { await Bun.sleep(2_000); there = (await this.glance(agent, page, during)).live; }
    if (there) this.journal.settle(); else if (saved.answer) this.add(during, [{ check: 'goes on', slug: page, what: `can't save a new page: ${saved.said}` }]);
    await agent.close(); await this.look(during); if (!there && !saved.answer) throw new NotTested(`${during}, a new page didn't appear in 15 attempts, and its save got no clear answer: ${saved.said}`);
  }
  /** Run a command and stop it with kill -9 before its end. When it ends first, it is run again with less time, on what `on` gives. Returns when it was stopped. */
  async stop(what: string, command: (time: number) => readonly string[], usual: number, on: () => Brain = () => this.brain): Promise<number> {
    for (let time = 1, most = usual; time <= 6; time++, most *= 0.6) {
      const after = Math.round(this.random() * most), ran = await on().run(command(time), { after }); this.say(`${what}, kill after ${after} ms`, ran);
      if (ran.killed) return after;
    }
    return this.giveUp(`${what} always ended before the kill`);
  }
  /** The trouble never came. What gbrain did until now must still be right. */
  async giveUp(why: string): Promise<never> { await this.look('at the end'); throw new NotTested(why); }
  /** The nightly run. On an unmanaged brain, also one that an older gbrain made, its lint phase fails and makes the exit code 1; the rest has run. */
  async dream(): Promise<void> {
    const { cleanup } = this.brain, ran = await this.brain.run(cleanup); this.say(cleanup.join(' '), ran);
    if (ran.code !== 0 && (this.brain.kind === 'managed' || !ran.out.includes('1 phase(s) failed (lint)'))) throw new Error(`${cleanup.join(' ')} (${ran.code}): ${cut(ran.out, -600)}`);
  }
}
