// What a run leaves behind: which program its measurements are about, what a rehearsal that was stopped had found already, and which file shows what. Nothing here runs gbrain.
import { copyFileSync, existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { handedIn, type Finding, type Stage, type Status, type Subject, type Verdict } from './kit/release-proof/proof.ts';

const sha = (what: string | Uint8Array): string => new Bun.CryptoHasher('sha256').update(what).digest('hex');
/** Everything below a folder, by name, a line each: its sha256, or for a link where it goes. `sha256sum -c` reads it. What is called one of `except` isn't looked at, at the top only. */
export function linesOf(root: string, except: readonly string[] = []): string[] {
  const all: string[] = [], walk = (at: string): void => { for (const one of readdirSync(at, { withFileTypes: true })) { const path = join(at, one.name), name = relative(root, path); if (one.name === '.DS_Store' || (at === root && except.includes(one.name))) continue; if (one.isDirectory()) walk(path); else if (one.isSymbolicLink()) all.push(`# link ${name} -> ${readlinkSync(path)}`); else if (one.isFile()) all.push(`${sha(readFileSync(path))}  ${name}`); } };
  walk(root); return all.sort();
}
/** What Git makes of a folder: each file as `<mode> <number>`, and the number of the whole. Both come from the content alone, so they are the commit's own or it is other content. What is called one of `except` isn't looked at, at the top only. */
export function gitOf(root: string, except: readonly string[] = []): { files: Map<string, string>; tree: string } {
  const files = new Map<string, string>(), id = (kind: 'blob' | 'tree', body: Uint8Array): Buffer => Buffer.from(new Bun.CryptoHasher('sha1').update(`${kind} ${body.length}\0`).update(body).digest());
  const walk = (at: string): Buffer => id('tree', Buffer.concat(readdirSync(at, { withFileTypes: true }).filter(({ name }) => name !== '.DS_Store' && (at !== root || !except.includes(name))).flatMap(one => {
    const path = join(at, one.name), isFolder = one.isDirectory(); if (isFolder && !readdirSync(path).some(name => name !== '.DS_Store')) return [];   // Git has no empty folders
    const mode = isFolder ? '40000' : one.isSymbolicLink() ? '120000' : statSync(path).mode & 0o100 ? '100755' : '100644', number = isFolder ? walk(path) : id('blob', one.isSymbolicLink() ? Buffer.from(readlinkSync(path)) : readFileSync(path)); if (!isFolder) files.set(relative(root, path), `${mode} ${number.toString('hex')}`);
    return [{ by: Buffer.from(isFolder ? `${one.name}/` : one.name), row: Buffer.concat([Buffer.from(`${mode} ${one.name}\0`), number]) }];   // Git sorts a folder as if its name ended in a slash
  }).sort((a, b) => Buffer.compare(a.by, b.by)).map(({ row }) => row)));
  const tree = walk(root).toString('hex'); return { files, tree };
}
const nameOf = (line: string): string => line.startsWith('# link ') ? line.slice(7).split(' -> ')[0]! : line.slice(66);
/** What isn't as the list says: changed, gone, or there without being in it. A bunfig.toml that somebody adds changes what runs, too. */
export function differing(was: readonly string[], is: readonly string[]): Finding[] {
  const [old, now] = [was, is].map(all => new Map(all.map(line => [nameOf(line), line]))) as [Map<string, string>, Map<string, string>];
  return [...new Set([...old.keys(), ...now.keys()])].sort().flatMap(name => old.get(name) === now.get(name) ? [] : [{ kind: old.has(name) && now.has(name) ? 'changed' : old.has(name) ? 'missing' : 'added', name, what: 'the tested folder isn\'t what was unpacked' }]);
}
/** This tool, byte for byte: its programs and what they read. */
export const toolOf = (here: string): string => sha([...readdirSync(here).filter(name => /\.ts$/.test(name) && lstatSync(join(here, name)).isFile()).sort().map(name => `${sha(readFileSync(join(here, name)))}  ${name}`), ...['checks', 'kit'].flatMap(name => linesOf(join(here, name)).filter(line => !line.includes('__pycache__')).map(line => `${name}: ${line}`))].join('\n'));

/** All that has to be the same for two measurements to be about one program. */
export interface About extends Subject { rows_sha256: string; packages_sha256: string; tool_sha256: string; bun: string }
const CALLED: Record<keyof About, string> = { revision: 'commit', engine_sha256: 'engine program', rows_sha256: 'reader of the Rust store', packages_sha256: 'packages', tool_sha256: 'copy of this tool', bun: 'Bun' };
export interface Run { run: string; ended: boolean; verdict?: Verdict; because?: string; /** Undefined when it is about the same program. */ another?: string }
/** The runs in a result folder, the oldest first, and how each is about another program than `about`. */
export function runsIn(out: string, about?: About): Run[] {
  return readdirSync(out).flatMap(name => { const n = Number(name.match(/^run-(\d+)$/)?.[1]); return n ? [n] : []; }).sort((a, b) => a - b).map(n => {
    const at = join(out, `run-${n}`), read = (name: string): any => { try { return JSON.parse(readFileSync(join(at, name), 'utf8')); } catch { return undefined; } }, was = read('about.json') as About | undefined, end = read('outcome.json');
    const other = about && was ? (Object.keys(CALLED) as (keyof About)[]).filter(key => was[key] !== about[key]).map(key => CALLED[key]) : [];
    return { run: `run-${n}`, ended: Boolean(end), ...(end ? { verdict: end.verdict, because: end.outcome?.because } : {}), ...(!was ? { another: 'it doesn\'t say which program it tested' } : other.length ? { another: `another ${other.join(', another ')}` } : {}) };
  });
}

/** The lines that the kit wrote until it was stopped (result.txt), as stages. A line without seconds ends in its reason, and nobody can tell where the name ends: there the name is all of it. */
export function linesAsStages(text: string): Stage[] {
  const all: Stage[] = [];
  for (const line of text.split('\n')) {
    const [, status, rest] = line.match(/^(verified|failed|blocked|unsupported) +(.+)$/) ?? [];
    if (rest) { const timed = rest.match(/^(.+?), (\d+(?:\.\d+)?) s(?:: (.*))?$/); all.push({ stage: timed?.[1] ?? rest, status: status as Status, ...(timed ? { seconds: Number(timed[2]) } : {}), ...(timed?.[3] ? { why: timed[3] } : {}), findings: [] }); continue; }
    const [, kind, name, what] = line.match(/^ {14}(\w+): (.+?): (.*)$/) ?? []; if (kind && all.length) all.at(-1)!.findings!.push({ kind, name: name!, what: what! });
  }
  return all;
}
// The numbers of rows and of racing saves are other ones each time, and so are the dates: these are the same finding by their kind.
const plain = (text: string): string => /^\w+\.\w+: |^guides\/during-|^notes\/while-/.test(text) ? text.replace(/\d+/g, '#') : text;
// A name can have a colon in it, and out of a line nobody can tell where it ends. So the whole text has to begin with a name that is known.
const isKnown = (one: Finding, known: readonly Finding[]): boolean => { const text = plain(`${one.name}: ${one.what}`); return known.some(({ kind, name }) => kind === one.kind && (/_time|_date/.test(kind) || text.startsWith(`${plain(name)}: `))); };
/** What an earlier look at the same brain and program found and `now` doesn't say. A loss that was seen counts, also when the run then broke off. What it couldn't judge was asked again, so that doesn't. */
export function unsaid(before: readonly Stage[], now: readonly Stage[]): Stage[] {
  return before.filter(({ status }) => status === 'failed' || status === 'unsupported').flatMap(one => {
    const said = now.filter(({ stage }) => one.stage === stage || one.stage.startsWith(`${stage}: `)).sort((a, b) => b.stage.length - a.stage.length)[0], left = (one.findings ?? []).filter(finding => !isKnown(finding, said?.findings ?? []));
    return left.length || (!one.findings?.length && said?.status !== one.status) ? [{ ...one, findings: left }] : [];
  });
}
/** What a check wrote line by line: result.txt of a rehearsal, and the logs of checks/return. */
const linesFiles = (at: string): string[] => readdirSync(at).flatMap(name => /^(?:pglite|postgres)-\d+$/.test(name) && existsSync(join(at, name, 'result.txt')) ? [`${name}/result.txt`] : /^(?:return-\w+-\d+|over)\.log$/.test(name) ? [name] : []);
type Marks = Record<string, number | string>;
/** What stopped-at.json was to say when there was no room for it. This start goes by it all the same. */
const unwritten = new Map<string, Marks>();
const marksOf = (at: string): Marks => { try { return unwritten.get(at) ?? (JSON.parse(readFileSync(join(at, 'stopped-at.json'), 'utf8')) as Marks | null) ?? {}; } catch { return {}; } };
const putMarks = (at: string, marks: Marks): void => { const file = join(at, 'stopped-at.json'); try { writeFileSync(`${file}.part`, JSON.stringify(marks)); renameSync(`${file}.part`, file); unwritten.delete(at); } catch { rmSync(`${file}.part`, { force: true }); unwritten.set(at, marks); } };
/** Once there is room again: the next start has to know it too. */
export const stillToWrite = (at: string): void => { const marks = unwritten.get(at); if (marks) putMarks(at, marks); };
const endsOf = (at: string): Record<string, number> => Object.fromEntries(Object.entries(marksOf(at)).filter((one): one is [string, number] => Number.isInteger(one[1])));
/** What each --check of a rehearsal has written, in the order in which they ran. release-proof.ts keeps it beside its report, under the name of the check. One that says what it has found while it still works has a file there before its end. */
const CHECKS = 'result.json.checks', AT_STOP = '.at-stop', textAt = (path: string): string => { try { return readFileSync(path, 'utf8'); } catch { return ''; } }, sumOf = (file: string): string => `sha256 of ${file}`;
const checkFiles = (at: string): string[] => readdirSync(at).filter(name => /^(?:(?:pglite|postgres)-\d+|over)$/.test(name) && existsSync(join(at, name, CHECKS))).flatMap(name => readdirSync(join(at, name, CHECKS)).filter(one => /^\d+-.+\.json$/.test(one)).sort((a, b) => parseInt(a) - parseInt(b)).map(one => `${name}/${CHECKS}/${one}`));
/** The parts of a release check, each with one file for its result. */
const PARTS = ['over/result.json', 'saves.json', 'killed.json', 'again.json', 'beside.json'];
/** A file as it was when its run was stopped. What was written later, or only then, isn't evidence: undefined. Empty when a full disk left no copy of it and it is another one now: then nobody can tell. */
export function atStop(at: string, file: string): string | undefined {
  const ends = endsOf(at), path = join(at, file), was = ends[file]; if (was === undefined ? ends[`${file.split('/')[0]}/`] !== undefined : was < 0) return undefined;
  if (was !== undefined && existsSync(`${path}${AT_STOP}`)) return textAt(`${path}${AT_STOP}`); if (!existsSync(path)) return undefined; const text = textAt(path); return was === undefined || marksOf(at)[sumOf(file)] === sha(text) ? text : '';
}
const plainly = (one: Finding): string => `${one.kind}: ${one.name}: ${one.what}`.replace(/\s+/g, ' ');
/** What the log says that a check found lost or wrong, and the file of that check (`checks`) doesn't. Both are of one moment, so each number counts. In the log a finding is one line. */
export const onlyInLog = (lines: readonly Stage[], checks: readonly Stage[]): Stage[] => lines.filter(({ status }) => status === 'failed' || status === 'unsupported').flatMap(one => {
  const its = checks.filter(({ stage }) => one.stage === stage || one.stage.startsWith(`${stage}: `)), has = new Set(its.flatMap(({ findings = [] }) => findings.map(finding => plainly({ ...finding, what: finding.what.split('\n')[0]! })))), left = (one.findings ?? []).filter(finding => !has.has(plainly(finding)));
  return left.length || (!one.findings?.length && !its.some(({ status }) => status === one.status)) ? [{ ...one, findings: left, ...(its[0]?.evidence ? { evidence: its[0].evidence } : {}) }] : [];
});
/** The stages of the checks of one rehearsal, or of the part `over`, that hadn't been handed over yet: `lines` are those that had, and of a check that was cut off in between the rest counts. As they were when it was stopped. */
export function checksIn(at: string, rehearsal: string, lines: readonly Stage[], subject: Subject): Stage[] {
  return checkFiles(at).filter(file => file.startsWith(`${rehearsal}/`)).flatMap(file => {
    const name = ((one: string) => { try { return decodeURIComponent(one); } catch { return one; } })(file.slice(file.lastIndexOf('/') + 1).replace(/^\d+-|\.json$/g, '')); const text = atStop(at, file); if (text === undefined) return [];
    return handedIn(name, text, subject).flatMap(one => {
      const line = lines.find(({ stage }) => stage === one.stage || stage.startsWith(`${one.stage}: `)), there = new Set(line?.findings?.map(plainly)), left = (one.findings ?? []).filter(finding => !there.has(plainly(finding)));
      return line && !left.length ? [] : [{ ...one, ...(line ? { findings: left } : {}), evidence: { ...one.evidence, file } }];
    });
  });
}
/** Called before the programs of a run are ended. A check whose gbrain is killed under it can take that for a page that is gone, so what it writes from here on isn't evidence. */
export function stopHere(at: string, part?: string): void {
  // `part`: only this one of a release check, when its time is over and the others go on.
  const ends = endsOf(at), sums: Marks = Object.fromEntries(Object.entries(marksOf(at)).filter(([, sum]) => typeof sum === 'string')), mine = (file: string) => !part || [`${part}.log`, `${part}.json`].includes(file) || file.startsWith(`${part}/`), checks = checkFiles(at), isOver = (name: string) => existsSync(join(at, name, 'exit')), kept: string[] = [];
  const keep = (file: string): void => { if (ends[file] !== undefined) return; const path = join(at, file); ends[file] = statSync(path).size; sums[sumOf(file)] = sha(textAt(path)); kept.push(path); };
  for (const file of linesFiles(at)) if (mine(file)) ends[file] ??= statSync(join(at, file)).size;
  for (const file of existsSync(join(at, 'kind.txt')) ? PARTS : []) if (mine(file)) { if (existsSync(join(at, file))) keep(file); else ends[file] ??= -1; }
  // A folder with a mark and no entry for one of its files: that one came after the stop. So a second stop has nothing to add to it.
  for (const name of readdirSync(at)) if (/^(?:pglite|postgres)-\d+$/.test(name) ? !isOver(name) : name === 'over' && ends['over/result.json'] === -1 && mine('over/')) { if (ends[`${name}/`] !== undefined) continue; ends[`${name}/`] = 0; ends[name === 'over' ? 'over.log' : `${name}/result.txt`] ??= 0; for (const file of checks) if (file.startsWith(`${name}/`)) keep(file); }
  // On a full disk the list goes first, because it is short and can tell by itself whether a file is still the same. And without room for either the programs have to be ended all the same.
  putMarks(at, { ...sums, ...ends }); for (const path of kept) try { copyFileSync(path, `${path}${AT_STOP}`); } catch { rmSync(`${path}${AT_STOP}`, { force: true }); }
}
/** The stages in such a file, up to where its run was stopped. While it is still written, its last line may be half a line, and that one waits. */
export const stagesIn = (at: string, file: string): Stage[] => { const end = endsOf(at)[file], bytes = readFileSync(join(at, file)); return linesAsStages(bytes.subarray(0, end ?? bytes.lastIndexOf(10) + 1).toString('utf8')); };
/** How far the checks of a run have written. Another text than before: one of them has found something more. */
export const grownTo = (at: string): string => [...linesFiles(at).map(file => `${file} ${statSync(join(at, file)).size}`), ...[...checkFiles(at), ...['saves.json', 'again.json'].filter(name => existsSync(join(at, name)))].map(file => { try { return `${file} ${JSON.stringify((JSON.parse(textAt(join(at, file))) as { stages: Stage[] }).stages.map(({ stage, status, findings }) => [stage, status, findings?.length]))}`; } catch { return file; /* it is being written */ } })].join('\n');
/** What checks/return had found when it was asked earlier in this run, whether it got to its end or not. */
export const returnsBefore = (at: string, database: string, now: readonly Stage[]): Stage[] => linesFiles(at).filter(file => file.startsWith(`return-${database}-`)).sort().flatMap(file => unsaid(stagesIn(at, file), now).map(one => ({ ...one, stage: `${database}: return: ${one.stage}, asked earlier`, evidence: { file, rehearsal: 'one of this run that was asked again' } })));
/** Where a stage of a rehearsal can be read: what a check wrote is a file of its own. */
export const fileOf = (rehearsal: string, { evidence }: Stage, otherwise: string): string => typeof evidence?.stages_file === 'string' ? `${rehearsal}/${evidence.stages_file}` : typeof evidence?.file === 'string' && evidence.file.startsWith(`${rehearsal}/${CHECKS}/`) ? evidence.file : otherwise;
/** The other rehearsals of a database in this run: one was stopped, and one may have got to its end after its tool was killed. `used`: the one whose result counts. The newest speaks first, and an older one adds what no newer one says: two stops don't make one loss two. `judge` takes what the guide names for a limit. */
export function others(at: string, database: string, used: string, now: readonly Stage[], subject: Subject, judge: (one: Stage, folder: string) => Stage = one => one): Stage[] {
  const said = [...now], number = (name: string) => Number(name.slice(database.length + 1));
  return readdirSync(at).filter(name => new RegExp(`^${database}-\\d+$`).test(name) && name !== used).sort((a, b) => number(b) - number(a)).flatMap(name => {
    // A full disk or a stop can cut the result off. Its lines were written one by one before that.
    const whole = join(at, name, 'result.json'), lines = join(at, name, 'result.txt'), isWhole = ((): boolean => { try { JSON.parse(readFileSync(whole, 'utf8')); return true; } catch { return false; } })(), file = `${name}/result.${isWhole ? 'json' : 'txt'}`; if (!isWhole && !existsSync(lines)) return [];
    const got = (isWhole ? handedIn(database, readFileSync(whole, 'utf8'), subject).map(one => ({ ...one, stage: one.stage.slice(database.length + 2) })) : (said => [...said, ...checksIn(at, name, said, subject)])(stagesIn(at, file))).map(one => judge(one, join(at, name)));
    const left = unsaid(got, said); said.push(...got);
    return left.map(one => ({ ...one, stage: `${database}: ${one.stage}, in ${name}${isWhole ? '' : ', which didn\'t get to its end'}`, evidence: { ...one.evidence, file: fileOf(name, one, file), rehearsal: isWhole ? 'another one of this run' : 'one of this run that didn\'t get to its end' } }));
  });
}

export interface File { file: string; bytes: number; sha256: string }
/** Every file of a run but its answer, so that somebody who gets the folder can see that it is whole. */
export function filesIn(at: string): File[] {
  const all: File[] = [], walk = (folder: string): void => { for (const one of readdirSync(folder, { withFileTypes: true })) { const path = join(folder, one.name); if (one.isDirectory()) walk(path); else if (one.isFile() && !/^(?:outcome|so-far|stopped-at)\.json/.test(relative(at, path))) { const bytes = readFileSync(path); all.push({ file: relative(at, path), bytes: bytes.length, sha256: sha(bytes) }); } } };
  walk(at); return all.sort((a, b) => a.file < b.file ? -1 : 1);
}
/** What is left of the files that a result names as its evidence, when that result is handed in. `changed`: another content than the one it was written about. */
export interface Beside { file: string; named: number; missing: string[]; changed: Finding[] }
/** Undefined when it names none, as another check's file does, or when its run hadn't ended: that one went on and wrote more. */
export function besideOf(file: string, text: string): Beside | undefined {
  const ran = (() => { try { return JSON.parse(text)?.ran; } catch { return undefined; } })(), named = Array.isArray(ran?.files) && ran.stopped === false ? (ran.files as Partial<File>[]).filter((one): one is File => typeof one?.file === 'string' && typeof one.sha256 === 'string') : []; if (!named.length) return undefined;
  const folder = dirname(realpathSync(file)), missing: string[] = [], changed: Finding[] = [];
  for (const one of named) { const path = join(folder, one.file), isThere = !relative(folder, path).startsWith('..') && existsSync(path) && statSync(path).isFile(); if (!isThere) missing.push(one.file); else if (sha(readFileSync(path)) !== one.sha256) changed.push({ kind: 'changed', name: one.file, what: 'it has another sha256 than when the run ended' }); }
  return { file, named: named.length, missing, changed };
}
export const besideLine = (name: string, { file, named, missing, changed }: Beside): string => `Handed in: ${name}, ${file}. ${missing.length === named ? `None of its ${named} files is beside it, so what it measured can only be read where it was tested` : `${missing.length ? `${missing.length} of its ${named} files aren't beside it: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more. ` : '. '}` : ''}${changed.length ? `${changed.length} are other ones than when it ended` : `${missing.length ? 'The others' : `Its ${named} files`} are beside it, as it left them`}`}`;
const NAMED: Record<Status, string> = { verified: 'right', failed: 'wrong', blocked: 'not known', unsupported: 'refused by gbrain', not_run: 'not run' };
export const counted = (stages: readonly Stage[]): Partial<Record<Status, number>> => { const all: Partial<Record<Status, number>> = {}; for (const { status } of stages) all[status] = (all[status] ?? 0) + 1; return all; };
const inWords = (stages: readonly Stage[]): string => { const all = counted(stages); return (Object.keys(NAMED) as Status[]).filter(status => all[status]).map(status => `${all[status]} ${NAMED[status]}`).join(', '); };
const long = (seconds: number): string => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
/** What ran, and where each part of it can be read. The files with something wrong in them come first. */
export function ranLines(stages: readonly Stage[], ran: { databases: readonly string[]; stopped: boolean; seconds: number; starts: readonly string[]; earlier: readonly Run[] }, not_checked: readonly string[], folder: string): string[] {
  const by = new Map<string, Stage[]>(); for (const one of stages) if (typeof one.evidence?.file === 'string') by.set(one.evidence.file, [...(by.get(one.evidence.file) ?? []), one]);
  const wrong = (all: readonly Stage[]) => all.filter(({ status }) => status !== 'verified').length;
  const idle = stages.filter(({ status }) => status === 'not_run').map(({ stage }) => stage);
  return [
    ...(idle.length ? [`Not run: ${idle.slice(0, 6).join('; ')}${idle.length > 6 ? `; and ${idle.length - 6} more` : ''}`] : []), ...(not_checked.length ? [`Never looked at: ${not_checked.join('; ')}`] : []),
    `Ran:   ${ran.databases.join(' and ') || 'no database'}, ${ran.starts.length > 1 ? `in ${ran.starts.length} starts since ${ran.starts[0]}, the last one ` : ''}${long(ran.seconds)}${ran.stopped ? ' until it was stopped' : ''}. ${stages.length} stages: ${inWords(stages)}`,
    ...ran.earlier.map(({ run, ended, because, verdict, another }) => `Earlier: ${run}, ${another ? `${another}, so it doesn't count here` : 'the same program'}. ${ended ? `It ended as ${verdict}${verdict === 'verified' ? '' : `: ${because}`}` : 'It was stopped'}`),
    `Evidence: ${folder}`, ...[...by].sort(([, a], [, b]) => Number(wrong(b) > 0) - Number(wrong(a) > 0)).map(([file, all]) => `  - ${file}: ${inWords(all)}`),
  ];
}
