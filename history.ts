// A made-up working day: saves, edits and deletes in seeded order, each written in the journal before it leaves.
import type { Agent } from './agent.ts';
import type { State } from './gbrain.ts';
import type { Entry } from './journal.ts';
import { between, body, pick } from './text.ts';
import type { Trial } from './trial.ts';

export const NAMES = [
  'notes/harbor', 'people/alice-example', 'people/bob-example', 'projects/north-shed', 'notes/caf\u00e9', 'notes/\u6e2f\u306e\u8a08\u753b',
  'meetings/2026-12-01', 'notes/\u0627\u062c\u062a\u0645\u0627\u0639', 'companies/acme-example',
  'notes/a-very-long-name-that-somebody-typed-in-one-go-without-thinking-about-files', 'ideas/two-boats', 'notes/budget',
];

export class Worker {
  /** What this agent knows of each page. */
  private readonly known = new Map<string, State>();
  private readonly slugs: string[];
  /** What gbrain answered last, as it came. */
  last = '';
  constructor(readonly trial: Trial, slugs: readonly string[] = NAMES, readonly client = 0, readonly random = trial.random) { this.slugs = [...slugs]; }

  /** One request. Throws Died when the program ends before it answers; undefined when it couldn't even read the page. */
  async step(agent: Agent): Promise<Entry | undefined> {
    const slug = pick(this.random, this.slugs), state = this.known.get(slug) ?? await this.trial.brain.state(agent, slug); if (!state) return undefined;
    this.known.set(slug, state); return state.live && this.random() < 0.2 ? this.remove(agent, slug) : this.save(agent, slug);
  }
  async save(agent: Agent, slug: string): Promise<Entry> {
    const { random, trial: { brain, journal, seed } } = this, { live = false, revision } = this.known.get(slug) ?? {}; this.known.delete(slug);
    const size = random() < 0.05 ? 60_000 : between(random, 80, 3_000), rev = journal.entries.length + 1;
    const request = { op: live ? 'edit' : 'save', slug, rev, size, base: revision, client: this.client };
    const { entry, reply } = await journal.ask(request, () => brain.save(agent, slug, body(seed, slug, rev, size), revision)); this.last = reply.text;
    if (entry.answer === 'ok') this.known.set(slug, { live: true, revision: reply.revision }); return entry;
  }
  private async remove(agent: Agent, slug: string): Promise<Entry> {
    const { brain, journal } = this.trial, { revision } = this.known.get(slug)!; this.known.delete(slug);
    const { entry, reply } = await journal.ask({ op: 'delete', slug, rev: null, base: revision, client: this.client }, () => brain.remove(agent, slug, revision));
    this.last = reply.text; if (entry.answer !== 'ok') return entry;
    if (brain.reusesNames) this.known.set(slug, { live: false, revision: reply.revision }); else this.slugs[this.slugs.indexOf(slug)] = `${slug}-again`;
    return entry;
  }
  async steps(agent: Agent, count: number): Promise<void> { for (let i = 0; i < count; i++) await this.step(agent); }
  /** After a crash nobody trusts what they knew. */
  forgetVersions(): void { this.known.clear(); }
}

/** A page that nobody touches afterwards, with one of everything beside it and a fact that was taken back. */
export async function keepsake(trial: Trial, agent: Agent): Promise<void> {
  const page = 'people/carol-example'; await new Worker(trial).save(agent, page);
  for (const kind of (['fact', 'fact', 'grade', 'date'] as const).filter(kind => trial.brain.can.includes(kind))) await trial.keep(kind, page, agent);
  await trial.forget(agent, page);
}
