// One run of one case: the brain, a seeded generator, the journal, and what was found wrong so far.
import { join } from 'node:path';
import type { Agent, Reply } from './agent.ts';
import type { Brain, Ran } from './gbrain.ts';
import type { Worker } from './history.ts';
import { DAY, Journal, VERDICT, type Entry, type Kept } from './journal.ts';
import { askable, found, judgePages, judgeRecords, winners, type Finding, type Hit, type Page, type Pages, type Shown } from './judge.ts';
import { cut, line, rng } from './text.ts';

/** What a case may need besides its brain: the checkout under test, a Postgres server to move to, the program `gbrain-next`. */
export interface Given { checkout: string; postgres?: string; next?: string }
/** Another brain or another moment than now: a restored backup is compared with the journal as it was when the backup was made. */
export interface Look { brain?: Brain; journal?: readonly Entry[] }
/** The trouble of this case never came, so the run says nothing about gbrain. */
export class NotTested extends Error {}
/** The results of all of them, or the first error once every one has ended: nothing goes on while a run is cleared away. */
export async function allOf<T>(work: readonly Promise<T>[]): Promise<T[]> {
  const ended = await Promise.allSettled(work); for (const one of ended) if (one.status === 'rejected') throw one.reason;
  return ended.map(one => (one as PromiseFulfilledResult<T>).value);
}

export class Trial {
  readonly random: () => number; readonly journal: Journal;
  readonly findings: (Finding & { during: string })[] = []; readonly said: string[] = [];
  /** Only when engines are compared: what one refused and another did. */
  readonly apart: string[] = [];
  /** Where a page is now. Undefined once it was deleted. */
  where: (page: string) => string | undefined = page => page;
  private opened = 0;
  /** Brains of another engine that were looked at too, by its name. */
  readonly looked = new Map<string, Brain>();
  private readonly told = new Set<string>();

  /** `leftovers`: what has to be cleared away after the last look. */
  constructor(public brain: Brain, readonly name: string, readonly seed: string, folder: string, readonly given: Given, readonly leftovers: (() => Promise<void> | void)[]) {
    this.random = rng(`${name}/${seed}`); this.journal = Journal.create(join(folder, `${brain.engine}-${name}-${seed}.journal`));
  }
  /** Written down for whoever reads the run with --verbose, and in the journal. */
  say(what: string, { code, out }: Pick<Ran, 'code' | 'out'>): void {
    const end = cut(out, -240); this.said.push(`${what}: ${code} ${end}`); this.journal.did(what, code, end);
  }
  /** The first time something is seen to be wrong in a brain. Later looks find the same again: the words up to the first number or name tell. */
  add(during: string, findings: readonly Finding[], brain = this.brain): void {
    for (const one of findings) {
      const key = [brain.home, one.check, one.slug, one.what.split(/[\d:"]/)[0]].join('\n'); if (!this.told.has(key)) this.findings.push({ ...one, during }); this.told.add(key);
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
  /** Take a fact back that was kept beside a page. */
  async forget(agent: Agent, page: string): Promise<void> {
    const kept = this.journal.entries.findLast(entry => entry.record === 'fact' && entry.answer === 'ok' && entry.page === page);
    if (!kept) throw new NotTested('gbrain kept no fact that could be taken back');
    await this.journal.ask({ op: 'forget', slug: kept.slug, rev: null, record: 'fact', page }, () => this.brain.forget(agent, page, line(this.seed, kept.slug, kept.rev!)));
  }
  /** Change the text of a page to `text`, the whole of it as the person wrote it. Ends the run when gbrain won't. */
  async write(op: string, page: string, text: string, send: () => Promise<Reply>): Promise<void> {
    const { reply } = await this.journal.ask({ op, slug: page, rev: this.journal.entries.length + 1, text }, send);
    this.said.push(`${op}: ${reply.ok} ${cut(reply.text, 240)}`);
    if (!reply.ok) throw new Error(`${op} ${reply.undecided ? "wasn't finished" : 'was refused'}: ${cut(reply.text, 300)}`);
  }

  private async beside(pages: Pages, brain: Brain, agent: Agent): Promise<Shown[]> {
    return (await Promise.all([...pages].map(async ([page, { place }]) => (await brain.read(agent, place)).map(one => ({ ...one, page }))))).flat();
  }
  private judge(during: string, journal: readonly Entry[], pages: Pages, shown?: readonly Shown[], brain = this.brain): void {
    if (brain.engine !== this.brain.engine) this.looked.set(brain.engine, brain);
    this.add(during, judgePages(this.seed, journal, pages, this.where), brain);
    if (shown) this.add(during, judgeRecords(this.seed, journal, shown, page => this.where(page) !== undefined), brain);
  }
  /** Compare the brain with the journal: every page, and everything beside them. `during` says at which moment. */
  async look(during: string, { brain = this.brain, journal = this.journal.entries }: Look = {}): Promise<void> {
    const pages = await brain.everything(); let shown: Shown[] | undefined;
    if (brain.can.length) { const agent = await brain.agent(); shown = await this.beside(pages, brain, agent); await agent.close(); }
    this.judge(during, journal.filter(({ record }) => !record || brain.can.includes(record)), pages, shown, brain);
    if (brain === this.brain) for (const entry of winners(this.seed, journal, pages)) this.journal.seen(entry);   // from now on it can't be another one
  }
  /** The pages in the journal, and what is beside them, through an agent that is at work. */
  async lookWith(agent: Agent, during: string): Promise<void> {
    const titles = new Set(this.journal.entries.map(entry => entry.page ?? entry.slug)), pages = new Map<string, Page>();
    for (const title of titles) { const page = await this.brain.page(agent, title); if (page) pages.set(title, page); }
    this.judge(during, this.journal.entries, pages, await this.beside(pages, this.brain, agent));
  }
  /** Ten pages, each looked for by a word that only it has. */
  async search({ brain = this.brain, journal = this.journal.entries }: Look = {}): Promise<void> {
    const pages = await brain.everything(), asked = askable(this.seed, journal, pages, this.random), hits: Hit[][] = [];
    this.add('at the end', judgePages(this.seed, journal, pages, this.where), brain); if (!asked.length) return;
    const agent = await brain.agent(); for (const { word } of asked) hits.push(await brain.search(agent, word)); await agent.close();
    this.said.push(`searched for ${asked.length} pages`); this.add('searched at the end', found(asked, hits), brain);
  }

  /** After a crash: open the brain again and save one new page, which brings in whatever was still waiting. Then compare. */
  async recover(during: string, worker: Worker): Promise<void> {
    const agent = await this.brain.agent(), page = `notes/open-again-${++this.opened}`; worker.forgetVersions(); const saved = await worker.save(agent, page);
    // "Not yet" is an answer too: give it half a minute.
    for (let tries = 0; !saved.answer && tries < 15; tries++) { await Bun.sleep(2_000); if ((await this.brain.state(agent, page))?.live) this.journal.answered(saved, 'ok'); }
    if (saved.answer === 'ok') this.journal.settle(); else if (saved.answer) this.add(during, [{ check: 'goes on', slug: page, what: `can't save a new page: ${saved.said}` }]);
    await agent.close(); await this.look(during); if (!saved.answer) throw new NotTested(`gbrain never finished saving a new page ${during}: ${saved.said}`);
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
