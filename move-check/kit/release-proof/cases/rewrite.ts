// rewrite: an agent reads a page, adds something and writes it back. The facts, takes and dates beside the page, which nobody named,
// must still be there.
import { line, pick, shuffled } from '../text.ts';
import type { Trial } from '../trial.ts';

const PAGE = 'people/alice-example', FENCE = '```';
const ADDED: Record<string, (words: string) => string> = {
  'a sentence': words => words,
  'a code block': words => `${FENCE}\n${words}\n${FENCE}`,
  'a code block with a language': words => `${FENCE}sh\n# ${words}\n${FENCE}`,
  'a table': words => `| day | what |\n|---|---|\n| Monday | ${words} |`,
  'a quote': words => `> ${words}`,
  'a heading': words => `### Gate\n\n${words}`,
};
/** Below the text and above the tables that gbrain keeps in the page. */
export function below(whole: string, added: string): string {
  const at = whole.search(/\n+(?:## (?:Links|Facts|Takes|Timeline)|<!--)/), end = at < 0 ? whole.length : at;
  return `${whole.slice(0, end).trimEnd()}\n\n${added}${whole.slice(end) || '\n'}`;
}

export async function rewrite(trial: Trial): Promise<void> {
  const { brain, random, seed } = trial, agent = await brain.agent(), kinds = (['fact', 'take', 'grade', 'date'] as const).filter(kind => brain.can.includes(kind)); let text = `Alice runs the harbor. ${line(seed, PAGE, 0)}`;
  await trial.write(agent, 'save', PAGE, text, () => brain.save(agent, PAGE, text));
  for (const kind of kinds) await trial.keep(kind, PAGE, agent);
  await trial.lookWith(agent, 'before anything changes');
  for (const [i, what] of shuffled(random, Object.keys(ADDED)).entries()) {
    const added = ADDED[what]!(line(seed, PAGE, i + 1)), quoted = random() < 0.5 && brain.can.includes('quotes'); text = `${text}\n\n${added}`;
    await trial.write(agent, `add ${what}`, PAGE, text, state => brain.edit(agent, PAGE, state, whole => below(whole, added), quoted));
    await trial.lookWith(agent, `an agent read the page, added ${what} and wrote it back${quoted ? ', quotation lines and all' : ''}`);
    await trial.keep(pick(random, kinds), PAGE, agent);
  }
  await agent.close(); await trial.look('after the agent was closed');
}
