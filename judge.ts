// The brain against the journal. Knows nothing about gbrain: pages and records in, findings out.
import type { Entry, Kept } from './journal.ts';
import { body, cut, line, marker, shuffled, withoutAccents } from './text.ts';

export type Check = 'kept' | 'whole' | 'gone' | 'nothing invented' | 'found' | 'goes on' | 'same';
export interface Finding { check: Check; slug: string; what: string }
/**
 * `place`: the name of the page in the brain now. `title`: what it says there, where the case saved each page under its name. `hidden`: the
 * command line shows it and an agent doesn't get it, though nobody asked for that. `composed`: the engine's import writes an accent and its letter as one character.
 */
export interface Page { body: string; place: string; title?: string; hidden?: boolean; composed?: boolean }
/** Every page that can be read now, by its title: the name this tool gave it, which it keeps when it moves. */
export type Pages = ReadonlyMap<string, Page>;
/** One thing the program shows beside a page: its words, and `as` in the sense of the journal. */
export interface Shown { kind: Kept; page: string; text: string; as?: string }

/**
 * The requests that may have had the last word on a page. Before any of them the page isn't there (n = -1). A refusal wrote nothing. A
 * request without an answer may have been applied or not. Two at the same moment may end either way. But a request can't have the last
 * word when a look after its answer found the page as another one left it, or when another one that was acknowledged
 * - was sent after its answer,
 * - was made on top of what it wrote,
 * - took the version that it needed, while it got no answer, or
 * - was sent after it on top of another version: by then the page had moved on from the version that it needed.
 */
export function lastWords(requests: readonly Entry[]): Entry[] {
  const start: Entry = { n: -1, op: 'start', slug: '', rev: null, sent: 0, answered: 0, answer: 'ok' };
  const all = [start, ...requests].filter(entry => entry.answer !== 'refused' && entry.answer !== 'unread'), done = all.filter(entry => entry.answer === 'ok');
  return all.filter(entry => !all.some(other => other !== entry && other.seen !== undefined && entry.answered !== undefined && entry.answered < other.seen)
    && !done.some(other => other !== entry && (
    (entry.answered !== undefined && other.sent > entry.answered) ||
    (entry.made !== undefined && other.base === entry.made) ||
    (entry.answer !== 'ok' && entry.base !== undefined && other.base === entry.base) ||
    (entry.n >= 0 && other.base !== undefined && other.base !== entry.base && other.sent > entry.sent))));
}
/** How many characters two texts have in common at the start. */
export const common = (a: string, b: string): number => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
const textOf = (seed: string, { slug, rev, size, text }: Entry): string | null => rev === null ? null : text ?? body(seed, slug, rev, size);
/** Whether the page reads as this request left it. */
function holds(seed: string, entry: Entry, page?: Page): boolean {
  const text = textOf(seed, entry), now = page?.body.trim() ?? null; return text === now || (page?.composed === true && text?.normalize('NFC') === now);
}

/** `where`: the name a page should have now, when the case moves pages around. */
export function judgePages(seed: string, journal: readonly Entry[], pages: Pages, where?: (title: string) => string | undefined): Finding[] {
  const findings: Finding[] = [], byTitle = Map.groupBy(journal.filter(entry => !entry.record), entry => entry.slug);
  for (const [slug, requests] of byTitle) {
    const say = (check: Check, what: string) => findings.push({ check, slug, what }), page = pages.get(slug), now = page?.body.trim() ?? null, allowed = lastWords(requests);
    // Two changes on top of the same version: the second never saw the first, so gbrain had to refuse one of them.
    const based = Map.groupBy(requests.filter(entry => entry.answer === 'ok' && entry.base), entry => entry.base!);
    for (const [base, both] of based) if (both.length > 1) say('kept', `${both.length} changes were all accepted on top of version ${base}`);
    if (allowed.some(entry => holds(seed, entry, page))) {
      const place = where?.(slug);
      if (page && place !== undefined && withoutAccents(page.place) !== withoutAccents(place)) say('kept', `is named ${page.place}: should be ${place}`);
      if (page?.hidden) say('kept', "isn't given to an agent any more: get_page says not_found, and the command line shows it");
      if (page?.title !== undefined && page.title !== slug) say('whole', `has another title: ${cut(JSON.stringify(page.title), 80)}`);
      continue;
    }
    const should = allowed.map(entry => entry.rev === null ? 'gone' : `revision ${entry.rev}`).join(' or ');
    const older = requests.find(entry => entry.rev !== null && holds(seed, entry, page));
    if (now === null) say('kept', `lost: should be ${should}`);
    else if (!older) {
      const best = Math.max(...requests.map(entry => common(textOf(seed, entry) ?? '', now)));
      say('whole', `a text nobody wrote: should be ${should}, and from character ${best} on is ${JSON.stringify(now.slice(best, best + 80))}`);
    }
    else if (allowed.every(entry => entry.rev === null)) say('gone', `came back at revision ${older.rev}`);
    else say('kept', `is at revision ${older.rev}: should be ${should}`);
  }
  for (const slug of pages.keys()) if (!byTitle.has(slug)) findings.push({ check: 'nothing invented', slug, what: 'nobody saved this page' });
  return findings;
}

/** The requests that the pages are now as they left them. */
export function winners(seed: string, journal: readonly Entry[], pages: Pages): Entry[] {
  return [...Map.groupBy(journal.filter(entry => !entry.record), entry => entry.slug)].flatMap(([slug, requests]) => {
    return lastWords(requests).filter(entry => entry.n >= 0 && holds(seed, entry, pages.get(slug))).slice(0, 1);
  });
}

/** What was kept beside the pages. Beside a page that isn't `there` any more nothing is asked for, but it may not turn up elsewhere. */
export function judgeRecords(seed: string, journal: readonly Entry[], shown: readonly Shown[], there: (page: string) => boolean = () => true): Finding[] {
  const findings: Finding[] = [], records = journal.filter(entry => entry.record), known = new Set<Shown>();
  for (const [slug, requests] of Map.groupBy(records, entry => entry.slug)) {
    const { record: kind, page } = requests[0]!, words = requests.flatMap(entry => entry.rev === null ? [] : [marker(seed, slug, entry.rev)]);
    const ours = shown.filter(one => one.kind === kind && words.some(word => one.text.includes(word))), [one] = ours; for (const each of ours) known.add(each);
    const say = (check: Check, what: string) => findings.push({ check, slug, what: `this ${kind} ${what}` });
    if (!there(page!)) { if (one) say('gone', `is beside ${one.page} now; its own page was deleted`); continue; }
    const right = (entry: Entry) => ours.length === 1 && one!.page === page && one!.as === entry.as && one!.text === line(seed, slug, entry.rev!), allowed = lastWords(requests);
    if (allowed.some(entry => entry.rev === null ? !one : right(entry))) continue;
    if (!one) say('kept', "can't be found any more");
    else if (allowed.every(entry => entry.rev === null)) say('gone', 'came back');
    else if (ours.length > 1) say('nothing invented', `is there ${ours.length} times`);
    else if (one.page !== page) say('kept', `is beside ${one.page} now`);
    else say('whole', `reads differently: ${cut([one.as, one.text].filter(Boolean).join(', '), 200)}`);
  }
  for (const one of shown) if (!known.has(one))
    findings.push({ check: 'nothing invented', slug: one.page, what: `nobody kept this ${one.kind}: ${cut(one.text, 200)}` });
  return findings;
}

/** Up to ten pages that are as they should be, each with a word that only it has. */
export function askable(seed: string, journal: readonly Entry[], pages: Pages, random: () => number): { place: string; word: string }[] {
  const right = [...Map.groupBy(journal.filter(entry => !entry.record), entry => entry.slug)].flatMap(([slug, requests]) => {
    const page = pages.get(slug), entry = lastWords(requests).find(entry => entry.rev !== null && page && holds(seed, entry, page));
    const word = entry && (entry.text ? entry.text.match(/marker (\w+)/)?.[1] : marker(seed, slug, entry.rev!)); return page && !page.hidden && word ? [{ place: page.place, word }] : [];
  });
  return shuffled(random, right).slice(0, 10);
}
export interface Hit { place: string; text: string }
/** The hits of a search for each of those words. One of them must be that page, with the word in it. */
export function found(asked: readonly { place: string; word: string }[], hits: readonly (readonly Hit[])[]): Finding[] {
  return asked.filter(({ place, word }, i) => !hits[i]!.some(hit => hit.place === place && hit.text.includes(word)))
    .map(({ place, word }) => ({ check: 'found', slug: place, what: `a search for ${word}, a word of this page, doesn't find it` }));
}
