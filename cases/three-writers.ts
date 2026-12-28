// three-writers: three agents save, edit and delete at the same time, each on three pages of its own and three that they share. Then they all
// keep facts and dates beside one page at the same moment.
import type { Agent } from '../agent.ts';
import { NAMES, quietPage, Worker } from '../history.ts';
import { rng } from '../text.ts';
import { allOf, NotTested, type Trial } from '../trial.ts';

export async function threeWriters(trial: Trial): Promise<void> {
  const { brain, journal, seed } = trial, shared = NAMES.slice(0, 3), kinds = (['fact', 'date'] as const).filter(kind => brain.can.includes(kind));
  const workers = [0, 1, 2].map(client => new Worker(trial, [...shared, ...NAMES.slice(3 + client * 3, 6 + client * 3)], client, rng(`three-writers/${seed}/${client}`)));
  let board: string | undefined; for (const half of ['first', 'second']) {
    // A PGLite brain belongs to one program at a time, so there the three share one; on Postgres each has its own. On gbrain-next too: the
    // first has the store, and the others go through it.
    const programs: Agent[] = []; for (const _ of ['postgres', 'rust'].includes(brain.engine) ? workers : [1]) programs.push(await brain.agent());
    await allOf(workers.map((worker, client) => worker.steps(programs[client % programs.length]!, 13)));
    if (kinds.length) board ??= await quietPage(trial, programs[0]!);
    if (board) for (let i = 0; i < 2; i++) await allOf(workers.flatMap((_, client) => kinds.map(kind => trial.keep(kind, board!, programs[client % programs.length]!))));
    for (const agent of programs.toReversed()) await agent.close(); await trial.recover(`after the ${half} half`, workers[0]!);
  }
  const met = journal.entries.flatMap(a => journal.entries.filter(b => a.n < b.n && a.slug === b.slug && a.client !== b.client && b.sent < (a.answered ?? Infinity)));
  if (!met.length) throw new NotTested('no two requests were ever at the same page at the same moment');
  trial.said.push(`${met.length} pairs of requests at the same page at the same moment`);
}
