// full-disk: the disk under the brain fills up while an agent saves, edits and deletes; then there is room again. On Postgres that is the
// disk with gbrain's own files, not the server's.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, realpathSync, statfsSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Died } from '../agent.ts';
import { Worker } from '../history.ts';
import { between } from '../text.ts';
import { NotTested, type Trial } from '../trial.ts';

const LIMIT = 2 ** 32, size = (folder: string) => { const disk = statfsSync(folder); return disk.blocks * disk.bsize; };
/** Whether a whole disk is mounted here. On Linux a folder of another disk can be mounted too: the fourth field says which folder it is there. */
function isTop(folder: string): boolean {
  if (process.platform !== 'linux') return statSync(folder).dev !== statSync(dirname(folder)).dev;
  const mounts = readFileSync('/proc/self/mountinfo', 'utf8').split('\n').map(line => line.split(' ')), here = folder.replaceAll(' ', '\\040');
  return mounts.findLast(mount => mount[4] === here)?.[3] === '/';
}
/** It fills the whole disk, so it wants one with nothing else on it. */
export const diskNeeds = (folder?: string): string | undefined => {
  if (!folder) return '--small-disk <folder on a disk of its own, 4 GB at most>';
  if (!existsSync(folder)) return `a --small-disk that exists, not ${folder}`;
  const top = isTop(realpathSync(folder)), empty = readdirSync(folder).every(name => name === 'lost+found');
  if (!top || !empty) return 'a --small-disk that is the top of an empty disk: it will be filled';
  return size(folder) > LIMIT ? 'a --small-disk of 4 GB at most: it will be filled' : undefined;
};
const free = (folder: string) => { const disk = statfsSync(folder); return disk.bavail * disk.bsize; };
/** Returns what gives the room back. The file has no name, so the room comes back too when this tool is killed. */
function fill(folder: string, leave: number): () => void {
  if (size(folder) > LIMIT) throw new Error(`${folder} is no longer on a small disk`);
  const path = join(folder, 'ballast'), file = openSync(path, 'wx'), block = Buffer.alloc(2 ** 20);
  try { unlinkSync(path); for (let left = free(folder) - leave; left > 0;) left -= writeSync(file, block, 0, Math.min(left, block.length)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOSPC') { closeSync(file); throw error; } }   // gbrain took some of it meanwhile
  return () => closeSync(file);
}

/** What an engine says when the disk is in its way. The words change from version to version. Many failures without one of them are told, and don't count: something else can keep an engine from saving too. */
const FULL = /no space left|disk full|disk [^.]*\bis (?:too )?full|disk error|disk [^.]*didn't take|could not extend|storage_error|poisoned/i, ENOUGH = 10;
export const signOf = (said: string): string => said.match(FULL)?.[0] ?? '';

export async function fullDisk(trial: Trial): Promise<void> {
  const { brain, journal, random } = trial, disk = join(brain.home, '..'), worker = new Worker(trial);
  for (let round = 1; round <= 2; round++) {
    const agent = await brain.agent(); worker.forgetVersions(); await worker.steps(agent, 6);
    const leave = between(random, 0, brain.engine === 'pglite' ? 1_500 : 100) * 1024, empty = fill(disk, leave), before = journal.entries.length; let felt = '', failed = 0, stuck = '';
    const unsure = () => journal.entries.slice(before).filter(entry => entry.answer !== 'ok' && entry.answer !== 'unread').length;
    try {
      // Until the disk gets in the way, and a while longer. That takes a few saves: a store has some room of its own.
      for (let i = 0, after = 0; i < 600 && after < 10; i++, after += felt || failed >= ENOUGH ? 1 : 0) {
        try {
          const entry = await worker.step(agent); if (entry?.answer === 'ok') { failed = 0; continue; }
          if (++failed === ENOUGH) stuck = `; ${ENOUGH} consecutive steps without a confirmed change`; if (entry) felt ||= signOf(worker.last);   // no entry: it couldn't even read the page
        } catch (error) { if (!(error instanceof Died)) throw error; felt ||= 'the program is gone'; break; }
      }
    } finally { empty(); }
    trial.said.push(`round ${round}: ${Math.round(leave / 1024)} KB left, ${unsure()} requests without confirmed success, first sign: ${felt || 'none'}${stuck}`);
    await agent.close(); await trial.recover(`round ${round}, when there was room again`, worker);
    if (!felt) throw new NotTested(`the disk never got in the way, by what gbrain said${stuck}`);
  }
}
