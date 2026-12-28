// The controls: each planted fault is found, and named for what it is. A judge that finds nothing here is worth nothing.
import { expect, setDefaultTimeout, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Died, NeverSent, refuses } from './agent.ts';
import { Journal, type Entry, type Kept, type Reading, type Story } from './journal.ts';
import { askable, found, judge, seePages, seeRecords, type Finding, type Hit, type Pages, type Shown, type Sight } from './judge.ts';
import { body, cut, errorLine, hide, line, marker, rng, withoutAddresses } from './text.ts';
setDefaultTimeout(30_000);   // on a busy machine

const S = 'seed-1';
/** The requests as they stand in the file on disk, line by line: it has to say all of them, and how they ended. */
function run(work: (j: Journal) => void): Story {
  const dir = mkdtempSync(join(tmpdir(), 'crash-test-')), path = join(dir, 'journal'), j = Journal.create(path), entries: Entry[] = [];
  try {
    try { work(j); } finally { j.close(); } for (const line of readFileSync(path, 'utf8').trim().split('\n')) { const row = JSON.parse(line) as Entry; if (row.n !== undefined) entries[row.n] = { ...entries[row.n], ...row }; }
    return { entries, readings: j.readings };
  } finally { rmSync(dir, { recursive: true }); }
}
type Said = 'ok' | 'refused' | null;
const save = (j: Journal, slug: string, rev: number, answer: Said = 'ok', base?: string, made?: string) => {
  const e = j.sent({ op: 'save', slug, rev, base }); if (answer) j.answered(e, answer, undefined, made); return e;
};
const remove = (j: Journal, slug: string) => j.answered(j.sent({ op: 'delete', slug, rev: null }), 'ok');
const pages = (texts: Record<string, string>): Pages => new Map(Object.entries(texts).map(([slug, body]) => [slug, { body, place: slug }]));
const names = (findings: readonly Finding[]) => findings.map(f => `${f.check}: ${f.slug}`);
/** What was read after everything else. */
const last = (story: Story, sights: readonly Sight[]): Story => ({ ...story, readings: [...story.readings, ...sights.map((sight): Reading => ({ ...sight, from: Infinity, to: Infinity, during: 'at the end' }))] });
const everyPage = ({ entries }: Story, now: Pages, where?: (slug: string) => string) => seePages(S, entries, new Map([...entries.filter(entry => !entry.record).map(entry => entry.slug), ...now.keys()].map(slug => [slug, now.get(slug)])), where);
const judged = (story: Story, now: Pages, where?: (slug: string) => string) => names(judge(last(story, everyPage(story, now, where))));
const wrong = (story: Story, texts: Record<string, string>) => judged(story, pages(texts));

const story = run(j => { save(j, 'a', 1); save(j, 'a', 2); save(j, 'b', 1); remove(j, 'b'); save(j, 'c', 1); });
const right = { a: body(S, 'a', 2), c: body(S, 'c', 1) };
test('a brain that kept its word has no findings', () => expect(wrong(story, right)).toEqual([]));
test('a lost page', () => expect(wrong(story, { a: right.a })).toEqual(['kept: c']));
test('a page back at an older revision', () => expect(wrong(story, { ...right, a: body(S, 'a', 1) })).toEqual(['kept: a']));
test('a deleted page that came back', () => expect(wrong(story, { ...right, b: body(S, 'b', 1) })).toEqual(['gone: b']));
test('a page half old and half new', () => expect(wrong(story, { ...right, a: body(S, 'a', 2).slice(0, 80) + body(S, 'a', 1).slice(80) })).toEqual(['whole: a']));
test('an empty page', () => expect(wrong(story, { ...right, c: '' })).toEqual(['whole: c']));
test('one changed character', () => expect(wrong(story, { ...right, c: right.c.replace('Marker', 'marker') })).toEqual(['whole: c']));
test('accents written as one character are the same text only after an import that writes them so', () => {
  const rev = [1, 2, 3, 4, 5, 6, 7, 8, 9].find(rev => /e\u0301/.test(body(S, 'd', rev, 2_000)))!, typed = body(S, 'd', rev, 2_000), entries = run(j => { j.answered(j.sent({ op: 'save', slug: 'd', rev, size: 2_000 }), 'ok'); });
  const page = { body: typed.normalize('NFC'), place: 'd' };
  expect(judged(entries, new Map([['d', page]]))).toEqual(['whole: d']);
  expect(judged(entries, new Map([['d', { ...page, composed: true }]]))).toEqual([]);
  expect(judged(entries, new Map([['d', { ...page, body: `${page.body}.`, composed: true }]]))).toEqual(['whole: d']);
});
test('a page nobody saved', () => expect(wrong(story, { ...right, z: 'hello' })).toEqual(['nothing invented: z']));
test('a moved page that still has its old name', () => {
  const moved = (slug: string) => slug === 'a' ? 'archive/a' : slug;
  expect(judged(story, pages(right), moved)).toEqual(['kept: a']);
  expect(judged(story, new Map([...pages(right)].map(([slug, page]) => [slug, { ...page, place: moved(slug) }])), moved)).toEqual([]);
});
test('a page whose file has a name that differs from its own by its accents only is at its place, one with other letters is not', () => {
  const named = (place: string) => judged(story, new Map([...pages(right)].map(([slug, page]) => [slug, { ...page, place: slug === 'a' ? place : slug }])), slug => slug === 'a' ? 'caf\u00e9' : slug);
  for (const place of ['caf\u00e9', 'cafe', 'cafe\u0301', 'c\u00e0fe']) expect([place, ...named(place)]).toEqual([place]); for (const place of ['\uff43afe', 'ca\ufb01', 'cafes']) expect([place, ...named(place)]).toEqual([place, 'kept: a']);   // a wide letter, two in one
});
test('a page with another title than its name, where the program says one', () => {
  const titled = (title: string) => new Map([...pages(right)].map(([slug, page]) => [slug, { ...page, title: slug === 'a' ? title : slug }])); expect(judged(story, titled('a'))).toEqual([]); expect(judged(story, titled('b'))).toEqual(['whole: a']);
});

test('a save the program died on may be there or not, never half', () => {
  const j = run(j => { save(j, 'a', 1); save(j, 'a', 2, null); j.settle(); });
  expect(wrong(j, { a: body(S, 'a', 1) })).toEqual([]);
  expect(wrong(j, { a: body(S, 'a', 2) })).toEqual([]);
  expect(wrong(j, {})).toEqual(['kept: a']);
});
test('a refused save must have changed nothing', () => {
  const j = run(j => { save(j, 'a', 1); save(j, 'a', 2, 'refused'); });
  expect(wrong(j, { a: body(S, 'a', 1) })).toEqual([]);
  expect(wrong(j, { a: body(S, 'a', 2) })).toEqual(['kept: a']);
});
test('a save that never got an answer may not overwrite one made after the restart, also when the program dies again later', () => {
  const j = run(j => { save(j, 'a', 1); save(j, 'a', 2, null); j.settle(); save(j, 'a', 3); save(j, 'b', 4, null); j.settle(); });
  expect(wrong(j, { a: body(S, 'a', 3) })).toEqual([]);
  expect(wrong(j, { a: body(S, 'a', 2) })).toEqual(['kept: a']);
});
test('two writers at the same moment may end either way, but not at the text before them', () => {
  const j = run(j => { save(j, 'a', 1); const x = save(j, 'a', 2, null), y = save(j, 'a', 3, null); j.answered(x, 'ok'); j.answered(y, 'ok'); });
  expect(wrong(j, { a: body(S, 'a', 2) })).toEqual([]);
  expect(wrong(j, { a: body(S, 'a', 3) })).toEqual([]);
  expect(wrong(j, { a: body(S, 'a', 1) })).toEqual(['kept: a']);
});
test('two changes accepted on top of the same version, also when one is a delete', () => {
  const j = run(j => { save(j, 'a', 1); const x = save(j, 'a', 2, null, 'v1'), y = save(j, 'a', 3, null, 'v1'); j.answered(x, 'ok'); j.answered(y, 'ok'); });
  expect(wrong(j, { a: body(S, 'a', 3) })).toEqual(['kept: a']);
  const k = run(j => {
    save(j, 'a', 1); const x = save(j, 'a', 2, null, 'v1'), y = j.sent({ op: 'delete', slug: 'a', rev: null, base: 'v1' }); j.answered(x, 'ok'); j.answered(y, 'ok');
  });
  expect(wrong(k, {})).toEqual(['kept: a']);
});
test('a change without an answer can\'t have won over one that took the version it needed', () => {
  const j = run(j => { save(j, 'a', 1, 'ok', undefined, 'v1'); const x = save(j, 'a', 2, null, 'v1'); save(j, 'a', 3, null, 'v1'); j.answered(x, 'ok', undefined, 'v2'); });
  expect(wrong(j, { a: body(S, 'a', 2) })).toEqual([]);
  expect(wrong(j, { a: body(S, 'a', 3) })).toEqual(['kept: a']);
});
test('a change made on top of another has the last word, also when the first is answered later', () => {
  const j = run(j => { save(j, 'a', 1, 'ok', undefined, 'v1'); const x = save(j, 'a', 2, null, 'v1'); save(j, 'a', 3, 'ok', 'v2', 'v3'); j.answered(x, 'ok', undefined, 'v2'); });
  expect(wrong(j, { a: body(S, 'a', 3) })).toEqual([]);
  expect(wrong(j, { a: body(S, 'a', 2) })).toEqual(['kept: a']);
});
test('a change that was only "not yet" has lost once another was made on top of a later version', () => {
  const later = (last: (j: Journal) => void) => run(j => { save(j, 'a', 1, 'ok', undefined, 'v1'); save(j, 'a', 2, null, 'v1'); last(j); j.settle(); });
  const edited = later(j => save(j, 'a', 3, 'ok', 'v2', 'v3')), deleted = later(j => j.answered(j.sent({ op: 'delete', slug: 'a', rev: null, base: 'v2' }), 'ok'));
  expect(wrong(edited, { a: body(S, 'a', 3) })).toEqual([]);
  expect(wrong(edited, { a: body(S, 'a', 2) })).toEqual(['kept: a']);
  expect(wrong(deleted, {})).toEqual([]);
  expect(wrong(deleted, { a: body(S, 'a', 2) })).toEqual(['gone: a']);
});
test('once a look has found who won, it stays that way', () => {
  const look = (j: Journal, rev: number) => { const from = j.now(), to = j.now(); j.saw(seePages(S, j.entries, pages({ a: body(S, 'a', rev) })).map(sight => ({ ...sight, from, to, during: 'then' }))); };
  const race = run(j => { const x = save(j, 'a', 1, null), y = save(j, 'a', 2, null); j.answered(x, 'ok'); j.answered(y, 'ok'); look(j, 2); });
  expect(wrong(race, { a: body(S, 'a', 2) })).toEqual([]);
  expect(wrong(race, { a: body(S, 'a', 1) })).toEqual(['kept: a']);
  const crash = run(j => { save(j, 'a', 1); j.sent({ op: 'delete', slug: 'a', rev: null }); j.settle(); look(j, 1); });
  expect(wrong(crash, { a: body(S, 'a', 1) })).toEqual([]);
  expect(wrong(crash, {})).toEqual(['kept: a']);
  const waiting = run(j => { save(j, 'a', 1); save(j, 'a', 2, null); look(j, 1); });   // not settled: a sync that will be run again
  expect(wrong(waiting, { a: body(S, 'a', 2) })).toEqual([]);
});
/**
 * A second judge that knows none of the rules of the first: it tries every order in which the requests can have been done, and looks for one in which each
 * reading shows what was there at one moment of it. `versions`: a change is done only on top of the version that it names.
 */
function explained(requests: readonly Entry[], readings: readonly Reading[], versions: boolean): boolean {
  const made = new Set(requests.map(one => one.made)), without = <T>(all: readonly T[], one: T) => all.filter(other => other !== one);
  const fits = (now: Entry | undefined, { base }: Entry) => base === undefined ? !now : !!now && (now.made === base || (!now.made && !made.has(base)));   // nobody told the version of a change without an answer
  const go = (now: Entry | undefined, at: number, writes: readonly Entry[], reads: readonly Reading[]): boolean => {
    const must = writes.filter(one => one.answer === 'ok'); if (!reads.length && (!versions || !must.length)) return true;
    const end = Math.min(...must.map(one => one.answered!), ...reads.map(one => one.to));   // one of them is over by then: what comes next has begun before that
    return reads.some(one => one.from < end && one.shows.includes(now?.n ?? -1) && go(now, Math.max(at, one.from), writes, without(reads, one)))
      || writes.some(one => one.sent < end && at < (one.answered ?? Infinity) && (!versions || fits(now, one)) && go(one, Math.max(at, one.sent), without(writes, one), reads));
  };
  return go(undefined, 0, requests.filter(one => one.answer !== 'refused'), readings);
}
/** Up to five requests and five readings of one page, up to three of them at once. What a reading shows is drawn at random, so about half of these histories are impossible. */
function small(name: string, versions: boolean): Story {
  const random = rng(name), chance = (p: number) => random() < p, pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)]!;
  const entries: Entry[] = [], readings: Reading[] = [], open: ({ e: Entry } | { from: number })[] = [], deletes = chance(0.5) ? 0.3 : 0; let clock = 0;
  for (let k = 0; k < 20; k++) {
    if (open.length < 3 && chance(0.55)) {
      const known = entries.flatMap(({ made }) => made ?? []); if (entries.length < 5 && chance(0.5)) {
        if (versions && entries.length && !known.length) continue; const e: Entry = { n: entries.length, op: 'save', slug: 'a', rev: chance(deletes) ? null : entries.length + 1, sent: ++clock, base: !versions ? undefined : chance(0.8) ? known.at(-1) : pick(known) }; entries.push(e); open.push({ e });
      } else if (readings.length + open.filter(one => 'from' in one).length < 5) open.push({ from: ++clock });
    } else if (open.length) {
      const one = open.splice(Math.floor(random() * open.length), 1)[0]!, end = (e: Entry, answer: Entry['answer']) => Object.assign(e, { answered: ++clock, answer });
      if ('from' in one) {
        const rev = chance(0.1) || !entries.length ? null : (chance(0.6) ? entries.at(-1)! : pick(entries)).rev, shows = entries.filter(e => e.rev === rev).map(({ n }) => n); readings.push({ slug: 'a', from: one.from, to: ++clock, during: '', shows: rev === null ? [-1, ...shows] : shows });
      } else if (chance(0.8)) { end(one.e, 'ok'); if (versions) one.e.made = `v${one.e.n}`; } else if (chance(0.3)) end(one.e, 'refused'); else if (chance(0.4)) end(one.e, 'unknown');
    }
  }
  return { entries, readings };
}
test('of small histories the judge says what a search through all orders says', () => {
  const [first, last] = (process.env.ORDERS ?? '1-1500').split('-').map(Number) as [number, number]; let impossible = 0, missed = 0;
  for (let i = first; i <= last; i++) {
    // A reading that can't be true says nothing about the next.
    const { entries, readings } = small(`small ${i}`, false), right: Reading[] = [], wrong: number[] = [];
    for (const one of readings.toSorted((a, b) => a.to - b.to)) if (explained(entries.filter(({ sent }) => sent < one.to), [...right, one], false)) right.push(one); else wrong.push(one.from);
    const said = [...new Set(judge({ entries, readings }).map(({ reading }) => reading!.from))]; if (wrong.length) impossible++;
    // A reading that finds no page can't say which deletion it saw, or whether the page was ever there. The judge doesn't try each of them, so in a very few impossible histories
    // it misses one (16 in the first million). What it says of the readings after that one rests on it, so only the first difference counts: it has to be a miss, not an accusation.
    const differs = readings.toSorted((a, b) => a.to - b.to).find(({ from }) => said.includes(from) !== wrong.includes(from));
    if (differs && readings.some(({ shows }) => shows.length > 1)) { expect([i, wrong.includes(differs.from)]).toEqual([i, true]); missed++; } else expect([i, ...said]).toEqual([i, ...wrong]);
    const named = small(`small ${i}, with versions`, true); if (explained(named.entries, named.readings, true)) expect([i, judge(named)]).toEqual([i, []]);
  }
  expect(impossible).toBeGreaterThan((last - first) / 5); expect(missed).toBeLessThanOrEqual(impossible / 5_000);
}, 600_000);
/** What the README says under "What it doesn't tell you". When the judge learns one of these, this test and that sentence go. */
test('two histories that can\'t be true, and that the judge doesn\'t notice', () => {
  const read = (j: Journal, rev: number | null) => { const from = j.now(), to = j.now(); j.saw(seePages(S, j.entries, new Map([['a', rev === null ? undefined : { body: body(S, 'a', rev), place: 'a' }]])).map(sight => ({ ...sight, from, to, during: 'then' }))); };
  const erase = (j: Journal) => j.sent({ op: 'delete', slug: 'a', rev: null }), done = (j: Journal, ...all: Entry[]) => { for (const one of all) j.answered(one, 'ok'); };
  // The page disappears three times, with a save in between each time, and only two deletes were asked for.
  const deletes = run(j => { save(j, 'a', 1); const d = erase(j), e = erase(j); read(j, null); const b = save(j, 'a', 2, null); done(j, d, b); read(j, null); const c = save(j, 'a', 3, null); done(j, e, c); read(j, null); }); expect(wrong(deletes, {})).toEqual([]);
  // Two first saves were both accepted, the second one was read, and then a change on top of the first one was accepted too.
  const stale = run(j => { const a = save(j, 'a', 1, null), b = save(j, 'a', 2, null); j.answered(a, 'ok', undefined, 'va'); j.answered(b, 'ok', undefined, 'vb'); read(j, 2); save(j, 'a', 3, 'ok', 'va', 'vc'); read(j, 3); }); expect(wrong(stale, { a: body(S, 'a', 3) })).toEqual([]);
});
test('a delete that never left the tool excuses nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'crash-test-')), j = Journal.create(join(dir, 'journal'));
  try {
    save(j, 'a', 1); await j.ask({ op: 'delete', slug: 'a', rev: null }, () => Promise.reject(new NeverSent())).catch(() => {});
    await j.ask({ op: 'delete', slug: 'b', rev: null }, () => Promise.reject(new Died())).catch(() => {}); j.settle();
  } finally { j.close(); rmSync(dir, { recursive: true }); }
  expect(j.entries.map(entry => entry.answer)).toEqual(['ok', 'unread', 'unknown']);
  expect(wrong(j, {})).toEqual(['kept: a']);
});
test('a text that the journal gives in full', () => {
  const j = run(j => j.answered(j.sent({ op: 'edit', slug: 'a', rev: 1, text: 'One.\n\n```\nTwo.\n```' }), 'ok'));
  expect(wrong(j, { a: 'One.\n\n```\nTwo.\n```' })).toEqual([]);
  expect(wrong(j, { a: 'One.\n\nTwo.' })).toEqual(['whole: a']);
});
test('a delete at the same moment as a save may win or lose', () => {
  const j = run(j => { save(j, 'a', 1); const x = save(j, 'a', 2, null); remove(j, 'a'); j.answered(x, 'ok'); });
  expect(wrong(j, {})).toEqual([]);
  expect(wrong(j, { a: body(S, 'a', 2) })).toEqual([]);
  expect(wrong(j, { a: body(S, 'a', 1) })).toEqual(['kept: a']);
});

const kept = (j: Journal, record: Kept, slug: string, rev: number | null, as?: string, answer: Said = 'ok') => {
  const e = j.sent({ op: 'keep', slug, rev, record, page: 'alice', as }); if (answer) j.answered(e, answer);
};
const shown = (kind: Kept, slug: string, rev: number, as?: string): Shown => ({ kind, page: 'alice', text: line(S, slug, rev), as });
test('records beside a page: each is there once, on its page, in its words', () => {
  const j = run(j => {
    kept(j, 'fact', 'f1', 1); kept(j, 'fact', 'f2', 2); kept(j, 'fact', 'f2', null); kept(j, 'fact', 'f3', 4, undefined, null);
    kept(j, 'date', 'd', 5, '2026-11-30'); kept(j, 'fact', 'f4', 6); kept(j, 'grade', 'g', 7, 'correct: this take'); j.settle();
  });
  const f1 = shown('fact', 'f1', 1), f4 = shown('fact', 'f4', 6), d = shown('date', 'd', 5, '2026-11-30'), g = shown('grade', 'g', 7, 'correct: this take'), rest = [f4, d, g];
  /** Each page is asked for everything beside it. */
  const sights = (records: Shown[], there?: (page: string) => boolean) => ['alice', 'bob'].flatMap(page => seeRecords(S, j.entries, records.filter(one => one.page === page), { page, kinds: ['fact', 'date', 'grade'] }, there)), see = (...records: Shown[]) => names(judge(last(j, sights(records))));
  expect(see(f1, ...rest)).toEqual([]);
  expect(see(f1, ...rest, shown('fact', 'f3', 4))).toEqual([]);   // it never got an answer
  expect(see(...rest)).toEqual(['kept: f1']);
  expect(see(f1, ...rest, shown('fact', 'f2', 2))).toEqual(['gone: f2']);
  expect(see(f1, f1, ...rest)).toEqual(['nothing invented: f1']);
  expect(see({ ...f1, page: 'bob' }, ...rest)).toEqual(['kept: f1', 'kept: f1']);   // it is missing on its own page, and it is on another one
  expect(names(judge(last(j, seeRecords(S, j.entries, [f4]))))).toEqual([]); expect(names(judge(last(j, seeRecords(S, j.entries, [{ ...f1, page: 'bob' }]))))).toEqual(['kept: f1']);   // an answer that isn't about all of a page says nothing of what it leaves out
  expect(see({ ...f1, text: `${f1.text} The shed burned down.` }, ...rest)).toEqual(['whole: f1']);
  expect(see({ ...f1, text: `${f1.text} ${f4.text}` }, d, g)).toEqual(['whole: f1', 'whole: f4']);   // two facts made one
  expect(see(f1, f4, { ...d, as: '2026-12-01' }, g)).toEqual(['whole: d']);
  expect(see(f1, f4, d, { ...g, as: 'incorrect: this take' })).toEqual(['whole: g']);
  expect(see(f1, f4, d, { ...g, as: 'correct: another take' })).toEqual(['whole: g']);
  expect(see(f1, ...rest, { kind: 'fact', page: 'alice', text: 'Alice moved away.' })).toEqual(['nothing invented: alice']);
  const deleted = (...records: Shown[]) => names(judge(last(j, sights(records, page => page !== 'alice'))));
  expect(deleted()).toEqual([]);
  expect(deleted({ ...f1, page: 'bob' })).toEqual(['gone: f1']);
});

test('a page that a search no longer finds by a word only it has', () => {
  const now = pages({ ...right, b: 'a text nobody wrote' }), fine = last(story, everyPage(story, now)).readings.filter(({ slug }) => slug !== 'b'), asked = askable(S, { entries: story.entries, readings: fine }, fine, now, rng('x')).sort((x, y) => x.place.localeCompare(y.place));
  expect(asked).toEqual([{ place: 'a', word: marker(S, 'a', 2) }, { place: 'c', word: marker(S, 'c', 1) }]);   // not b, which is wrong already
  const [a, c] = asked.map(({ place, word }) => ({ place, text: `... ${word} ...` })) as [Hit, Hit], see = (...hits: Hit[][]) => names(found(asked, hits));
  expect(see([a, c], [c])).toEqual([]);
  expect(see([a], [])).toEqual(['found: c']);
  expect(see([a], [{ ...c, text: 'other words' }, { ...c, place: 'x' }])).toEqual(['found: c']);   // the page in one hit, the word in another
});
test('only an error that says so is a refusal', () => {
  expect(refuses('{"code":"revision_conflict","write_request":{"state": "conflict"}}')).toBe(true);
  expect(refuses('{"code":"invalid_params","class":"caller"}')).toBe(true);
  expect(refuses('{"code":"storage_error","side_effects":"none"}')).toBe(true);
  expect(refuses('{"code":"storage_error"}')).toBe(false);
  expect(refuses('{"code":"poisoned","class":"caller","side_effects":"unknown"}')).toBe(false);
  expect(refuses('internal error')).toBe(false);
});
test('no address of a server is written down, and no part of its password', () => {
  hide("postgresql://me:it's-secret@example.invalid:5432/x");
  expect(cut("at postgresql://me:it's-secret@example.invalid:5432/x", -8)).toBe('at ...');
  expect(withoutAddresses("at postgresql://me:it's-secret@example.invalid:5432/x, with it's-secret")).toBe('at ..., with ...');
  expect(withoutAddresses('at "postgresql://me:secret@example.invalid:5432/x?y=1" now')).toBe('at "postgres://..." now');
});
test('the error among what a command printed, without the address in it', () => {
  hide('postgresql://me:my-Error-word@example.invalid:5432/x');
  expect(errorLine('step 1\nError: no answer from postgresql://me:my-Error-word@example.invalid:5432/x\nstep 2')).toBe('Error: no answer from ...');
  expect(errorLine('tried my-Error-word\nError: refused')).toBe('Error: refused');
  expect(errorLine('it stopped at postgres://you:other@example.invalid/y')).toBe('it stopped at postgres://...');
});
test('the same seed writes the same pages; markers are unique', () => {
  expect(body(S, 'a', 7, 5000)).toBe(body(S, 'a', 7, 5000));
  expect(rng('x')()).toBe(rng('x')());
  expect(new Set(Array.from({ length: 20_000 }, (_, i) => marker(S, `p${i}`, 1))).size).toBe(20_000);
});
test('a line of the journal that the system took only in part is not taken for written', () => {
  // Past 1,024 bytes nothing more goes into a file here: the line that reaches the limit is cut, and only the write after it fails.
  const dir = mkdtempSync(join(tmpdir(), 'crash-test-')), script = join(dir, 'write.ts'); writeFileSync(script, `import { Journal } from ${JSON.stringify(join(import.meta.dir, 'journal.ts'))};
    const j = Journal.create(${JSON.stringify(join(dir, 'journal'))}); try { for (let i = 0; i < 3; i++) { j.sent({ op: 'x'.repeat(600), slug: 'a', rev: i }); console.log('written'); } } catch { console.log('failed'); } finally { j.close(); }`);
  try { expect(Bun.spawnSync(['bash', '-c', `trap '' XFSZ; ulimit -f 1; exec "$0" "$1"`, process.execPath, script]).stdout.toString()).toBe('written\nfailed\n'); } finally { rmSync(dir, { recursive: true }); }
});
