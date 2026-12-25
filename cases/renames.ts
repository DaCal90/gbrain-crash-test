// renames: the person moves notes around in their Git folder, as people do: a new name, another folder, a name that another page had,
// a whole folder renamed. What was kept beside a note goes with it.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Folder } from '../folder.ts';
import { Worker } from '../history.ts';
import { cut, pick, shuffled } from '../text.ts';
import type { Trial } from '../trial.ts';

const NOTES = ['plans/draft', 'plans/plan', 'plans/budget', 'people/alice-example', 'people/bob-example', 'trips/lake', 'trips/hills', 'notes/one', 'notes/two'];

export async function renames(trial: Trial): Promise<void> {
  const { brain, journal, random } = trial, folder = new Folder(trial);
  // On Postgres gbrain writes nothing of its own beside a folder that it only reads.
  const readsOnly = brain.engine === 'postgres' && brain.kind === 'unmanaged';
  const sync = async (what: string) => {
    await folder.mustSync(random() < 0.4 ? ['--full'] : []);
    await trial.dream(); await trial.look(what);   // the night after: gbrain reads the facts in a changed note then
  };
  for (const title of NOTES) folder.write(title);
  folder.commit('first'); await folder.connect(); await folder.mustSync();
  const agent = await brain.agent(); for (const title of NOTES) for (const kind of ['fact', 'grade', 'date'] as const) await trial.keep(kind, title, agent); await agent.close();
  folder.commit('what gbrain wrote in the notes'); await sync('before anything moves');
  const two = () => shuffled(random, [...folder.at.keys()]) as [string, string], one = () => pick(random, [...folder.at.keys()]);
  /** Each does one thing in the folder. False when it couldn't be done here. */
  const steps: Record<string, () => boolean | void | Promise<boolean | void>> = {
    'a new name': () => { const title = one(); folder.move(title, `${folder.at.get(title)}-final`); folder.commit('renamed'); },
    'another folder': () => { const title = one(); folder.move(title, `archive/${folder.at.get(title)!.replaceAll('/', '-')}`); folder.commit('moved'); },
    'the name of a note deleted in the same commit': () => {
      const [gone, title] = two(); folder.move(title, folder.remove(gone)); folder.commit('one note takes the place of another');
    },
    'the name of a note deleted before': async () => {
      const [gone, title] = two(), place = folder.remove(gone); folder.commit('deleted'); await sync('a note was deleted');
      folder.move(title, place); folder.commit('its name is used again');
    },
    'the name of a note deleted with gbrain delete': async () => {
      const [gone, title] = two(), { reply } = await journal.ask({ op: 'delete', slug: gone, rev: null }, () => brain.discard(folder.at.get(gone)!));
      if (!reply.ok) { if (readsOnly) return false; throw new Error(`gbrain delete: ${cut(reply.text, -400)}`); }
      const place = folder.deleted(gone); await trial.look('a page was deleted with gbrain delete');
      folder.commit('deleted in gbrain'); folder.move(title, place); folder.commit('its name is used again'); return true;
    },
    'the name of a page an agent made': async () => {
      const made = 'plans/made-by-an-agent', title = one(), agent = await brain.agent(), saved = await new Worker(trial).save(agent, made); await agent.close();
      if (saved.answer !== 'ok') { if (readsOnly) return false; throw new Error(`the agent couldn't save: ${saved.said}`); }
      folder.at.set(made, made); folder.move(title, folder.remove(made)); folder.commit('a note takes the place of a page'); return true;
    },
    'a whole folder renamed': () => {
      const from = folder.at.get(one())!.split('/')[0]!, to = `${from}-2026`; if (existsSync(join(folder.path, to))) return false;
      folder.git('mv', from, to); folder.commit('folder renamed'); journal.did(`the folder ${from} becomes ${to}`, null, '');
      for (const [title, place] of folder.at) if (place.startsWith(`${from}/`)) folder.at.set(title, to + place.slice(from.length));
      return true;
    },
  };
  for (const what of shuffled(random, Object.keys(steps))) if (await steps[what]!() === false) trial.said.push(`not done: ${what}`); else await sync(what);
}
