// same: one history of saves, edits, facts, links, imports and deletes, the same on every engine given. After each step its page is read back,
// with its header and everything beside it, and every page after a delete, an import, a cleanup, each fifth step and at the end. They have to
// say what was asked for, and so the same on all engines.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Died, NeverSent, type Agent, type Reply } from '../agent.ts';
import type { Brain, Skill, Told } from '../gbrain.ts';
import { NAMES } from '../history.ts';
import { DAY, VERDICT, type Kept, type Request } from '../journal.ts';
import { common } from '../judge.ts';
import { between, body, cut, line, pick, shuffled } from '../text.ts';
import { NotTested, type Trial } from '../trial.ts';

/** Names of the person's own documents: an import makes page names of its own from letters like \u00e9. */
const DOCS = ['plans/spring', 'trips/lake', 'trips/hills', 'letters/baker'];
const STEPS = 45, KINDS = ['discusses', 'advises', 'attended'], TYPES = ['note', 'person', 'company', 'project'], TAGS = ['harbor', 'boats', 'to-do', '2026', 'caf\u00e9'];
const MOODS = ['calm', 'half: full', '007', DAY, 'no', '"quoted" #1', '\u6e2f'];
/** What a page says, record by record. The name of a fact, take, grade or date is the word that only it has. */
type Records = Map<string, string>;
type Pages = Map<string, Records>;
interface Hand {
  trial: Trial; brain: Brain; agent: Agent;
  /** What was answered when a take was kept: its grade needs the number. */
  takes: Map<string, Reply>;
  /** Whether nothing more is asked of a page: it was found missing, or a request on it is open. */
  closed(page: string): boolean;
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
  send(hand: Hand): Promise<Reply>;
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
    return new Map([['page', 'there'], ['title', page], ['type', old?.get('type') ?? pick(random, TYPES)], ['mood', pick(random, MOODS)], ['tags', [...tags].sort().join(', ')], ['text', text]]);
  };
  const put = (records: Records, page: string) => (pages: Pages) => { pages.set(page, new Map([...pages.get(page) ?? [], ...records])); };
  const save = (page: string) => {
    last.set(page, steps.length); const records = written(page), what = now.has(page) ? 'save it again, with a new text' : 'save';
    add({ what, makes: true, request: { op: what, slug: page, rev: rev(), text: records.get('text') }, send: ({ brain, agent }) => brain.write(agent, page, markdown(page, records)), then: put(records, page) });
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
      add({ what: 'change one sentence', after, request: { op: 'edit', slug: page, rev: rev(), text }, send: ({ brain, agent }) => brain.change(agent, page, from, to), then: put(new Map([['text', text]]), page) });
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
      add({ what: 'take a fact back', needs: 'fact', after, request: { op: 'forget', rev: null, ...request }, send: ({ brain, agent }) => brain.forget(agent, page, text), then: pages => { pages.get(page)!.delete(`fact ${word(text)}`); } });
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
      add({ what: 'delete', request: { op: 'delete', slug: page, rev: null }, send: async ({ brain, agent }) => brain.remove(agent, page, (await brain.state(agent, page))?.revision),
        then: pages => { pages.delete(page); for (const records of pages.values()) for (const kind of KINDS) records.delete(`link ${kind} ${page}`); } });
    },
    // The person's documents: a new one, one with a new text, and the others as they are.
    import: () => {
      const dated = new Set(withKind('date').map(one => one.page)), page = papers.pop() ?? pick(random, [...docs].filter(doc => !dated.has(doc))); if (!page) return; docs.add(page); last.set(page, steps.length); const records = written(page), all = [...docs];
      add({ what: `import ${all.length} documents, of which this one is new or has a new text`, needs: 'import', makes: true, alone: true, request: { op: 'import', slug: page, rev: rev(), text: records.get('text') }, then: put(records, page),
        send: async ({ trial, brain, closed }) => {
          const folder = join(brain.home, 'docs'); rmSync(folder, { recursive: true, force: true });
          for (const doc of all) if ((asked.get(trial)!.has(doc) && !closed(doc)) || doc === page) {
            mkdirSync(dirname(join(folder, doc)), { recursive: true }); writeFileSync(join(folder, `${doc}.md`), markdown(doc, doc === page ? records : asked.get(trial)!.get(doc)!));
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
/** What each engine was asked for and accepted: what it should say now. */
const asked = new WeakMap<Trial, Pages>();

function recordsOf({ whole, title, type, beside, links }: Told): Records {
  const [, header, text] = whole.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [undefined, '', whole], { mood = '', tags = [] } = (Bun.YAML.parse(header!) ?? {}) as { mood?: unknown; tags?: unknown };
  const records: Records = new Map([['page', 'there'], ['title', title], ['type', type], ['mood', String(mood)], ['tags', (Array.isArray(tags) ? tags : [tags]).map(String).sort().join(', ')], ['text', text!.trim()]]);
  // What is there twice has to be seen twice.
  const add = (name: string, value: string) => records.set(name, records.has(name) ? `${records.get(name)}, and again: ${value}` : value);
  for (const { kind, text, as } of beside) add(`${kind} ${word(text)}`, [as, text].filter(Boolean).join(': '));
  for (const link of links) add(`link ${link}`, 'there'); return records;
}
/** What one engine showed of one record after one step, where that isn't what it was asked for. */
interface Difference { step: number; page: string; record: string; should?: string; is?: string }
interface Played {
  /** Each time a record is wrong in a new way, with the first step after which it was. */
  wrong: Difference[];
  /** What was shown after each step, page by page: an engine is only named for what it showed at that moment. */
  seen: Map<string, string | undefined>;
  /** What became of each step. One that isn't in here wasn't reached. */
  became: Map<number, 'done' | 'refused' | 'ended the program' | 'left open' | 'left out'>;
  /** The last words of the program, where it ended by itself. */
  ended: Map<number, string>;
  /** Why the history ended early here. What was found until then stands. */
  stopped?: unknown;
}
/** Whether an engine can show such a record: that it shows none means nothing otherwise. */
const shows = (brain: Brain, record: string) => ['page', 'title', 'type', 'text', 'search'].includes(record) || brain.can.includes(['mood', 'tags'].includes(record) ? 'header' : record.split(' ')[0] as Skill);
const place = (step: number, page: string, record: string) => `${step} ${page} ${record}`, pageOf = ({ request }: Step) => request.page ?? request.slug;

/** The history on one engine. */
async function play(trial: Trial, steps: readonly Step[]): Promise<Played> {
  const { brain, journal } = trial, should: Pages = new Map(), names = new Set<string>(), lost = new Set<string>(); asked.set(trial, should);
  const played: Played = { wrong: [], seen: new Map(), became: new Map(), ended: new Map() }, hand: Hand = { trial, brain, agent: undefined as unknown as Agent, takes: new Map(), closed: page => lost.has(page) || isOpen(page) };
  /** What is wrong now, record by record, and how. The same is said once; something else, or the same after it was right again, is said too. */
  const known = new Map<string, string>();
  /** Requests whose end nobody knows, and what the pages should be like if they were done after all. Nothing more is asked of such a page, and it is still read. */
  const open: { page: string; pages: Pages }[] = [], isOpen = (page: string) => open.some(one => one.page === page);
  /** The page whose deletion is open that this record links to, if there is one. */
  const undecided = (record: string) => open.find(one => record.startsWith('link ') && record.endsWith(` ${one.page}`) && !one.pages.has(one.page))?.page;
  /** Read pages back. After a step that wrote the text of a page, that page is also looked for by a word that only this text has. */
  const look = async (step: number, pages: readonly string[], written?: string, last = false) => {
    const there = await brain.told(hand.agent, pages);
    const note = (page: string, { record, should, is, same }: { record: string; should?: string; is?: string; same: boolean }) => {
      const key = `${page} ${record}`, how = JSON.stringify([should ?? null, is ?? null]); played.seen.set(place(step, page, record), is);
      if (same) known.delete(key); else if (known.get(key) !== how) { known.set(key, how); played.wrong.push({ step, page, record, should, is }); if (record === 'page') lost.add(page); }
    };
    for (const page of pages) {
      const told = there.get(page), is = told && recordsOf(told), spelled = (text?: string) => told?.composed ? text?.normalize('NFC') : text;
      const against = (right?: Records) => [...right && is ? new Set([...right.keys(), ...is.keys()]) : ['page']].filter(record => shows(brain, record)).map(record => {
        const b = is?.get(record), to = undecided(record);
        // A deletion that is open takes the links to its page away, or leaves both. While it may still be at work a link can be there or not; at the end it has to fit the page.
        const a = to && last && !there.has(to) ? undefined : right?.get(record); return { record, should: a, is: b, same: spelled(a) === spelled(b) || (!!to && !last && b === undefined) };
      });
      // An open request was done or it wasn't, never by halves: the page is all of one or all of the other.
      const may = [should, ...open.filter(one => one.page === page).map(one => one.pages)].map(pages => pages.get(page)), fit = may.filter(right => !right === !is), wrongs = (all: ReturnType<typeof against>) => all.filter(one => !one.same).length;
      const all = (fit.length ? fit : may).map(against).sort((a, b) => wrongs(a) - wrongs(b))[0]!;
      for (const one of all) note(page, one);
      // What nobody asked for and isn't there any more is right again.
      for (const key of known.keys()) if (key.startsWith(`${page} `) && key !== `${page} search` && !all.some(one => key === `${page} ${one.record}`)) known.delete(key);
    }
    const told = written && !isOpen(written) ? there.get(written) : undefined, text = told && should.get(written!)?.get('text');
    if (told && text) { const found = (await brain.search(hand.agent, word(text))).some(hit => hit.place === told.place); note(written!, { record: 'search', should: 'finds it', is: found ? 'finds it' : "doesn't find it", same: found }); }
  };
  /** Whether a step makes sense here: what it needs was asked for, wasn't refused and isn't known to be lost. */
  const possible = (step: Step) => (!step.needs || brain.can.includes(step.needs)) && (step.after === undefined || played.became.get(step.after) === 'done') && !known.has(`${pageOf(step)} ${step.request.slug}`)
    && [pageOf(step), step.other].every(page => !page || (!hand.closed(page) && (step.makes || should.has(page))));
  try {
    hand.agent = await brain.agent();
    /** Asks for one step. */
    const ask = async (n: number, step: Step, page: string) => {
      if (step.alone) await hand.agent.close();
      if (page) names.add(page); let reply: Reply; played.became.set(n, 'left open');
      const leaveOpen = () => { const pages = new Map([...should].map(([name, records]) => [name, new Map(records)])); step.then(pages); open.push({ page, pages }); };
      try { reply = step.request.slug ? (await journal.ask(step.request, () => step.send(hand))).reply : await step.send(hand); }
      catch (error) {
        if (!(error instanceof Died)) throw error;   // nobody killed it: it ended by itself, over this request or before it came
        played.became.set(n, 'ended the program'); played.ended.set(n, error.message.replace(/^the \w+ ended before it answered: /, '')); if (!(error instanceof NeverSent)) leaveOpen(); hand.agent = await brain.agent(); return;
      }
      if (step.alone) hand.agent = await brain.agent();
      if (reply.undecided) { leaveOpen(); return; }
      if (reply.ok) for (const pages of [should, ...open.map(one => one.pages)]) step.then(pages); played.became.set(n, reply.ok ? 'done' : 'refused');
    };
    for (const [n, step] of steps.entries()) {
      const page = pageOf(step); if (possible(step)) await ask(n, step, page); else played.became.set(n, 'left out');
      const every = step.alone || step.request.op === 'delete' || n % 5 === 4; await look(n, [...names].filter(one => !lost.has(one) && (every || one === page || one === step.other)), step.request.slug);
    }
    await hand.agent.close(); hand.agent = await brain.agent(); if ([...names].some(page => undecided(`link ${page}`))) await Bun.sleep(2_000);   // for what a deletion left to do when the brain was opened
    await look(steps.length - 1, [...names].filter(page => !lost.has(page)), undefined, true); await hand.agent.close();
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
    const { step, page, record, should } = group[0]!, key = place(step, page, record), others = all.filter(i => !group.some(one => one.i === i) && played[i]!.seen.has(place(step, page, 'page')) && shows(trials[i]!.brain, record) && played[i]!.seen.get(key) === should);
    // A long text is shown from where the two part.
    const part = Math.min(...group.map(({ is }) => common(should ?? '', is ?? ''))), from = part > 40 ? part - 20 : 0;
    const what = `${group.map(({ i, is }) => `${list([i])} has ${shown(is?.slice(from))}`).join(', ')}; asked for: ${shown(should?.slice(from))}${others.length ? `, as on ${list(others)}` : ''}`;
    first.findings.push({ check: 'same', slug: `${page} ${record}:`, what, during: `first seen after ${at(step)}` });   // not with `add`, which says a thing once
  }
  for (const [n, step] of steps.entries()) {
    const who = (how: string) => all.filter(i => played[i]!.became.get(n) === how), did = who('done'), not = who('refused'), also = did.length ? `; ${list(did)} did the same step` : '';
    for (const i of all) { const words = played[i]!.ended.get(n); if (words !== undefined) first.findings.push({ check: 'same', slug: pageOf(step), what: `${list([i])} ended by itself: ${cut(words, 200) || 'it said nothing'}${also}`, during: `at ${at(n)}` }); }
    if (did.length && not.length) first.apart.push(`${at(n)}: ${list(did)} did it, ${list(not)} refused`);
  }
  for (const [i, { became, stopped }] of played.entries()) {
    const count = (how?: string) => [...steps.keys()].filter(n => became.get(n) === how).length;
    first.said.push(`${list([i])}: ${count('done')} of ${steps.length} steps done${['refused', 'ended the program', 'left open', 'left out', undefined].map(how => count(how) ? `, ${count(how)} ${how ?? 'not reached'}` : '').join('')}${stopped ? `, then: ${cut(String(stopped), 200)}` : ''}`);
  }
  const stop = played.find(({ stopped }) => stopped)?.stopped; if (!stop) return;
  // What was found stands, whatever ended the history.
  throw first.findings.length ? new NotTested(`the history ended early: ${cut(String(stop), 600)}`) : stop;
}
