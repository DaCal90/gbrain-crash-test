// clock: the clock jumps while an agent works: three days ahead, an hour back, another time zone. After each jump the nightly cleanup runs.
// What was deleted stays away and what wasn't stays. Only gbrain's own programs see the jump: a Postgres server keeps its clock.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../gbrain.ts';
import { keepsake, Worker } from '../history.ts';
import { shuffled } from '../text.ts';
import type { Trial } from '../trial.ts';

const HOUR = 3_600;
/** What a jump does to the seconds the clock is off and to the time zone. */
const JUMPS: Record<string, (now: { off: number; zone: string }) => void> = {
  'three days ahead': now => { now.off += 73 * HOUR; },   // a deleted page can be brought back for 72 hours
  'an hour back': now => { now.off -= HOUR; },
  'another time zone': now => { now.zone = 'UTC-14'; },   // for the programs started from then on
};
export const clockNeeds = (): string | undefined => process.platform === 'linux' && Bun.which('gcc') ? undefined : 'gcc on Linux';

export async function clock(trial: Trial): Promise<void> {
  const { brain, random } = trial, file = join(brain.home, 'clock'), library = join(brain.home, 'clock.so'), now = { off: 0, zone: 'UTC' };
  const set = () => { writeFileSync(file, new BigInt64Array([BigInt(now.off)]), { flag: 'r+' }); brain.env.TZ = now.zone; };
  writeFileSync(file, new Uint8Array(8));
  const built = spawnSync('gcc', ['-shared', '-fPIC', '-O2', '-Wall', '-o', library, join(import.meta.dir, 'clock.c'), '-ldl'], { encoding: 'utf8' });
  if (built.status !== 0) throw new Error(`gcc: ${built.stderr}`);
  Object.assign(brain.env, { LD_PRELOAD: library, CRASHTEST_CLOCK: file });

  const worker = new Worker(trial); let agent = await brain.agent(); await worker.steps(agent, 10); await keepsake(trial, agent);
  for (const what of shuffled(random, [...Object.keys(JUMPS), 'three days ahead'])) {
    JUMPS[what]!(now); set();
    const shown = Number((await run([process.execPath, '-e', 'console.log(Date.now())'], brain.env, brain.home)).out);
    if (!(Math.abs(shown - Date.now() - now.off * 1_000) < 60_000)) throw new Error(`the clock didn't move: ${shown}`);
    await worker.steps(agent, 6); await agent.close();   // this agent was already running when the clock jumped
    await trial.dream(); await trial.look(what);
    agent = await brain.agent(); await worker.steps(agent, 4);
  }
  await agent.close(); await trial.look('at the end');
}
