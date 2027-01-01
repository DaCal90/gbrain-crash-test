// What a stage of a release proof says, and what all of them say together. Nothing here runs gbrain, so whoever makes another check can use it too.
import { cut } from './text.ts';

export const SCHEMA = 'gbrain-release-proof/1';
/**
 * verified: it was looked at, and it is as it was acknowledged. failed: something is wrong, also when somebody knows of it already. blocked: nobody knows, because the check
 * couldn't be made or didn't get to its end. unsupported: this gbrain says itself that it can't do this. not_run: a stage before it ended the run, or nobody asked for it.
 */
export type Status = 'verified' | 'failed' | 'blocked' | 'unsupported' | 'not_run';
/** The worst first. A loss that was seen counts, also when the run then broke off. */
const WORST = ['failed', 'blocked', 'unsupported', 'verified'] as const;
export type Verdict = typeof WORST[number];
/** 2 is for a command that was called wrongly. */
export const EXIT: Record<Verdict, number> = { verified: 0, failed: 1, blocked: 3, unsupported: 4 };
export interface Finding { kind: string; name: string; what: string; /** Named in the list of known faults. It is a fault all the same. */ known?: true }
export interface Stage { stage: string; status: Status; why?: string; seconds?: number; findings?: Finding[]; evidence?: Record<string, unknown> }
/** What was tested. A result about other bytes than these is about another program. */
export interface Subject { revision: string; engine_sha256: string }
/** What another check hands in: its stages, and what it tested. */
export interface Evidence { schema: string; subject: Subject; stages: Stage[] }

/** Only a proof in which every stage was run and is right is one. */
export function verdictOf(stages: readonly Stage[]): Verdict {
  const worst = WORST.find(status => stages.some(stage => stage.status === status)) ?? 'blocked';
  return worst === 'verified' && stages.some(({ status }) => status === 'not_run') ? 'blocked' : worst;
}
/** A commit may be cut to 12 digits or more. Anything else is the same only when it is the same. */
const isSameName = (one: unknown, other: string): boolean => typeof one === 'string' && one.length >= 12 && other.length >= 12 && (one === other || (one.length <= 40 && other.length <= 40 && (one.startsWith(other) || other.startsWith(one))));
const isFinding = (one: any): one is Finding => typeof one?.kind === 'string' && typeof one.name === 'string' && typeof one.what === 'string';
const isStage = (one: any): one is Stage => typeof one?.stage === 'string' && [...WORST, 'not_run'].includes(one.status) && (one.findings === undefined || (Array.isArray(one.findings) && one.findings.every(isFinding)));
/**
 * The stages that another check handed in, named `<its name>: <stage>`. When it tested another revision or another engine program, or says what nobody understands, it is one
 * blocked stage: two measurements of two programs are no proof of one. A stage that calls itself verified and has findings isn't.
 */
export function handedIn(name: string, text: string, subject: Subject): Stage[] {
  const blocked = (why: string): Stage[] => [{ stage: name, status: 'blocked', why }];
  let all: Evidence; try { all = JSON.parse(text) as Evidence; } catch (error) { return blocked(`no JSON: ${cut((error as Error).message, 200)}`); }
  if (all?.schema !== SCHEMA) return blocked(`its schema is ${JSON.stringify(all?.schema)}, not ${SCHEMA}`);
  if (!Array.isArray(all.stages) || !all.stages.length || !all.stages.every(isStage)) return blocked('it has no stages that this tool understands');
  for (const key of ['revision', 'engine_sha256'] as const) if (!isSameName(all.subject?.[key], subject[key])) return blocked(`it tested another ${key}: ${all.subject?.[key] ?? 'it names none'}, and this run ${subject[key]}`);
  return all.stages.map(one => ({ ...one, stage: `${name}: ${one.stage}`, ...(one.status === 'verified' && one.findings?.length ? { status: 'failed' as const, why: 'it calls itself verified and has findings' } : {}) }));
}

/** What another check says itself that it didn't look at or couldn't tell (`not_checked`), under its name. Of another program it says nothing about this one. */
export function openIn(name: string, text: string, subject: Subject): string[] {
  if (handedIn(name, text, subject).every(({ stage }) => stage === name)) return [];
  const { not_checked } = JSON.parse(text) as { not_checked?: unknown }; return Array.isArray(not_checked) ? not_checked.filter((one): one is string => typeof one === 'string').map(one => `${name}: ${one}`) : [];
}

/** The case there-and-back, as a stage. A request that gbrain refuses by name was never acknowledged, so nothing is lost. It is something that this gbrain can't do all the same, and it is named. `said`: what release-check.ts printed, or the evidence of a recorded stage. */
export function historyOf(found: readonly Finding[], said: { verdict?: string; runs?: number; acknowledged?: number; refused?: readonly { op: string; name: string; why: string }[] }): Pick<Stage, 'status' | 'why'> & { findings: Finding[] } {
  const refused = (said.refused ?? []).map(({ op, name, why }): Finding => ({ kind: 'refused', name, what: `${op}: ${why}` })), findings = [...found.filter(({ kind }) => kind !== 'refused'), ...refused], kinds = new Set(findings.map(({ kind }) => kind));
  if (['lost_write', 'wrong_read', 'late_write'].some(kind => kinds.has(kind))) return { status: 'failed', findings };
  if (!said.runs || !said.acknowledged) return { status: 'blocked', why: 'no change was acknowledged, so this shows nothing', findings };
  return { status: said.verdict === 'incomplete' || kinds.has('incomplete') ? 'blocked' : findings.length ? 'unsupported' : 'verified', findings };
}
/**
 * The kinds of row that no evidence of this run has. Two empty tables are the same, so a fault in them doesn't show, and a check of rows calls itself verified. Undefined when nobody
 * compared rows. `known`: checks such as `facts.succession`, or whole tables such as `facts`, that somebody named with --not-shown.
 */
export function unseen(stages: readonly Stage[], known: readonly string[] = []): Stage | undefined {
  const seen = new Map<string, boolean>();
  for (const { stage, evidence } of stages) if (Array.isArray(evidence?.shows_nothing_about)) for (const [check, status] of Object.entries((evidence.checks ?? {}) as Record<string, string>)) { const name = `${stage.split(', ').at(-1)}: ${check}`; seen.set(name, seen.get(name) === true || status !== 'empty'); }
  if (!seen.size) return undefined;
  const none = [...seen].filter(([, any]) => !any).map(([name]) => name).sort(), isKnown = (name: string) => { const check = name.split(': ')[1]!; return known.includes(check) || known.includes(check.split('.')[0]!); }, open = none.filter(name => !isKnown(name));
  return { stage: 'every kind of row was there to compare', status: open.length ? 'blocked' : 'verified', ...(open.length ? { why: 'No evidence of this run has such rows, so a fault there doesn\'t show.' } : {}),
    findings: open.map(name => ({ kind: 'not_shown', name, what: 'both sides are empty in every evidence' })), evidence: { compared: seen.size - none.length, not_shown: none, named_with_not_shown: none.filter(isKnown) } };
}
/**
 * With two old brains in one run: the findings and the stages that aren't right on one of them alone, by the first words of their stage names. What both show isn't about the old brain. Rows have numbers of
 * their own on each side and dates of the run, so a finding counts by its kind and its name, and those about dates only by their kind. Which save of somebody else is lost is a race. Of numbered rows and
 * such saves only how many there are counts: the second one on this side has the second one on the other.
 */
const NUMBERED = /^(\w+\.\w+: \w+ |notes\/while-(?:move|back)-)\d+$/;
export function oneSided(stages: readonly Stage[], titles: readonly string[]): { stage: string; kind: string; name: string }[] {
  // A stage that only one of them has, such as a check that asks Postgres, has nothing to be compared with.
  const has = (title: string, short: string) => stages.some(({ stage }) => stage === `${title}${short}`), of = (title: string) => new Map(stages.filter(({ stage }) => stage.startsWith(title) && titles.every(other => has(other, stage.slice(title.length)))).flatMap(({ stage, status, findings = [] }) => {
    const short = stage.slice(title.length), met = new Map<string, string[]>(), plain = (kind: string, name: string) => { const same = name.match(NUMBERED)?.[1]; if (!same) return name; const all = met.get(kind + same) ?? []; if (!all.includes(name)) all.push(name); met.set(kind + same, all); return `${same}number ${all.indexOf(name) + 1}`; };
    return [...(status === 'verified' ? [] : [[`${short}\n${status}`, { stage, kind: status, name: 'the stage' }] as const]), ...findings.map(({ kind, name }) => [`${short}\n${kind}\n${/_time|_date/.test(kind) ? '' : plain(kind, name)}`, { stage, kind, name }] as const)];
  }));
  const [one, other] = titles.map(of) as [ReturnType<typeof of>, ReturnType<typeof of>]; return [...[...one].filter(([key]) => !other.has(key)), ...[...other].filter(([key]) => !one.has(key))].map(([, what]) => what);
}

/** What this tool doesn't look at, each with the checks that do. */
const NOT_CHECKED: readonly (readonly [what: string, ...by: string[]])[] = [['links between pages', 'rows', 'compare'], ['when a page was saved', 'rows'], ['takes and grades while the brain is on the Rust engine'], ['timeline dates', 'compare'], ['private pages and facts', 'told', 'compare'], ['several sources or members'],
  ['notes in your own Git repository'], ['Google sources'], ['a full disk during the move'], ['embeddings'], ['search results'], ['a computer or a Postgres server in another time zone than UTC'], ['a GBrain that is updated while the brain is on the Rust engine']];
/** What a run never looked at. What its own checks look at isn't in the list: the same report would name a fault in the links and say that nobody looked at links. */
export function notChecked(checks: readonly string[], postgres: boolean, othersSave: boolean): string[] {
  const has = new Set(checks.map(name => name.split('@')[0]!)), all = (by: readonly string[]) => by.length > 0 && by.every(name => has.has(name));
  return [...NOT_CHECKED.filter(([, ...by]) => !all(by)).map(([what, ...by]) => by.length ? `${what} (--check ${by.join(' and --check ')} ${by.length > 1 ? 'do' : 'does'})` : what), ...(postgres ? ['what somebody does to a fact, a tag, a date or a link while a Postgres brain is copied'] : ['Postgres']), ...(othersSave || all(['saves', 'again']) ? [] : ['somebody who saves while the commands run'])];
}
