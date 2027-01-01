// One run of the case there-and-back with one seed, on a new brain that is gone afterwards: how release-check.ts tries to make a brain lose something.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { killBelow } from './agent.ts';
import { thereAndBack } from './cases/there-and-back.ts';
import { Database, Gbrain } from './gbrain.ts';
import type { Beside } from './journal.ts';
import { judge } from './judge.ts';
import { withoutAddresses } from './text.ts';
import { NotSupported, NotTested, Trial } from './trial.ts';
import { refusals, wrongs } from './verdict.ts';

export interface Options { checkout: string; postgres?: string; 'gbrain-engine': string }
/** What it keeps beside pages. A run in which gbrain never acknowledged one of these tested only a part. */
const KEEPS: readonly Beside[] = ['fact', 'grade', 'date'];

let homes = 0;
export async function runOne(engine: 'pglite' | 'postgres', seed: string, folder: string, o: Options) {
  const began = performance.now(), leftovers: (() => Promise<void> | void)[] = []; let trial: Trial | undefined;
  let broke: string | undefined, untested: string | undefined, unsupported = false; const left: string[] = [];
  try {
    // A short name: the Rust engine has a socket in there, and its whole path may be 103 characters long.
    const home = join(folder, String(++homes)); leftovers.push(() => { killBelow(home); try { rmSync(home, { recursive: true, force: true }); } catch (error) { throw new Error(`${home} is still there: ${(error as Error).message}`); } });
    const database = engine === 'postgres' ? new Database(o.postgres!) : undefined; if (database) { leftovers.push(() => database.drop()); await database.create(); }
    const brain = await Gbrain.create(engine, o.checkout, home, 'managed', database);
    trial = new Trial(brain, 'there-and-back', seed, folder, { checkout: o.checkout, postgres: o.postgres, engine: o['gbrain-engine'] }, leftovers); const { journal } = trial;
    leftovers.push(() => { try { journal.close(); } catch (error) { throw new Error(`the journal ${journal.path} may lack its last lines: ${(error as Error).message}`); } });
    await thereAndBack(trial); await trial.search();
    const { entries } = journal, changes = entries.filter(entry => !entry.record), did = changes.filter(entry => entry.answer === 'ok').length;
    if (!did || did < changes.length / 2) throw new NotTested(`gbrain acknowledged only ${did} of ${changes.length} changes to pages`);
    const missing = KEEPS.filter(kind => trial!.brain.can.includes(kind) && !entries.some(entry => entry.record === kind && entry.answer === 'ok')); if (missing.length) throw new NotTested(`gbrain never acknowledged a ${missing.join(' or a ')}`);
  } catch (error) { unsupported = error instanceof NotSupported; if (error instanceof NotTested) untested = error.message; else broke = withoutAddresses(String((error as Error).stack ?? error)); }
  finally { for (const clear of leftovers) try { await clear(); } catch (error) { left.push(withoutAddresses(`couldn't clear up: ${(error as Error).message}`)); } }
  // An answer that came after the last reading of a page, a refusal for example, can show that what was read then can't be right.
  if (trial) trial.add('at the end', judge(trial.journal));
  const entries = trial?.journal.entries ?? [], cleanupError = left.length ? left.join('\n') : undefined;
  return {
    engine, seed, seconds: Math.round((performance.now() - began) / 100) / 10, broke: broke ?? cleanupError, untested, /** This gbrain has no command for the whole case. */ unsupported,
    wrongs: trial ? wrongs(trial.journal, trial.findings) : [], unreadable: trial?.unreadable ?? [], refusals: refusals(entries), held: trial?.held ?? [], journals: trial ? [trial.journal.path] : [],
    /** What is still there of this run, because it couldn't be cleared away, one by one. */
    left, requests: entries.length, acknowledged: entries.filter(entry => entry.answer === 'ok').length, unanswered: entries.filter(entry => !entry.answer || entry.answer === 'unknown').length,
  };
}
export type Row = Awaited<ReturnType<typeof runOne>>;
