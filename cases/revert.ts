// revert: edits are undone with `gbrain revert`. What was kept beside the page after them isn't part of them: it must still be there.
import { line, pick, shuffled } from '../text.ts';
import type { Trial } from '../trial.ts';
import { below } from './rewrite.ts';

const PAGE = 'people/alice-example';

export async function revert(trial: Trial): Promise<void> {
  const { brain, random, seed } = trial, agent = await brain.agent(), texts = [`Alice runs the harbor. ${line(seed, PAGE, 0)}`];
  await trial.write(agent, 'save', PAGE, texts[0]!, () => brain.save(agent, PAGE, texts[0]!));
  for (const [day, kind] of shuffled(random, ['fact', 'take', 'grade', 'date'] as const).entries()) {
    const added = line(seed, PAGE, day + 1); texts.push(`${texts[day]}\n\n${added}`);
    await trial.write(agent, 'edit', PAGE, texts[day + 1]!, state => brain.edit(agent, PAGE, state, whole => below(whole, added))); await trial.keep(kind, PAGE, agent);
  }
  await trial.lookWith(agent, 'before the edits are undone');
  // The history is gbrain's own; every text in it has to be one that was written.
  const versions = await brain.versions(PAGE), strange = versions.filter(({ text }) => !texts.includes(text));
  trial.add('in the history of the page', strange.map(({ id }) => ({ check: 'whole', slug: PAGE, what: `version ${id} is a text nobody wrote` })));
  const earlier = versions.filter(({ text }) => texts.indexOf(text) >= 0 && texts.indexOf(text) < 4);
  if (!earlier.length) { await agent.close(); await trial.giveUp('the history has no earlier version'); }
  const { id, text } = pick(random, earlier); await trial.write(agent, 'revert', PAGE, text, state => brain.revert(agent, PAGE, String(id), state));
  await trial.lookWith(agent, `${4 - texts.indexOf(text)} edits were undone`);
  await agent.close(); await trial.look('after the agent was closed');
}
