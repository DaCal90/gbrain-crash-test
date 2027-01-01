// there-and-back: a brain goes over to gbrain's Rust engine with `gbrain engine move`, is worked in there, comes back with `gbrain engine back`, and is worked in again. What was
// acknowledged on either side has to be there on the way and at the end: also after the next save of a page, which writes again what the way back left beside it.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { checked, has, rows, TEXT, type Gbrain, type Ran } from '../gbrain.ts';
import { keepsake, NAMES, Worker } from '../history.ts';
import { Moved } from '../moved.ts';
import { cut, line } from '../text.ts';
import { NotSupported, type Trial } from '../trial.ts';
import { below } from './rewrite.ts';

/** A page that is edited on both engines, with facts, dates and a tag beside it. */
const PAGE = 'people/dana-example';
/** Names with an accent, one saved before the move and one first saved on the Rust engine. The engines treat them differently, so they are always the same two, whatever the seed. */
const BEFORE = 'people/jos\u00e9-example', THERE = 'people/ren\u00e9e-example', PLAIN = NAMES.filter(name => /^[\x20-\x7e]+$/.test(name));

export async function thereAndBack(trial: Trial): Promise<void> {
  const { given, seed } = trial, old = trial.brain as Gbrain, worker = new Worker(trial, PLAIN); if (given.engine) old.env.GBRAIN_RUST_NEXT_BIN = given.engine; old.labels = true; let text = '';
  const help = await old.run(['engine', 'back', '--help']); if (help.code !== 0 || !help.out.includes('gbrain engine back')) throw new NotSupported(`this gbrain has no way back: ${cut(help.out, 200)}`);
  /** Pages at random, and one that is changed as an agent does it: the whole of it is read and sent back. Then a fact is taken back, one is put right, and one is kept and taken back at once. */
  const work = async (when: string, steps: number, name?: string, edit?: string) => {
    const { brain } = trial, agent = await brain.agent(); worker.forgetVersions(); if (name) await new Worker(trial).save(agent, name); if (edit) await new Worker(trial, [edit]).step(agent); await worker.steps(agent, steps);
    if (!text) {
      text = `Dana keeps the boats. ${line(seed, PAGE, 0)}`; await trial.write(agent, 'save', PAGE, text, () => brain.save(agent, PAGE, text)); for (let i = 0; i < 4; i++) await trial.keep('fact', PAGE, agent); await trial.label(agent, PAGE);
    } else { const added = line(seed, PAGE, trial.journal.entries.length); text = `${text}\n\n${added}`; await trial.write(agent, 'edit', PAGE, text, state => brain.edit(agent, PAGE, state, whole => below(whole, added))); }
    await trial.keep('date', PAGE, agent); await trial.forget(agent, PAGE); await trial.correct(agent, PAGE); await trial.keep('fact', PAGE, agent); await trial.forget(agent, PAGE);
    await agent.close(); return when;
  };
  const engine = async (what: string, ...args: string[]): Promise<Ran> => {
    const ran = await old.run(['engine', ...args, '--json']); trial.say(what, ran); if (ran.code !== 0) throw new Error(`${what} (${ran.code}): ${cut(ran.out, 600)}`); return ran;
  };

  /** For parity_check.py: every row of the brain that is in use, at four moments. */
  const snap = (state: string) => { const with_ = process.env.PARITY_SNAP; if (!with_) return; const ran = spawnSync('bash', [with_, state, old.home], { stdio: ['ignore', 2, 2] }); if (ran.status !== 0) throw new Error(`the snapshot ${state} failed (${ran.status})`); };

  const agent = await old.agent(); await keepsake(trial, agent); await agent.close();
  await trial.settled(await work('right before the move', 12, BEFORE));
  snap('before'); await engine('gbrain engine move', 'move', '--to', join(old.home, 'r')); snap('moved');
  const moved = trial.brain = new Moved(old), over = 'on the Rust engine, right after the move'; await trial.settled(over);
  for (const [name, why] of moved.unreadable) trial.unreadable.push({ name, why: cut(why.match(/"message": ?"((?:[^"\\]|\\.)*)/)?.[1] ?? why, 240), during: over });
  if (!process.env.PARITY_STILL) await trial.settled(await work('on the Rust engine, after some work', 12, THERE, BEFORE));   // PARITY_STILL: nobody saves there, so the old brain has to come back as it was
  snap('before_return'); const back = await engine('gbrain engine back', 'back'); snap('returned'); trial.brain = old;
  const { brought_back } = checked<{ brought_back: { held?: { name: string; how: string }[] } }>(JSON.parse(back.out.split('\n').find(line => line.startsWith('{')) ?? 'null'), has({ brought_back: has({}) }), 'gbrain engine back');
  if (brought_back.held) trial.held.push(...checked<{ name: string; how: string }[]>(brought_back.held, rows({ name: TEXT, how: TEXT }), 'what gbrain engine back held'));
  await trial.settled('after the way back'); await trial.settled(await work('after the way back and some work', 8));
}
