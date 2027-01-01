// A brain that `gbrain engine move` took to gbrain's Rust engine, until `gbrain engine back`: the same commands and calls, in the same home folder, answered by the other engine.
// It shows pages, facts and tags. Takes, grades, dates and links wait in the old brain: it has no tool that lists them by themselves.
import { everyPage, type Agent, type Listed, type Reply } from './agent.ts';
import { byTitle, Gbrain, has, NAME, rows, TEXT, type Skill, type State, type Tell } from './gbrain.ts';
import { cut } from './text.ts';

/** gbrain's words for what the engine it uses doesn't have, or doesn't have for this page. */
export const MISSING = /"code": ?"engine_capability_missing"/;
/** Its refusals say so in words. gbrain's own way of saying it (`side_effects`) isn't there. */
const NOTHING_DONE = /Nothing was (?:saved|changed|read or written)\b/;
export class Moved extends Gbrain {
  override readonly can: readonly Skill[] = ['fact', 'tag'];
  protected override readonly looks = { page: has({ content: TEXT, title: TEXT, type: TEXT, revision: NAME }), number: NAME };
  /** Pages that it has and can't show, and what it said. */
  readonly unreadable = new Map<string, string>();
  constructor(old: Gbrain) { super('rust-next', old.kind, old.checkout, old.home); Object.assign(this.env, old.env); this.labels = old.labels; }
  protected override async ask(agent: Agent, tool: string, args: object): Promise<Reply> { const reply = await super.ask(agent, tool, args); return { ...reply, undecided: reply.undecided && !NOTHING_DONE.test(reply.text) }; }
  /** One question is enough: the name of a deleted page is free here, and nobody asks for its last revision. */
  override async state(agent: Agent, slug: string, tell: Tell): Promise<State> {
    const state = await this.get(agent, slug, tell); if (state.unclear === undefined || !MISSING.test(state.unclear)) return state;
    this.unreadable.set(slug, state.unclear); return { live: false };
  }
  /** `export` isn't there yet. So it is the list of the pages, and then each of them as an agent gets it. As in an export, a page goes by its title: the engine makes its own names (caf\u00e9 becomes cafe). */
  override async everything(tell: Tell): Promise<void> {
    const agent = await this.agent(), listed = await everyPage(args => this.show<(Listed & { title: string })[]>(agent, 'list_pages', args, rows({ slug: NAME, title: NAME }, 'slug')));
    const pages = byTitle(listed.map(({ slug, title }) => ({ title, body: '', place: slug, unread: true }))); tell({ pages, all: true });
    for (const title of pages.keys()) { const { unclear } = await this.state(agent, title, tell); if (unclear !== undefined) throw new Error(`get_page: ${cut(unclear, 300)}`); }
    await agent.close();
  }
  override async read(agent: Agent, slug: string, tell: Tell): Promise<void> { await this.facts(agent, tell, slug); if (this.labels) await this.tags(agent, tell, slug); }
}
