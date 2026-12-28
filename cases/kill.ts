// kill: the program gets a kill -9 while it saves, edits and deletes; then the person opens it again and goes on working.
import { Died } from '../agent.ts';
import { Worker } from '../history.ts';
import { between } from '../text.ts';
import { NotTested, type Trial } from '../trial.ts';

export async function kill(trial: Trial): Promise<void> {
  const { brain, journal, random } = trial, worker = new Worker(trial); let cut = 0;   // kills that fell on a request, not between two
  for (let round = 1; round <= 8 && cut < 3; round++) {
    const agent = await brain.agent(); worker.forgetVersions(); await worker.steps(agent, between(random, 3, 12));
    const open = () => { const last = journal.entries.at(-1); return last?.answer || last?.said ? undefined : last; };   // none, when no page could be read so far
    const killed = Bun.sleep(random() * 250).then(async () => { const last = open(); return await agent.kill() ? last : undefined; });
    try { for (;;) await worker.step(agent, true); } catch (error) { if (!(error instanceof Died)) throw error; }   // in haste: more kills fall on a save
    const last = await killed; if (last && last === open()) cut++;   // it was waiting when the kill came, and never got an answer
    await trial.recover(`after kill ${round}`, worker);
  }
  if (!cut) throw new NotTested('no kill fell on a request');
  trial.said.push(`${cut} kills fell on a request`);
}
