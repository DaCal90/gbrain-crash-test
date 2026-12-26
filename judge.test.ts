// The controls: each planted fault is found, and named for what it is. A judge that finds nothing here is worth nothing.
import { expect, test } from 'bun:test';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Died, NeverSent, refuses } from './agent.ts';
import { Journal, type Entry, type Kept } from './journal.ts';
import { askable, found, judgePages, judgeRecords, winners, type Finding, type Hit, type Pages, type Shown } from './judge.ts';
import { body, cut, errorLine, hide, line, marker, rng, withoutAddresses } from './text.ts';

const S = 'seed-1';
/** A journal as it can be read back from disk, its last line cut short. */
function run(work: (j: Journal) => void): Entry[] {
  const dir = mkdtempSync(join(tmpdir(), 'crash-test-')), path = join(dir, 'journal'), j = Journal.create(path);
  try { work(j); j.close(); appendFileSync(path, '{"n":0,"ans'); return Journal.read(path); } finally { rmSync(dir, { recursive: true }); }
}
type Said = 'ok' | 'refused' | null;
const save = (j: Journal, slug: string, rev: number, answer: Said = 'ok', base?: string, made?: string) => {
  const e = j.sent({ op: 'save', slug, rev, base }); if (answer) j.answered(e, answer, undefined, made); return e;
};
const remove = (j: Journal, slug: string) => j.answered(j.sent({ op: 'delete', slug, rev: null }), 'ok');
const pages = (texts: Record<string, string>): Pages => new Map(Object.entries(texts).map(([slug, body]) => [slug, { body, place: slug }]));
const names = (findings: readonly Finding[]) => findings.map(f => `${f.check}: ${f.slug}`);
const wrong = (journal: readonly Entry[], texts: Record<string, string>) => names(judgePages(S, journal, pages(texts)));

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
  expect(names(judgePages(S, entries, new Map([['d', page]])))).toEqual(['whole: d']);
  expect(names(judgePages(S, entries, new Map([['d', { ...page, composed: true }]])))).toEqual([]);
  expect(names(judgePages(S, entries, new Map([['d', { ...page, body: `${page.body}.`, composed: true }]])))).toEqual(['whole: d']);
});
test('a page nobody saved', () => expect(wrong(story, { ...right, z: 'hello' })).toEqual(['nothing invented: z']));
test('a moved page that still has its old name', () => {
  const moved = (slug: string) => slug === 'a' ? 'archive/a' : slug;
  expect(names(judgePages(S, story, pages(right), moved))).toEqual(['kept: a']);
  expect(names(judgePages(S, story, new Map([...pages(right)].map(([slug, page]) => [slug, { ...page, place: moved(slug) }])), moved))).toEqual([]);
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
  const at = (rev: number) => pages({ a: body(S, 'a', rev) }), look = (j: Journal, rev: number) => { for (const entry of winners(S, j.entries, at(rev))) j.seen(entry); };
  const race = run(j => { const x = save(j, 'a', 1, null), y = save(j, 'a', 2, null); j.answered(x, 'ok'); j.answered(y, 'ok'); look(j, 2); });
  expect(wrong(race, { a: body(S, 'a', 2) })).toEqual([]);
  expect(wrong(race, { a: body(S, 'a', 1) })).toEqual(['kept: a']);
  const crash = run(j => { save(j, 'a', 1); j.sent({ op: 'delete', slug: 'a', rev: null }); j.settle(); look(j, 1); });
  expect(wrong(crash, { a: body(S, 'a', 1) })).toEqual([]);
  expect(wrong(crash, {})).toEqual(['kept: a']);
  const waiting = run(j => { save(j, 'a', 1); save(j, 'a', 2, null); look(j, 1); });   // not settled: a sync that will be run again
  expect(wrong(waiting, { a: body(S, 'a', 2) })).toEqual([]);
});
test('a delete that never left the tool excuses nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'crash-test-')), j = Journal.create(join(dir, 'journal'));
  save(j, 'a', 1); await j.ask({ op: 'delete', slug: 'a', rev: null }, () => Promise.reject(new NeverSent())).catch(() => {});
  await j.ask({ op: 'delete', slug: 'b', rev: null }, () => Promise.reject(new Died())).catch(() => {}); j.settle(); j.close(); rmSync(dir, { recursive: true });
  expect(j.entries.map(entry => entry.answer)).toEqual(['ok', 'unread', 'unknown']);
  expect(wrong(j.entries, {})).toEqual(['kept: a']);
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
  const see = (...records: Shown[]) => names(judgeRecords(S, j, records));
  expect(see(f1, ...rest)).toEqual([]);
  expect(see(f1, ...rest, shown('fact', 'f3', 4))).toEqual([]);   // it never got an answer
  expect(see(...rest)).toEqual(['kept: f1']);
  expect(see(f1, ...rest, shown('fact', 'f2', 2))).toEqual(['gone: f2']);
  expect(see(f1, f1, ...rest)).toEqual(['nothing invented: f1']);
  expect(see({ ...f1, page: 'bob' }, ...rest)).toEqual(['kept: f1']);
  expect(see({ ...f1, text: `${f1.text} The shed burned down.` }, ...rest)).toEqual(['whole: f1']);
  expect(see({ ...f1, text: `${f1.text} ${f4.text}` }, d, g)).toEqual(['whole: f1', 'whole: f4']);   // two facts made one
  expect(see(f1, f4, { ...d, as: '2026-12-01' }, g)).toEqual(['whole: d']);
  expect(see(f1, f4, d, { ...g, as: 'incorrect: this take' })).toEqual(['whole: g']);
  expect(see(f1, f4, d, { ...g, as: 'correct: another take' })).toEqual(['whole: g']);
  expect(see(f1, ...rest, { kind: 'fact', page: 'alice', text: 'Alice moved away.' })).toEqual(['nothing invented: alice']);
  const deleted = (...records: Shown[]) => names(judgeRecords(S, j, records, page => page !== 'alice'));
  expect(deleted()).toEqual([]);
  expect(deleted({ ...f1, page: 'bob' })).toEqual(['gone: f1']);
});

test('a page that a search no longer finds by a word only it has', () => {
  const asked = askable(S, story, pages({ ...right, b: 'a text nobody wrote' }), rng('x')).sort((x, y) => x.place.localeCompare(y.place));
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
