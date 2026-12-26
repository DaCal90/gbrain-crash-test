// three-writers: three agents save, edit and delete at the same time, each on three pages of its own and three that they share.
import type { Agent } from '../agent.ts';
import { NAMES, Worker } from '../history.ts';
import { rng } from '../text.ts';
import { NotTested, type Trial } from '../trial.ts';

export async function threeWriters(trial: Trial): Promise<void> {
  const { brain, journal, seed } = trial, shared = NAMES.slice(0, 3);
  const workers = [0, 1, 2].map(client => new Worker(trial, [...shared, ...NAMES.slice(3 + client * 3, 6 + client * 3)], client, rng(`three-writers/${seed}/${client}`)));
  for (const half of ['first', 'second']) {
    // A PGLite brain belongs to one program at a time, so there the three share one; on Postgres each has its own. On gbrain-next too: the
    // first has the store, and the others go through it.
    const programs: Agent[] = []; for (const _ of ['postgres', 'rust'].includes(brain.engine) ? workers : [1]) programs.push(await brain.agent());
    await Promise.all(workers.map((worker, client) => worker.steps(programs[client % programs.length]!, 13)));
    for (const agent of programs.toReversed()) await agent.close(); await trial.recover(`after the ${half} half`, workers[0]!);
  }
  const met = journal.entries.flatMap(a => journal.entries.filter(b => a.n < b.n && a.slug === b.slug && a.client !== b.client && b.sent < (a.answered ?? Infinity)));
  if (!met.length) throw new NotTested('no two requests were ever at the same page at the same moment');
  trial.said.push(`${met.length} pairs of requests at the same page at the same moment`);
}
