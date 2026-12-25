// move: a PGLite brain moves to Postgres with `gbrain migrate`, is stopped with kill -9 on the way and goes on with `--resume`.
import { Database } from '../gbrain.ts';
import { keepsake, Worker } from '../history.ts';
import { judgePages } from '../judge.ts';
import { cut, errorLine, pick } from '../text.ts';
import type { Trial } from '../trial.ts';

const PHASES = ['quiesce', 'drain', 'schema', 'copy', 'indexes', 'verify', 'doctor', 'cutover', 'flip'];

export async function move(trial: Trial): Promise<void> {
  const { brain, random, given } = trial, worker = new Worker(trial), agent = await brain.agent();
  await worker.steps(agent, 14); await keepsake(trial, agent); await agent.close();

  const target = new Database(given.postgres!); trial.leftovers.push(() => target.drop()); await target.create();
  brain.env.CRASHTEST_TARGET = target.url;
  const to = ['migrate', '--to', 'postgres', '--url-env', 'CRASHTEST_TARGET'];
  /** gbrain shows its plan first and wants the plan's hash back. */
  const agreed = async () => {
    const plan = await brain.run([...to, '--json']), hash = plan.out.match(/"plan_hash": ?"([^"]+)"/)?.[1];
    if (!hash) throw new Error(`no plan: ${cut(plan.out, -600)}`); return [...to, '--yes', '--expect', hash];
  };
  const phase = pick(random, PHASES), after = Math.round(random() * 400), during = `a move stopped ${after} ms after "${phase}" began`;
  const first = await brain.run(await agreed(), { after, once: `migrate.graduation.${phase}] start` });
  trial.say(first.killed ? during : 'a move that ended before its kill', first);
  if (!first.killed) await trial.giveUp(`the move ended before the kill, with ${first.code}`);
  const resumed = await brain.run(['migrate', '--resume']); trial.say('resume', resumed);
  if (resumed.code !== 0) {
    trial.add(during, [{ check: 'goes on', slug: 'migrate --resume', what: `refuses: ${errorLine(resumed.out)}` }]);
    const back = await brain.run(['migrate', '--rollback-to-source']); trial.say('rollback', back);
    if (back.code !== 0) throw new Error(`${during}: neither --resume nor --rollback-to-source: ${cut(back.out, -600)}`);
    await trial.look(`${during} and rolled back`);
    const again = await brain.run(await agreed()); trial.say('move again', again); if (again.code !== 0) throw new Error(`the move no longer ends well: ${cut(again.out, -600)}`);
  }
  await trial.look(`${during} and finished`);
  // gbrain could still be reading the old brain, so the database is asked too, without gbrain.
  const there = async (when: string) => {
    const wrong = judgePages(trial.seed, trial.journal.entries, await target.pages(), trial.where);
    trial.add(when, wrong.map(one => ({ ...one, slug: `${one.slug} (in the database itself)` })));
  };
  await there(`${during} and finished`);
  const later = await brain.agent(); worker.forgetVersions(); await worker.steps(later, 6); await later.close();
  await trial.look('some work later'); await there('some work later');
}
