// backup: `gbrain backup create` is stopped with kill -9 and run again, then so is `gbrain backup restore` into another folder. The
// restored brain must be the one of the moment the backup was made, and the old brain must not notice any of it.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Ran } from '../gbrain.ts';
import { keepsake, Worker } from '../history.ts';
import type { Trial } from '../trial.ts';
import { cut } from '../text.ts';

export async function backup(trial: Trial): Promise<void> {
  const { brain, journal } = trial, worker = new Worker(trial), folder = join(brain.home, 'backups'); mkdirSync(folder);
  const work = async (steps: number) => { const agent = await brain.agent(); worker.forgetVersions(); await worker.steps(agent, steps); await agent.close(); };
  const create = (file: string) => ['backup', 'create', '--output', file], restore = (file: string, into: string) => ['backup', 'restore', file, '--into', into];
  const well = async (what: string, command: readonly string[]): Promise<Ran> => {
    const ran = await brain.run(command); trial.say(what, ran); if (ran.code !== 0) throw new Error(`${what}: ${cut(ran.out, -600)}`); return ran;
  };

  const agent = await brain.agent(); await worker.steps(agent, 14); await keepsake(trial, agent); await agent.close();
  const first = join(folder, 'first'), { ms: usual } = await well('backup', create(first)), then = journal.copy();
  await work(8);

  let second = ''; const after = await trial.stop('backup', time => create(second = join(folder, `second-${time}`)), usual);
  // The dead backup's lock lasts two minutes; the answer says that whoever knows it is dead may remove it.
  rmSync(join(brain.home, '.gbrain-bootstrap.lock'), { recursive: true, force: true });
  const again = join(folder, 'second-again'); await well('backup again', create(again)); const later = journal.copy(); await work(8); await trial.look('after the backups');

  const calm = join(brain.home, 'restored-first'), { ms: took } = await well('restore', restore(first, calm));
  await trial.look('restored from the first backup', { brain: brain.with({ home: calm }), journal: then });
  // A backup that has its name already must be whole. When the kill came before that, the one made after it is restored.
  if (!existsSync(second)) second = again;
  let half = ''; const stopped = await trial.stop('restore', time => restore(second, half = join(brain.home, `half-${time}`)), took);
  // Into the same folder when gbrain accepts that, else into a new one.
  const same = await brain.run(restore(second, half)); trial.say('restore again into the same folder', same);
  const whole = same.code === 0 ? half : join(brain.home, 'restored-second'); if (same.code !== 0) await well('restore again into a new folder', restore(second, whole));
  const restored = { brain: brain.with({ home: whole }), journal: later };
  await trial.look(`restored after a backup stopped at ${after} ms and a restore stopped at ${stopped} ms`, restored); await trial.search(restored);
  await trial.look('the old brain, after the restores');
}
