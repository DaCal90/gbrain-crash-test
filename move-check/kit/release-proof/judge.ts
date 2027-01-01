// The brain against the journal. Knows nothing about gbrain: requests and readings in, findings out.
import type { Entry, Listed, Reading, Story } from './journal.ts';
import { body, cut, line, marker, shuffled, withoutAccents } from './text.ts';

export type Check = 'kept' | 'whole' | 'gone' | 'nothing invented' | 'found' | 'goes on' | 'same';
/** `reading`: the one that shows it, with its moment. None shows that two changes were accepted on one version: how they ended says it, so its moment is that of the comparison. */
export interface Finding { check: Check; slug: string; what: string; reading?: Reading }
/**
 * `place`: the name of the page in the brain now. `title`: what it says there, where the case saved each page under its name. `hidden`: the
 * command line shows it and an agent doesn't get it, though nobody asked for that. `composed`: the engine's import writes an accent and its letter as one character.
 * `unread`: it is in a list, which doesn't say what is in it. `told`: the page as an agent sees it, header and all, for the case that compares that.
 */
export interface Page { body: string; place: string; title?: string; hidden?: boolean; composed?: boolean; unread?: true; told?: Told }
export interface Told { whole: string; title: string; type: string }
/** Every page that can be read now, by its title: the name this tool gave it, which it keeps when it moves. */
export type Pages = ReadonlyMap<string, Page>;
/** One thing the program shows beside a page: its words, and `as` in the sense of the journal. `id`: the program's own number for it. */
export interface Shown { kind: Listed; page: string; text: string; as?: string; id?: number | string }
/** What a reading shows, before anybody says when it was made. */
export type Sight = Omit<Reading, 'from' | 'to' | 'during'>;

/** Before any request a page or record isn't there. */
const START: Entry = { n: -1, op: 'start', slug: '', rev: null, sent: 0, answered: 0, answer: 'ok' };
/**
 * By which moment a request was done, for sure: when it was acknowledged, or once a reading had shown what only it leaves behind. Infinity: nobody
 * can say that it was. After a crash one without an answer isn't done any more: if a reading shows it, it was done before that.
 */
const doneBy = (entry: Entry, readings: readonly Reading[]): number => {
  const seen = readings.filter(({ shows }) => shows.length === 1 && shows[0] === entry.n).map(({ to }) => to); return entry.answer === 'ok' || seen.length ? Math.min(entry.answered ?? Infinity, ...seen) : Infinity;
};
/**
 * The requests that may have had the last word when a reading began. A refusal wrote nothing, a request without an answer may have been done or not,
 * and two at the same moment may end either way. The examples below say when A can't have it any more. `readings`: others, each of which can be true.
 * They may overlap with this one.
 */
export function lastWords(requests: readonly Entry[], readings: readonly Reading[] = [], from = Infinity): Entry[] {
  const all = [START, ...requests].filter(entry => entry.answer !== 'refused' && entry.answer !== 'unread'), done = new Map(all.map(entry => [entry.n, doneBy(entry, readings)]));
  /** If they were done at all, then not after this. */
  const latest = new Map(all.map(entry => [entry.n, Math.min(entry.answered ?? Infinity, done.get(entry.n)!)]));
  return all.filter(entry => {
    const over = latest.get(entry.n)!, since = Math.max(from, entry.sent);   // this reading can't show it before it was sent
    // A done, then a reading that shows B: B came after A. And B was done when this reading began, because the other one had ended or B was acknowledged.
    return !readings.some(one => over < one.from && !one.shows.includes(entry.n) && one.shows.every(n => Math.min(one.to, latest.get(n)!) < since)) && !all.some(other => other !== entry && done.get(other.n)! < since && (
      other.sent > over ||   // A done, B sent, B done
      (entry.made !== undefined && other.base === entry.made) ||   // A made v2, B was made on top of v2
      (entry.answer !== 'ok' && entry.base !== undefined && other.base === entry.base) ||   // both needed v1, B got it, A never heard anything
      (entry.n >= 0 && other.base !== undefined && other.base !== entry.base && other.sent > entry.sent)));   // A needed v1, B was sent later on top of v2: the page had moved on
  });
}
/** The readings of one page or record, in their order: those that can be true, each with the requests it may have shown, and those that can't, with what they should have shown. One that can't be true says nothing about the next. */
function weigh(requests: readonly Entry[], readings: readonly Reading[]): { right: Reading[]; wrong: { reading: Reading; should: Entry[] }[] } {
  const right: Reading[] = [], wrong: { reading: Reading; should: Entry[] }[] = [];
  for (const reading of readings.toSorted((a, b) => a.to - b.to)) {
    const should = lastWords(requests.filter(entry => entry.sent < reading.to), right, reading.from), shows = reading.shows.filter(n => should.some(entry => entry.n === n));
    if (shows.length) right.push({ ...reading, shows }); else wrong.push({ reading, should });
  }
  return { right, wrong };
}

/** How many characters two texts have in common at the start. */
export const common = (a: string, b: string): number => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
const texts = new WeakMap<Entry, string | null>();
function textOf(seed: string, entry: Entry): string | null {
  let text = texts.get(entry); if (text === undefined) texts.set(entry, text = entry.rev === null ? null : entry.text ?? body(seed, entry.slug, entry.rev, entry.size)); return text;
}
/** The word that only this request leaves behind, if it leaves one. */
const wordOf = (seed: string, { slug, rev, text }: Entry): string | undefined => rev === null ? undefined : text ? text.match(/marker (\w+)/)?.[1] : marker(seed, slug, rev);
const bySlug = (entries: readonly Entry[], records: boolean) => Map.groupBy(entries.filter(entry => !entry.record === !records), entry => entry.slug);

/** What the brain says of these pages; undefined for one that isn't there. `where`: the name a page should have now, when the case moves pages around. */
export function seePages(seed: string, entries: readonly Entry[], pages: ReadonlyMap<string, Page | undefined>, where?: (title: string) => string | undefined): Sight[] {
  const all = bySlug(entries, false);
  return [...pages].map(([slug, page]) => {
    const requests = all.get(slug) ?? [], now = page?.body.trim() ?? null, place = where?.(slug), but: Sight['but'] = [];
    const shows = [START, ...requests].filter(entry => { if (page?.unread) return entry.rev !== null; const text = textOf(seed, entry); return text === now || (page?.composed === true && text?.normalize('NFC') === now); }).map(({ n }) => n);
    if (now !== null && !requests.length) return { slug, shows: [], unlike: { check: 'nothing invented', what: 'nobody saved this page' } };
    if (now !== null && !shows.length) {
      const best = Math.max(...requests.map(entry => common(textOf(seed, entry) ?? '', now)));
      return { slug, shows, unlike: { check: 'whole', what: `a text nobody wrote, from character ${best} on ${JSON.stringify(now.slice(best, best + 80))}` } };
    }
    if (page && place !== undefined && withoutAccents(page.place) !== withoutAccents(place)) but.push({ check: 'kept', what: `is named ${page.place}: should be ${place}` });
    if (page?.hidden) but.push({ check: 'kept', what: "isn't given to an agent any more: get_page says not_found, and the command line shows it" });
    if (page?.title !== undefined && page.title !== slug) but.push({ check: 'whole', what: `has another title: ${cut(JSON.stringify(page.title), 80)}` });
    return { slug, shows, but, ...(page?.unread ? { listed: true } : {}) };
  });
}
/**
 * What an answer shows beside pages. `of`: it has all there is of these kinds beside this page, or beside every one, so what belongs there and isn't among it is missing. Of
 * anything else it only says what it shows. Beside a page that isn't `there` any more nothing is asked for, but it may not turn up elsewhere.
 */
export function seeRecords(seed: string, entries: readonly Entry[], shown: readonly Shown[], of?: { page?: string; kinds: readonly string[] }, there: (page: string) => boolean = () => true): Sight[] {
  const known = new Set<Shown>(), sights = [...bySlug(entries, true)].flatMap(([slug, requests]): Sight[] => {
    const { record: kind, page } = requests[0]!, words = requests.flatMap(entry => wordOf(seed, entry) ?? []);
    const ours = shown.filter(one => one.kind === kind && words.some(word => one.text.includes(word))), [one] = ours; for (const each of ours) known.add(each);
    const other = (check: Check, what: string): Sight[] => [{ slug, record: true, shows: [], unlike: { check, what: `this ${kind} ${what}` } }];
    if (!one && !(of?.kinds.includes(kind!) && (of.page ?? page) === page)) return [];
    if (!there(page!)) return one ? other('gone', `is beside ${one.page} now; its own page was deleted`) : [];
    const shows = [START, ...requests].filter(entry => entry.rev === null ? !one : ours.length === 1 && one!.page === page && one!.as === entry.as && one!.text === (entry.text ?? line(seed, slug, entry.rev))).map(({ n }) => n);
    if (shows.length) return [{ slug, record: true, shows }];
    if (ours.length > 1) return other('nothing invented', `is there ${ours.length} times`);
    if (one!.page !== page) return other('kept', `is beside ${one!.page} now`);
    return other('whole', `reads differently: ${cut([one!.as, one!.text].filter(Boolean).join(', '), 200)}`);
  });
  for (const one of shown) if (!known.has(one)) sights.push({ slug: one.page, record: true, shows: [], unlike: { check: 'nothing invented', what: `nobody kept this ${one.kind}: ${cut(one.text, 200)}` } });
  return sights;
}

/** Everything that was read, against everything that was asked: also what was read long ago, for an answer that came later may show that it can't have been. */
export function judge({ entries, readings }: Story): Finding[] {
  const findings: Finding[] = [];
  for (const records of [false, true]) {
    const all = bySlug(entries, records);
    for (const [slug, read] of Map.groupBy(readings.filter(reading => !reading.record === !records), reading => reading.slug)) {
      const requests = all.get(slug) ?? [], { right, wrong } = weigh(requests, read), kind = records ? `this ${requests[0]?.record} ` : '';
      const say = (check: Check, what: string, reading?: Reading) => findings.push({ check, slug, what, reading });
      // Two changes on top of the same version: the second never saw the first, so gbrain had to refuse one of them.
      const based = Map.groupBy(requests.filter(entry => entry.base && entry.answer !== 'refused' && doneBy(entry, right) < Infinity), entry => entry.base!);
      for (const [base, both] of based) if (both.length > 1) say('kept', `${both.length} changes were all accepted on top of version ${base}`);
      for (const reading of right) for (const { check, what } of reading.but ?? []) say(check, what, reading);
      for (const { reading, should } of wrong) {
        const { shows, unlike } = reading, gone = should.every(entry => entry.rev === null), deleted = should.some(entry => entry.rev === null && entry !== START), none = deleted ? 'gone' : 'absent';
        const then = records || !requests.length ? '' : `: should be ${[...new Set(should.map(entry => entry.rev === null ? none : `revision ${entry.rev}`))].join(' or ')}`;
        const older = requests.find(entry => entry.n === shows[0]), at = records ? '' : ` at revision ${older?.rev}`, though = older?.answer === 'refused' ? ', though it was refused' : '';
        if (shows.includes(START.n)) say('kept', `${kind}${records ? "can't be found any more" : 'lost'}${then}`, reading);
        else if (unlike && !(records && requests.length && gone)) say(unlike.check, `${unlike.what}${then}`, reading);
        else if (reading.listed) say(deleted ? 'gone' : 'kept', `is in the list${deleted ? ' again' : ''}, which doesn't say with which text${then}`, reading);
        else if (gone && deleted) say('gone', `${kind}came back${at}${though}`, reading);
        else if (gone) say('kept', `${kind}is there${at}${though}${then}`, reading);   // it never was, by all that is known
        else say('kept', `is at revision ${older!.rev}${older!.answer === 'refused' ? ', which was refused' : ''}${then}`, reading);
      }
    }
  }
  return findings;
}

/**
 * Up to ten of these pages, each with a word that only it has. `right`: the readings that found a page as it should be. A request that is still open may
 * be done before the search comes: the page is left out if its word might be gone then.
 */
export function askable(seed: string, { entries, readings }: Story, right: readonly Reading[], pages: ReadonlyMap<string, Page | undefined>, random: () => number): { place: string; word: string }[] {
  return shuffled(random, right.flatMap(({ slug, shows }) => {
    const page = pages.get(slug), entry = entries.find(({ n }) => n === shows[0]), word = page && entry && wordOf(seed, entry); if (!word) return [];
    const requests = entries.filter(one => one.slug === slug && !one.record), next = lastWords(requests, weigh(requests, readings.filter(one => one.slug === slug && !one.record)).right); return next.every(one => textOf(seed, one)?.includes(word)) ? [{ place: page!.place, word }] : [];
  })).slice(0, 10);
}
export interface Hit { place: string; text: string }
/** The hits of a search for each of those words. One of them must be that page, with the word in it. */
export function found(asked: readonly { place: string; word: string }[], hits: readonly (readonly Hit[])[]): Finding[] {
  return asked.filter(({ place, word }, i) => !hits[i]!.some(hit => hit.place === place && hit.text.includes(word)))
    .map(({ place, word }) => ({ check: 'found', slug: place, what: `a search for ${word}, a word of this page, doesn't find it` }));
}
