// The saves that an earlier run recorded, and what it saw of the way back and of the backup, judged once more. It starts no gbrain and changes nothing in that folder.
// A recording speaks for the commit and the engine that it was made with, and for no other: each of those gets an answer of its own, and the exit code is that of the worst.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { EXIT, handedIn, SCHEMA, verdictOf, type Stage } from './kit/release-proof/proof.ts';
import { judgedAgain, THIS_WAY, RECOVERED } from './checks/return/judge.ts';
import { run } from './setup.ts';

interface Subject { revision: string; engine_sha256: string }
interface Recording { file: string; how: 'again' | 'saves' | 'return'; subject?: Subject; missing?: boolean }
const below = (at: string): string[] => lstatSync(at).isDirectory() ? readdirSync(at).sort().flatMap(name => name === 'node_modules' || name === 'tree' || name.endsWith('.json.checks') || lstatSync(join(at, name)).isSymbolicLink() ? [] : below(join(at, name))) : at.endsWith('.json') ? [at] : [];
const read = (file: string): any => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };
/** The recordings, by what is in them and not by their names. `saves-during-back.json` doesn't say itself which commit it is of. The result beside it does. */
function recordingOf(file: string): Recording | undefined {
  const all = read(file);
  if (['gbrain-recovery/1', 'gbrain-repeat/1'].includes(all?.format)) return { file, how: 'again', ...(all.revision?.commit && all.revision?.engine_sha256 ? { subject: { revision: all.revision.commit, engine_sha256: all.revision.engine_sha256 } } : {}) };
  if (all?.schema === SCHEMA && Array.isArray(all.stages) && all.stages.some((one: any) => one?.stage === THIS_WAY || one?.stage === RECOVERED)) return { file, how: 'return', ...(all.subject?.revision && all.subject.engine_sha256 ? { subject: { revision: all.subject.revision, engine_sha256: all.subject.engine_sha256 } } : {}) };
  if (/^return-(?:pglite|postgres)(?:-\d+)?\.json$/.test(basename(file))) return { file, how: 'return' };
  if (!Array.isArray(all?.rounds) || !all.old_brain) return undefined;
  const beside = join(dirname(file), 'result.json'), subject = existsSync(beside) ? read(beside)?.subject : undefined, sha = createHash('sha256').update(readFileSync(file)).digest('hex');
  // The result has the digest of the recording that it judged. Without it, or with another one, the two needn't belong together.
  const belongs = subject?.revision && subject.engine_sha256 && (read(beside).stages as Stage[] | undefined)?.some(({ evidence }) => evidence?.recording_sha256 === sha);
  return { file, how: 'saves', ...(belongs ? { subject: { revision: subject.revision, engine_sha256: subject.engine_sha256 } } : {}) };
}

export async function replay(place: string, kit: string): Promise<number> {
  const files = below(place), found = files.flatMap(file => recordingOf(file) ?? []), groups = new Map<string, Recording[]>();
  // A truncated or missing recording would otherwise disappear if another run in the folder passed.
  // Match recorded content, including a renamed file. Ignore unrelated JSON and other kinds of checks.
  const accounted = new Set(found.filter(one => one.how === 'saves').map(one =>
    join(dirname(one.file), createHash('sha256').update(readFileSync(one.file)).digest('hex'))));
  for (const file of files) {
    if (basename(file) !== 'result.json') continue;
    const result = read(file);
    if (result?.schema !== SCHEMA || !Array.isArray(result.stages)) continue;
    const absent = result.stages.some((stage: Stage) => {
      const digest = stage?.evidence?.recording_sha256;
      return /^saves(?::|$)/.test(stage?.stage ?? '') && typeof digest === 'string' &&
        !accounted.has(join(dirname(file), digest));
    });
    if (absent) found.push({ file, how: 'saves', missing: true });
  }
  if (!found.length) { console.error(`NOBODY KNOWS: ${place} has no recordings. They are in run-N/ of a result: return-<database>.json, and in <database>/ below it saves-during-back.json and again/`); return EXIT.blocked; }
  const temporary = mkdtempSync(join(tmpdir(), 'mc-replay-'));
  // The files of one again/ folder are one recording. Two runs of the same commit stay two.
  for (const one of found) { const key = [one.how === 'again' ? dirname(one.file) : one.file, one.how, one.subject?.revision, one.subject?.engine_sha256].join('\n'); groups.set(key, [...(groups.get(key) ?? []), one]); }
  const proofs = new Map<string, { subject: Subject | null; stages: Stage[] }>();
  try {
    for (const [i, some] of [...groups.values()].entries()) {
      const { how, subject, file } = some[0]!, at = relative(place, how === 'again' ? dirname(file) : file) || basename(place), key = subject ? `${subject.revision} ${subject.engine_sha256}` : '', to = join(temporary, `${i}.json`); let stages: Stage[];
      if (some[0]!.missing) stages = [{ stage: at, status: 'blocked', why: 'the save recording named by this result is missing, incomplete or changed' }];
      else if (!subject) stages = [{ stage: at, status: 'blocked', why: how === 'return' ? 'it doesn\'t say which commit and engine it is of' : 'nobody knows which commit and engine it is of: no result.json beside it names this recording' }];
      else if (how === 'return') {
        const text = readFileSync(file, 'utf8'), as_it_is = handedIn('return', text, subject), isWhole = as_it_is[0]!.stage !== 'return', all = isWhole ? JSON.parse(text) : undefined;
        stages = (isWhole ? handedIn('return', JSON.stringify({ ...all, stages: judgedAgain(all.stages) }), subject) : as_it_is).map(one => ({ ...one, stage: `${at}: ${one.stage}` }));
        // A run that went on after a stop asked the open questions once more, and its answer is in the file without a number. What was wrong before still counts.
        if (/-\d+\.json$/.test(file) && existsSync(file.replace(/-\d+\.json$/, '.json'))) stages = stages.filter(({ status }) => status === 'failed');
      }
      else {
        const ran = how === 'again' ? await run(['python3', '-I', '-B', join(kit, 'checks/again/again.py'), '--revision', subject.revision, '--engine-sha256', subject.engine_sha256, '--stages', to, '--judge', ...some.map(one => one.file)])
          : await run(['python3', '-I', '-B', join(kit, 'checks/recovery/during.py')], { env: { DURING_REPLAY: file, PROOF_REVISION: subject.revision, PROOF_ENGINE_SHA256: subject.engine_sha256, PROOF_STAGES: to } });
        stages = existsSync(to) ? handedIn(at, readFileSync(to, 'utf8'), subject) : [{ stage: at, status: 'blocked', why: `it can't be judged: ${ran.err.trim().slice(-300)}` }];
      }
      const proof = proofs.get(key) ?? { subject: subject ?? null, stages: [] }; proof.stages.push(...stages); proofs.set(key, proof);
    }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
  const all = [...proofs.values()].map(one => ({ ...one, verdict: verdictOf(one.stages) })), verdict = verdictOf(all.flatMap(({ stages }) => stages));
  for (const one of all) {
    console.error(`\n${one.subject ? `commit ${one.subject.revision.slice(0, 12)}, engine ${one.subject.engine_sha256.slice(0, 12)}` : 'commit not known'}: ${one.verdict}`);
    for (const { stage, status, why, findings } of one.stages) { console.error(`  ${status.padEnd(11)} ${stage}${why ? `: ${why.replace(/\s+/g, ' ')}` : ''}`); for (const { kind, name, what } of (findings ?? []).slice(0, 5)) console.error(`                ${kind}: ${name}: ${what.replace(/\s+/g, ' ').slice(0, 300)}`); if ((findings?.length ?? 0) > 5) console.error(`                and ${findings!.length - 5} more`); }
  }
  console.error(`\n${found.length} recordings of ${all.filter(({ subject }) => subject).length} commits and engines judged again, without running gbrain: ${verdict}`);
  if (!process.stdout.isTTY) console.log(JSON.stringify({ schema: SCHEMA, replayed: place, verdict, exit: EXIT[verdict], proofs: all }));
  return EXIT[verdict];
}
