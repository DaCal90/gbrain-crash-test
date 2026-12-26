// to-rust: a brain moves to gbrain-next with `gbrain export` and `gbrain-next migrate --from-pglite`, which is stopped with kill -9 on the way
// and run again. The pages and facts that gbrain kept must be there, what was deleted or taken back must not, and the old brain must not notice
// any of it. The facts that the old brain shows before the move must be there after each of the two moves, the ordinary one and the one that was
// stopped, also those nobody was promised; and the two must agree. Takes, grades and dates come along as text of the page; nothing on the other
// side lists them, so they aren't checked there.
import { join } from 'node:path';
import { keepsake, Worker } from '../history.ts';
import type { Brain } from '../gbrain.ts';
import { common, type Pages } from '../judge.ts';
import { RustBrain } from '../rust.ts';
import { cut } from '../text.ts';
import type { Trial } from '../trial.ts';
import { word } from './same.ts';

/** The facts of a brain, page by page. One that is there twice is seen twice. */
async function factsOf(brain: Brain, pages: Pages): Promise<Map<string, string>> {
  const agent = await brain.agent(), all = new Map<string, string>();
  for (const [slug, { place }] of pages) for (const { kind, text } of await brain.read(agent, place)) if (kind === 'fact') {
    let name = `${slug} fact ${word(text)}`; while (all.has(name)) name += ', again'; all.set(name, text);
  }
  await agent.close(); return all;
}
/** Every page of a brain that was moved, with its title, its text, whether an agent gets it, and its facts. */
async function contents(brain: Brain): Promise<Map<string, string>> {
  const pages = await brain.everything(), all = await factsOf(brain, pages);
  for (const [slug, { title, body, hidden }] of pages) { all.set(`${slug} page`, hidden ? 'not for an agent' : 'there'); all.set(`${slug} title`, title ?? ''); all.set(`${slug} text`, body); }
  return all;
}

export async function toRust(trial: Trial): Promise<void> {
  const { brain, given } = trial, worker = new Worker(trial), agent = await brain.agent(), folder = join(brain.home, 'exported');
  await worker.steps(agent, 14); await keepsake(trial, agent); await agent.close();
  await trial.recover('before the move', worker);   // whatever was still open is settled now: what the old brain shows is what has to arrive
  const before = await factsOf(brain, await brain.everything());
  const exported = await brain.run(['export', '--dir', folder]); trial.say('export', exported); if (exported.code !== 0) throw new Error(`export: ${cut(exported.out, -600)}`);
  const target = (name: string) => RustBrain.at(given.next!, join(brain.home, name)), command = ['migrate', '--from-pglite', folder, '--json'];
  const well = async (what: string, name: string) => {
    const rust = target(name), ran = await rust.run(command); trial.say(what, ran); if (ran.code !== 0) throw new Error(`${what}: ${cut(ran.out, -600)}`); return { rust, ms: ran.ms };
  };
  const { rust: calm, ms } = await well('migrate', 'calm'); await trial.look('moved to gbrain-next', { brain: calm }); await trial.search({ brain: calm });
  let half = calm, tries = 0; const after = await trial.stop('migrate', () => command, ms, () => half = target(`half-${++tries}`)), stopped = `after a move stopped at ${after} ms, moved again into`;
  // After a kill the brain has to be opened for writing once. Then gbrain-next moves into the same folder again, or says that it wants an empty one.
  trial.say('init', await half.run(['init'])); const same = await half.run(command), full = same.out.includes('target brain must be empty'); trial.say('migrate again into the same folder', same);
  if (same.code !== 0 && !full) trial.add(`${stopped} the same folder`, [{ check: 'goes on', slug: 'migrate', what: `neither moves nor says that it wants an empty brain: ${cut(same.out, -300)}` }], half);
  const whole = same.code === 0 ? half : (await well('migrate again into a new folder', 'again')).rust, during = `${stopped} ${same.code === 0 ? 'the same folder' : 'a new one'}`;
  await trial.look(during, { brain: whole }); await trial.search({ brain: whole });
  const one = await contents(calm), other = await contents(whole);
  for (const name of new Set([...before.keys(), ...one.keys(), ...other.keys()])) {
    const old = name.includes(' fact ') ? [before.get(name)] : [], all = [...old, one.get(name), other.get(name)]; if (all.every(text => text === all[0])) continue;
    // A long text is shown from where they part.
    const from = Math.max(0, Math.min(...all.map(text => common(all[0] ?? '', text ?? ''))) - 20), says = all.map(text => text === undefined ? 'nothing' : JSON.stringify(cut(text.slice(from), 160))), [first, second] = says.slice(-2);
    trial.findings.push({ check: 'same', slug: name, what: `is ${old.length ? `${says[0]} in the old brain, ` : ''}${first} after the first move and ${second} after the second`, during });
  }
  await trial.look('the old brain, after the move');
}
