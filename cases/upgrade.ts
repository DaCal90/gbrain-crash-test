// upgrade: a brain made and used with an older gbrain (--from) is opened by the one under test. The person goes on for two nights.
// Nothing they told the older one may go.
import { Folder } from '../folder.ts';
import { cut, pick } from '../text.ts';
import { NotTested, type Trial } from '../trial.ts';

const NOTES = ['people/alice-example', 'people/bob-example', 'companies/acme-example', 'plans/draft', 'notes/one', 'notes/caf\u00e9'];

export async function upgrade(trial: Trial): Promise<void> {
  const { random, given } = trial, folder = new Folder(trial);
  for (const title of NOTES) folder.write(title);
  folder.commit('first'); await folder.connect(); await folder.mustSync();
  for (const title of NOTES.slice(0, 3)) for (const kind of ['fact', 'fact', 'date'] as const) await trial.keep(kind, title);
  folder.commit('what gbrain wrote in the notes'); await folder.mustSync(); await trial.look('before the upgrade');
  const kept = new Set(trial.journal.entries.filter(entry => entry.answer === 'ok').map(entry => entry.record));
  if (!kept.has('fact') || !kept.has('date')) throw new NotTested('the older gbrain acknowledged no facts, or no dates');
  await trial.brain.everything(trial.door('right before the upgrade'));   // an older `serve` can leave its lock behind, and the next command clears it

  trial.brain = trial.brain.with({ checkout: given.checkout });
  const upgraded = await trial.brain.run(['post-upgrade']); trial.say('post-upgrade', upgraded);
  if (upgraded.code !== 0) {   // its answer names the command that finishes the work
    const finished = await trial.brain.run(['apply-migrations']); trial.say('apply-migrations', finished);
    const why = `fails, and so does apply-migrations: ${cut(finished.out, -300)}`;
    if (finished.code !== 0) trial.add('after the upgrade', [{ check: 'goes on', slug: 'post-upgrade', what: why }]);
  }
  await trial.look('after the upgrade');
  for (const night of ['first', 'second']) {
    for (const kind of ['fact', 'date'] as const) await trial.keep(kind, pick(random, NOTES.slice(0, 3)));
    folder.write(pick(random, NOTES.slice(3))); folder.commit(`day before the ${night} night`); await folder.mustSync();
    await trial.dream(); await trial.look(`after the ${night} night`);
  }
}
