// What a finding means for whoever decides on a release. The judge says what is wrong with an answer; this says what became of the save behind it.
import type { Entry, Reading, Story } from './journal.ts';
import { judge, type Check, type Finding } from './judge.ts';
import { MISSING } from './moved.ts';
import { cut } from './text.ts';

/**
 * lost_write: a change that gbrain acknowledged isn't there: no answer has it, or none any more. So is a deletion, or a fact taken back, when what was there before is there again.
 * wrong_read: an answer says what nobody saved; or answers with the change and answers without it take turns. Then the change is there, and some answers are wrong.
 * late_write: no answer had the change at first, and from some moment on every answer has it.
 * unsupported: a page that was acknowledged can't be read, because the engine says that it can't show it, or there is no command for the whole way.
 * incomplete: a command failed or never ended, so nobody knows.
 */
export type Kind = 'lost_write' | 'wrong_read' | 'late_write' | 'unsupported' | 'incomplete';
/** `rule`: what was broken, in the judge's words. `name`: the page, or what is kept beside which page. `write`: the last change that was acknowledged before that answer, by its number in the journal. */
export interface Wrong { kind: Kind; rule: Check; name: string; what: string; when: string; write?: { n: number; op: string } }

/** What this reading shows was true before: nothing yet, or what an earlier change left. A text that was refused never was. */
const isOlder = ({ shows, unlike }: Reading, entries: readonly Entry[]): boolean => !unlike && shows.length > 0 && shows.every(n => n < 0 || entries[n]!.answer !== 'refused');
export function kindOf({ check, slug, reading }: Finding, { entries, readings }: Story, wrong: ReadonlySet<Reading>): Kind {
  if (check === 'goes on') return 'incomplete'; if (!reading || (check !== 'kept' && check !== 'gone') || !isOlder(reading, entries)) return 'wrong_read';
  // All that was read between the last change and the next one is about the same save. How these answers follow each other tells, not any one of them.
  const changes = entries.filter(entry => entry.slug === slug && entry.answer !== 'refused'), last = Math.max(0, ...changes.filter(({ sent }) => sent < reading.from).map(({ answered, sent }) => answered ?? sent)), next = Math.min(...changes.filter(({ sent }) => sent > reading.to).map(({ sent }) => sent));
  const has = readings.filter(one => one.slug === slug && !one.record === !reading.record && one.from > last && one.to < next).toSorted((a, b) => a.to - b.to).map(one => !wrong.has(one)), turns = has.filter((one, i) => i > 0 && one !== has[i - 1]).length;
  return turns > 1 ? 'wrong_read' : turns === 1 && has.at(-1) ? 'late_write' : 'lost_write';
}
const named = (slug: string, entries: readonly Entry[]): string => { const { record, page } = entries.find(entry => entry.slug === slug) ?? {}; return record ? `${record} on ${page}` : slug; };
/** Everything that is wrong in one run, each name once for each kind and rule, at the first moment. `more`: what isn't in the journal, such as a search that found nothing. */
export function wrongs(story: Story, more: readonly (Omit<Finding, 'reading'> & { during: string })[] = []): Wrong[] {
  // The judge gives back the very readings that it couldn't explain.
  const findings = judge(story), wrong = new Set(findings.flatMap(({ reading }) => reading ?? [])), all = new Map<string, Wrong>();
  const add = (finding: Finding, when: string) => {
    const { slug, check, what, reading } = finding, kind = kindOf(finding, story, wrong), name = named(slug, story.entries), last = story.entries.findLast(entry => entry.slug === slug && entry.answer === 'ok' && (!reading || entry.answered! < reading.from));
    const also = kind === 'wrong_read' && reading && isOlder(reading, story.entries) ? '; other answers have it' : ''; const key = `${kind} ${check} ${name}`; if (!all.has(key)) all.set(key, { kind, rule: check, name, what: `${what}${also}`, when, ...(last ? { write: { n: last.n, op: last.op } } : {}) });
  };
  for (const one of findings) add(one, one.reading?.during ?? 'at the end'); for (const { during, ...one } of more) if (['goes on', 'found', 'same'].includes(one.check)) add(one, during); return [...all.values()];
}
/** Requests that the engine refused because it doesn't have them, or not for this page. Nothing was acknowledged, so nothing is lost. */
export const refusals = (entries: readonly Entry[]): { op: string; name: string; why: string }[] => entries.filter(({ answer, said }) => answer !== 'ok' && said && MISSING.test(said))
  .map(({ op, slug, page, said }) => ({ op, name: page ?? slug, why: cut(said!.match(/"message": ?"((?:[^"\\]|\\.)*)/)?.[1] ?? said!, 240) }));
