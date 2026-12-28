// same: one history of saves, edits, facts, links, imports and deletes, the same on every engine given. After each step its page is read back,
// with its header and everything beside it, and every page after a delete, an import, a cleanup, each fifth step and at the end. They have to
// say what was asked for, and so the same on all engines.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Died, NeverSent, type Agent, type Reply } from '../agent.ts';
import type { Answer, Brain, Skill, State, Tell } from '../gbrain.ts';
import { NAMES } from '../history.ts';
import { DAY, VERDICT, type Kept, type Request } from '../journal.ts';
import { common, type Shown, type Told } from '../judge.ts';
import { between, body, cut, line, pick, shuffled, withoutAccents } from '../text.ts';
import { NotTested, type Trial } from '../trial.ts';

/** Names of the person's own documents: an import makes page names of its own from letters like \u00e9. */
const DOCS = ['plans/spring', 'trips/lake', 'trips/hills', 'letters/baker'];
const STEPS = 45, KINDS = ['discusses', 'advises', 'attended'], TYPES = ['note', 'person', 'company', 'project'], TAGS = ['harbor', 'boats', 'to-do', '2026', 'caf\u00e9'];
const MOODS = ['calm', 'half: full', '007', DAY, 'no', '"quoted" #1', '\u6e2f'];
/** What a page says, record by record. The first word of a name is its kind. The name of a fact, take, grade or date is the word that only it has. */
type Records = Map<string, string>;
type Pages = Map<string, Records>;
interface Hand {
  trial: Trial; brain: Brain; agent: Agent;
  /** What a page should say now. Undefined where it shouldn't be there, and where nothing more is asked of it: it is lost, or a request on it got no clear answer. */
  now(page: string): Records | undefined;
  /** What was answered when a take was kept, and the facts as they were read last: a grade needs the number of its take, and to take a fact back needs that of the fact. */
  takes: Map<string, Reply>; facts: Shown[];
}
interface Step {
  what: string; request: Request;
  /** What the engine must be able to do. It isn't asked for what it can't. */
  needs?: Skill;
  /** It makes the page if there is none. Every other step needs it to be there. */
  makes?: true;
  /** The step it builds on: the take that is graded, the fact that is taken back, the text that is changed. Not asked for where that one wasn't done. */
  after?: number;
  /** Another page that it needs. */
  other?: string;
  /** Runs while no agent is connected. */
  alone?: true;
  /** The page is read right before it, as an agent does before a change. */
  reads?: true;
  send(hand: Hand, state: State): Promise<Reply>;
  /** What is different once it was done. */
  then(pages: Pages): void;
}
export const word = (text: string): string => text.match(/marker (\w+)/)?.[1] ?? cut(text, 60);
const markdown = (page: string, records: Records): string => `---\ntitle: ${JSON.stringify(page)}\ntype: ${records.get('type')}\nmood: ${JSON.stringify(records.get('mood'))}\n`
  + `tags: ${JSON.stringify(records.get('tags')!.split(', '))}\n---\n\n${records.get('text')}\n`;

/** The whole history. It follows from the seed alone, never from what an engine answered. */
export function plan({ random, seed }: Pick<Trial, 'random' | 'seed'>): Step[] {
  const steps: Step[] = [], now: Pages = new Map(), docs = new Set<string>(), names = shuffled(random, NAMES), papers = shuffled(random, DOCS), lines = new Map<string, { kind: Kept; page: string; text: string; step: number }>();
  /** The step that wrote the text of a page, or made a link. */
  const last = new Map<string, number>();
  const rev = () => steps.length + 1, live = () => pick(random, [...now.keys()]), withKind = (kind: Kept) => [...lines.values()].filter(one => one.kind === kind);
  const add = (step: Step) => { steps.push(step); step.then(now); };
  /** The page as it will be: a new text, and a header that keeps what it had and may get a tag more. */
  const written = (page: string): Records => {
    const old = now.get(page), tags = new Set([...old?.get('tags')?.split(', ') ?? [pick(random, TAGS)], ...(random() < 0.3 ? [pick(random, TAGS)] : [])]), other = now.size ? `\n\nSee [[${live()}]].` : '';
    const text = `${line(seed, page, rev())}\n\n${body(seed, page, rev(), between(random, 80, 1_500))}${random() < 0.3 ? other : ''}`;
    return new Map([['page', 'there'], ['name', page], ['title', page], ['type', old?.get('type') ?? pick(random, TYPES)], ['mood', pick(random, MOODS)], ['tags', [...tags].sort().join(', ')], ['text', text]]);
  };
  const put = (records: Records, page: string) => (pages: Pages) => { pages.set(page, new Map([...pages.get(page) ?? [], ...records])); };
  const save = (page: string) => {
    last.set(page, steps.length); const records = written(page), what = now.has(page) ? 'save it again, with a new text' : 'save';
    add({ what, makes: true, reads: true, request: { op: what, slug: page, rev: rev(), text: records.get('text') }, send: ({ brain, agent }, state) => brain.write(agent, page, markdown(page, records), state), then: put(records, page) });
  };
  const keep = (kind: Exclude<Kept, 'grade'>, page: string, text = line(seed, `${kind} on ${page}`, rev())) => {
    lines.set(text, { kind, page, text, step: steps.length });
    add({ what: `keep a ${kind}`, needs: kind, request: { op: `add a ${kind}`, slug: `${kind} ${word(text)}`, rev: rev(), text, record: kind, page },
      send: async ({ brain, agent, takes }) => { const reply = await brain.keep(kind, page, text, agent); if (kind === 'take') takes.set(text, reply); return reply; },
      then: pages => { pages.get(page)!.set(`${kind} ${word(text)}`, kind === 'date' ? `${DAY}: ${text}` : text); } });
  };
  /** Each does one thing, or first what it needs. */
  const kinds: Record<string, () => void> = {
    save: () => { const page = names.pop(); if (page) save(page); },
    // gbrain refuses to write over a page that has dates, unless they come back with it.
    'save again': () => { const dated = new Set(withKind('date').map(one => one.page)), page = pick(random, [...now.keys()].filter(page => !dated.has(page))); if (page) save(page); },
    edit: () => {
      const page = live(), old = now.get(page)!.get('text')!, from = old.split('\n')[0]!, to = line(seed, page, rev()), text = to + old.slice(from.length), after = last.get(page); last.set(page, steps.length);
      add({ what: 'change one sentence', after, reads: true, request: { op: 'edit', slug: page, rev: rev(), text }, send: ({ brain, agent }, state) => brain.change(agent, page, from, to, state), then: put(new Map([['text', text]]), page) });
    },
    fact: () => keep('fact', live()), take: () => keep('take', live()), date: () => keep('date', live()),
    'a fact with a bar': () => { const page = live(); keep('fact', page, `Open 9 | 17, ${line(seed, `fact on ${page}`, rev())}`); },
    grade: () => {
      if (!withKind('take').length) keep('take', live()); const { page, text, step: after } = withKind('take').pop()!, why = line(seed, `grade on ${page}`, rev()); lines.delete(text);
      add({ what: 'say how a take turned out', needs: 'grade', after, request: { op: 'add a grade', slug: `grade ${word(why)}`, rev: rev(), text: why, record: 'grade', page, as: VERDICT },
        send: ({ brain, takes }) => brain.grade(page, takes.get(text)!, why), then: pages => { pages.get(page)!.set(`grade ${word(why)}`, `${VERDICT}: ${text}: ${why}`); } });
    },
    forget: () => {
      if (!withKind('fact').length) keep('fact', live()); const { page, text, step: after } = pick(random, withKind('fact')); lines.delete(text);
      const request = { slug: `fact ${word(text)}`, record: 'fact', page } as const;
      add({ what: 'take a fact back', needs: 'fact', after, request: { op: 'forget', rev: null, ...request }, send: ({ brain, agent, facts }) => brain.forget(agent, page, text, facts.find(one => one.page === page && one.text.includes(text))?.id), then: pages => { pages.get(page)!.delete(`fact ${word(text)}`); } });
      // What was taken back stays away, also when somebody says the same words again. The engine refuses them.
      if (random() < 0.5) add({ what: 'say again what was taken back', needs: 'fact', after: steps.length - 1, request: { op: 'add a fact', rev: rev(), text, ...request }, send: ({ brain, agent }) => brain.keep('fact', page, text, agent), then: () => {} });
    },
    link: () => {
      const [from, to] = shuffled(random, [...now.keys()]) as [string, string], kind = pick(random, KINDS), name = `link ${kind} ${to}`, there = now.get(from)!.has(name), after = there ? last.get(`${name} on ${from}`) : undefined; last.set(`${name} on ${from}`, steps.length);
      add({ what: there ? `take away the link to ${to}` : `link it to ${to}`, needs: 'link', other: to, after, request: { op: there ? 'unlink' : 'link', slug: `${name} on ${from}`, rev: there ? null : rev(), text: kind, record: 'link', page: from },
        send: ({ brain, agent }) => brain.link(agent, from, to, kind, !there), then: pages => { const page = pages.get(from)!; if (there) page.delete(name); else page.set(name, 'there'); } });
    },
    tag: () => {
      const page = live(), tag = `extra-${rev()}`;
      add({ what: `tag it ${tag}`, needs: 'tag', request: { op: 'tag', slug: `${tag} on ${page}`, rev: rev(), text: tag, record: 'tag', page }, send: ({ brain, agent }) => brain.tag(agent, page, tag),
        then: pages => { const records = pages.get(page)!; records.set('tags', [...records.get('tags')!.split(', '), tag].sort().join(', ')); } });
    },
    remove: () => {
      if (now.size < 5) return; const page = live(); docs.delete(page); for (const [text, one] of lines) if (one.page === page) lines.delete(text);
      add({ what: 'delete', reads: true, request: { op: 'delete', slug: page, rev: null }, send: ({ brain, agent }, { revision }) => brain.remove(agent, page, revision),
        then: pages => { pages.delete(page); for (const records of pages.values()) for (const kind of KINDS) records.delete(`link ${kind} ${page}`); } });
    },
    // The person's documents: a new one, one with a new text, and the others as they are.
    import: () => {
      const dated = new Set(withKind('date').map(one => one.page)), page = papers.pop() ?? pick(random, [...docs].filter(doc => !dated.has(doc))); if (!page) return; docs.add(page); last.set(page, steps.length); const records = written(page), all = [...docs];
      add({ what: `import ${all.length} documents, of which this one is new or has a new text`, needs: 'import', makes: true, alone: true, request: { op: 'import', slug: page, rev: rev(), text: records.get('text') }, then: put(records, page),
        send: async ({ trial, brain, now }) => {
          const folder = join(brain.home, 'docs'); rmSync(folder, { recursive: true, force: true });
          for (const doc of all) {
            const says = doc === page ? records : now(doc); if (says) { mkdirSync(dirname(join(folder, doc)), { recursive: true }); writeFileSync(join(folder, `${doc}.md`), markdown(doc, says)); }
          }
          const reply = await brain.bring(folder); trial.say('import', { code: null, out: reply.text }); return reply;
        } });
    },
    'open again': () => add({ what: 'the agent goes and comes back', alone: true, request: { op: 'open', slug: '', rev: null }, send: async () => ({ ok: true, text: '' }), then: () => {} }),
    cleanup: () => add({ what: 'the nightly cleanup', needs: 'cleanup', alone: true, request: { op: 'cleanup', slug: '', rev: null }, send: async ({ trial }) => { await trial.dream(); return { ok: true, text: '' }; }, then: () => {} }),
  };
  for (let i = 0; i < 5; i++) kinds.save!();
  // Everything once in seeded order, then more of what people do all day.
  for (const kind of shuffled(random, Object.keys(kinds))) kinds[kind]!();
  while (steps.length < STEPS) kinds[pick(random, ['save', 'save again', 'save again', 'edit', 'edit', 'fact', 'fact', 'take', 'grade', 'date', 'link', 'link', 'forget', 'remove', 'import'])]!();
  return steps.slice(0, STEPS);
}

/** What one answer says of one page. `kinds`: it shows all there is of these. `composed`: an accent and its letter may have become one character. */
interface Part { kinds: string[]; records: Records; composed?: boolean }
const PAGE = ['page', 'title', 'type', 'mood', 'tags', 'text'], kindOf = (record: string) => record.split(' ')[0]!;
function recordsOf({ whole, title, type }: Told, there: string): [string, string][] {
  const [, header, text] = whole.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [undefined, '', whole], { mood = '', tags = [] } = (Bun.YAML.parse(header!) ?? {}) as { mood?: unknown; tags?: unknown };
  return [['page', there], ['title', title], ['type', type], ['mood', String(mood)], ['tags', (Array.isArray(tags) ? tags : [tags]).map(String).sort().join(', ')], ['text', text!.trim()]];
}
/** One answer, page by page. `names`: every page that the history has named so far. */
function partsOf({ pages, at, all, beside = [], of, links }: Answer, names: ReadonlySet<string>): Map<string, Part> {
  const parts = new Map<string, Part>(), add = (page: string, kinds: readonly string[], records: readonly (readonly [string, string])[] = [], composed?: boolean) => {
    const part: Part = parts.get(page) ?? { kinds: [], records: new Map(), composed }; parts.set(page, part); part.kinds.push(...kinds);
    // What is there twice has to be seen twice.
    for (const [name, value] of records) part.records.set(name, part.records.has(name) ? `${part.records.get(name)}, and again: ${value}` : value);
  };
  for (const [page, one] of [...pages ?? [], ...at ?? []]) {
    // Its deletion doesn't explain that no agent gets it: the command line, which was asked after the agent, still shows it.
    const there = one?.hidden ? 'there, and no agent gets it' : 'there'; if (!one) add(page, ['page']); else if (one.unread) add(page, ['page'], [['page', there]]);
    else if (one.told) add(page, PAGE, recordsOf(one.told, there), one.composed); else add(page, ['page', 'text'], [['page', there], ['text', one.body.trim()]], one.composed);
  }
  // An export knows a page by its title. The name of its file has to be that of the page, but for the accents.
  for (const [page, one] of pages ?? []) if (one) add(page, ['name'], [['name', withoutAccents(one.place) === withoutAccents(page) ? page : one.place]]);
  if (all) for (const page of names) if (!parts.has(page)) add(page, ['page']);
  const lines = Map.groupBy(beside, one => one.page);
  if (of) for (const page of of.page === undefined ? new Set([...names, ...lines.keys()]) : [of.page]) add(page, of.kinds, (lines.get(page) ?? []).map(({ kind, text, as }) => [`${kind} ${word(text)}`, as ? `${as}: ${text}` : text]));
  if (links) add(links.page, ['link'], links.links.map(link => [`link ${link}`, 'there'])); return parts;
}

/** A record as it should be and as it is. */
interface Compared { page: string; record: string; should?: string; is?: string; same: boolean }
/** The step after which it was seen. Half a step less: right before that one. */
type Difference = Compared & { step: number };
const side = (step: number) => Number.isInteger(step) ? 'after' : 'right before';
const key = (step: number, page: string, record: string) => `${step} ${page} ${record}`, pageOf = ({ request }: Step) => request.page ?? request.slug;
interface Played {
  /** Each time a record is wrong in a new way. */
  wrong: Difference[];
  /** What was shown after each step, record by record, and which kinds were looked at: an engine is only named for what it showed at that moment. */
  seen: Map<string, string | undefined>;
  /** What became of each step. One that isn't in here wasn't reached. */
  became: Map<number, 'done' | 'refused' | 'ended the program' | 'left open' | 'left out'>;
  /** The last words of the program, where it ended by itself. */
  ended: Map<number, string>;
  /** Why the history ended early here. What was found until then stands. */
  stopped?: unknown;
}
/** One way in which the requests without a clear answer can have gone: which of them were done by now, and what all pages say then. */
interface World { done: ReadonlySet<number>; pages: Pages }
/** Ten such requests at once can have gone in 1,024 ways. An engine that leaves more of them open can't be compared. */
const MOST = 1_024;

/** The history on one engine. */
async function play(trial: Trial, steps: readonly Step[]): Promise<Played> {
  const { brain, journal } = trial, played: Played = { wrong: [], seen: new Map(), became: new Map(), ended: new Map() };
  /** Pages that were found missing, or still there after their deletion: they aren't looked at any more. And pages on which a request got no clear answer. */
  const lost = new Set<string>(), unsure = new Set<string>(), names = new Set<string>();
  /** As long as every request gets a clear answer there is one. */
  let worlds: World[] = [{ done: new Set(), pages: new Map() }];
  const hand: Hand = { trial, brain, agent: undefined as unknown as Agent, takes: new Map(), facts: [], now: page => lost.has(page) || unsure.has(page) ? undefined : worlds[0]!.pages.get(page) };
  /** That an engine can't show something is no loss. */
  const canShow = (kind: string) => ['page', 'name', 'title', 'type', 'text'].includes(kind) || brain.can.includes((['mood', 'tags'].includes(kind) ? 'header' : kind) as Skill);

  /** What is wrong now, and how. The same is said once; something else, or the same after it was right again, is said too. */
  const known = new Map<string, string>();
  const note = (step: number, one: Compared) => {
    const { page, record, should, is, same } = one, name = `${page} ${record}`, how = JSON.stringify([should ?? null, is ?? null]); played.seen.set(key(step, page, record), is);
    if (same) known.delete(name); else if (known.get(name) !== how) { known.set(name, how); played.wrong.push({ ...one, step }); if (record === 'page') lost.add(page); }
  };
  const compare = (page: string, { kinds, records, composed }: Part, asked?: Records): Compared[] => {
    const isPage = kinds.includes('page'), spelled = (text?: string) => composed ? text?.normalize('NFC') : text;
    // Where one has the page and the other doesn't, nothing else is compared. What was wrong before may be right now.
    const all = isPage && !asked === records.has('page') ? ['page'] : [...isPage ? ['page'] : [], ...asked?.keys() ?? [], ...records.keys(), ...[...known.keys()].filter(name => name.startsWith(`${page} `)).map(name => name.slice(page.length + 1))];
    return [...new Set(all)].filter(record => kinds.includes(kindOf(record))).map(record => { const should = asked?.get(record), is = records.get(record); return { page, record, should, is, same: spelled(should) === spelled(is) }; });
  };
  /** Where every answer goes, before the next question is asked: it is compared with each world, and what is wrong in the one that comes closest is noted. One that agrees on which pages are there comes closer than any that doesn't. */
  const door = (step: number): Tell => answer => {
    hand.facts.push(...(answer.beside ?? []).filter(({ kind }) => kind === 'fact')); const parts = [...partsOf(answer, names)].filter(([page]) => !lost.has(page));
    for (const [page, part] of parts) { part.kinds = part.kinds.filter(canShow); for (const kind of part.kinds) played.seen.set(key(step, page, kind), undefined); }
    const views = worlds.map(({ done, pages }) => { const all = parts.flatMap(([page, part]) => compare(page, part, pages.get(page))); return { done, all, wrong: all.reduce((sum, { same, record }) => sum + (same ? 0 : record === 'page' ? 1_000 : 1), 0) }; });
    const least = Math.min(...views.map(({ wrong }) => wrong)), closest = views.filter(({ wrong }) => wrong === least); for (const one of closest[0]!.all) note(step, one);
    // What was done stays done, and what wasn't may still be: the worlds that one of these can become are left.
    worlds = worlds.filter(({ done }) => closest.some(one => one.done.isSubsetOf(done)));
  };
  /** Looks for each of these pages by a word that only its text has, where it is there with that word in every way that is left. */
  const seek = async (step: number, pages: readonly string[]) => {
    for (const page of pages) {
      const texts = lost.has(page) ? [] : worlds.map(({ pages }) => pages.get(page)?.get('text') ?? ''), only = word(texts[0] ?? ''); if (!only || !texts.every(text => text.includes(only))) continue;
      const found = (await brain.search(hand.agent, only)).some(hit => hit.place === page && hit.text.includes(only));
      note(step, { page, record: 'search', should: 'finds it', is: found ? 'finds it' : "doesn't find it", same: found });
    }
  };
  /** The pages that are read after a step, or all of them. */
  const look = async (step: number, some?: readonly (string | undefined)[]) => { hand.facts = []; await brain.told(hand.agent, [...names].filter(page => !lost.has(page) && (!some || some.includes(page))), door(step)); };
  /** Whether a step makes sense here: what it needs was asked for, wasn't refused and isn't known to be lost. */
  const possible = (step: Step) => (!step.needs || brain.can.includes(step.needs)) && (step.after === undefined || played.became.get(step.after) === 'done') && !known.has(`${pageOf(step)} ${step.request.slug}`)
    && [pageOf(step), step.other].every(page => !page || (step.makes ? !lost.has(page) && !unsure.has(page) : hand.now(page)));
  /** Asks for one step. */
  const ask = async (n: number, step: Step, page: string) => {
    if (step.alone) await hand.agent.close();
    if (page) names.add(page); let reply: Reply, sent = false; played.became.set(n, 'left open');
    const leaveOpen = () => {
      if (!page) return; unsure.add(page);
      for (const { done, pages } of [...worlds]) { const copy = new Map([...pages].map(([name, records]) => [name, new Map(records)])); step.then(copy); worlds.push({ done: new Set([...done, n]), pages: copy }); }
      if (worlds.length > MOST) throw new NotTested(`${brain.engine} left more than ten requests without a clear answer`);
    };
    try {
      const state: State = step.reads ? await brain.state(hand.agent, page, door(n - 0.5)) : { live: true }, { unclear } = state; if (unclear !== undefined || lost.has(page)) played.became.set(n, 'left out');
      if (unclear !== undefined) throw new Error(`can't read ${page}: ${cut(unclear, 300)}`); if (lost.has(page)) return;   // so nothing was asked for
      sent = true; reply = step.request.slug ? (await journal.ask(step.request, () => step.send(hand, state))).reply : await step.send(hand, state);
    } catch (error) {
      if (!(error instanceof Died)) throw error;   // nobody killed it: it ended by itself, over this request or before it came
      played.became.set(n, 'ended the program'); played.ended.set(n, error.message.replace(/^the \w+ ended before it answered: /, '')); if (sent && !(error instanceof NeverSent)) leaveOpen(); hand.agent = await brain.agent(); return;
    }
    if (step.alone) hand.agent = await brain.agent();
    if (reply.undecided) { leaveOpen(); return; }
    if (reply.ok) for (const { pages } of worlds) step.then(pages); played.became.set(n, reply.ok ? 'done' : 'refused');
  };
  try {
    hand.agent = await brain.agent();
    for (const [n, step] of steps.entries()) {
      const page = pageOf(step); if (possible(step)) await ask(n, step, page); else played.became.set(n, 'left out');
      await look(n, step.alone || step.request.op === 'delete' || n % 5 === 4 ? undefined : [page, step.other]); await seek(n, [step.request.slug]);
    }
    const last = steps.length - 1; await hand.agent.close(); hand.agent = await brain.agent();
    // What is still open may be done while it is read, now that the brain was opened again. A second reading has to bear out what the first one showed of it.
    if (unsure.size) { await Bun.sleep(2_000); await look(last); } await look(last); await hand.agent.close();
    await brain.everything(door(last)); hand.agent = await brain.agent(); await seek(last, [...names]); await hand.agent.close();
  } catch (error) { played.stopped = error; }
  return played;
}

export async function same(...trials: Trial[]): Promise<void> {
  const [first] = trials as [Trial], steps = plan(first), played = await Promise.all(trials.map(trial => play(trial, steps))), all = trials.map((_, i) => i);
  const list = (of: readonly number[]) => of.map(i => trials[i]!.brain.engine).join(' and '), shown = (text?: string) => text === undefined ? 'nothing' : JSON.stringify(cut(text, 160));
  const at = (n: number) => `step ${n + 1} of ${steps.length}: ${steps[n]!.what}, on ${pageOf(steps[n]!) || 'no page'}`;
  // Engines that were asked for the same and are wrong since the same step share a line.
  const groups = Map.groupBy(played.flatMap(({ wrong }, i) => wrong.map(one => ({ ...one, i }))).sort((a, b) => a.step - b.step), one => JSON.stringify([one.step, one.page, one.record, one.should ?? null]));
  for (const group of groups.values()) {
    const { step, page, record, should } = group[0]!, others = all.filter(i => !group.some(one => one.i === i) && played[i]!.seen.has(key(step, page, kindOf(record))) && played[i]!.seen.get(key(step, page, record)) === should);
    // A long text is shown from where the two part.
    const part = Math.min(...group.map(({ is }) => common(should ?? '', is ?? ''))), from = part > 40 ? part - 20 : 0;
    const what = `${group.map(({ i, is }) => `${list([i])} has ${shown(is?.slice(from))}`).join(', ')}; asked for: ${shown(should?.slice(from))}${others.length ? `, as on ${list(others)}` : ''}`;
    first.findings.push({ check: 'same', slug: `${page} ${record}:`, what, during: `first seen ${side(step)} ${at(Math.ceil(step))}` });   // not with `add`, which says a thing once
  }
  for (const [n, step] of steps.entries()) {
    const who = (how: string) => all.filter(i => played[i]!.became.get(n) === how), did = who('done'), not = who('refused'), also = did.length ? `; ${list(did)} did the same step` : '';
    for (const i of all) { const words = played[i]!.ended.get(n); if (words !== undefined) first.findings.push({ check: 'same', slug: pageOf(step), what: `${list([i])} ended by itself: ${cut(words, 200) || 'it said nothing'}${also}`, during: `at ${at(n)}` }); }
    if (did.length && not.length) first.apart.push(`${at(n)}: ${list(did)} did it, ${list(not)} refused`);
  }
  for (const [i, { became, stopped }] of played.entries()) {
    const count = (how?: string) => [...steps.keys()].filter(n => became.get(n) === how).length;
    first.said.push(`${list([i])}: ${count('done')} of ${steps.length} steps acknowledged${['refused', 'ended the program', 'left open', 'left out', undefined].map(how => count(how) ? `, ${count(how)} ${how ?? 'not reached'}` : '').join('')}${stopped ? `, then: ${cut(String(stopped), 200)}` : ''}`);
  }
  const stop = played.find(({ stopped }) => stopped)?.stopped; if (!stop) return;
  // What was found stands, whatever ended the history.
  throw first.findings.length ? new NotTested(`the history ended early: ${cut(String(stop), 600)}`) : stop;
}
