// twice: the same documents are imported again after things were added beside them. Nothing changed in the documents, so nothing may go;
// then one document changes, and only its own text may change.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { between, body, cut, note, pick } from '../text.ts';
import type { Trial } from '../trial.ts';

const NAMES = ['people/alice-example', 'people/bob-example', 'companies/acme-example', 'plans/budget'];

export async function twice(trial: Trial): Promise<void> {
  const { brain, journal, random, seed } = trial, docs = join(brain.home, 'docs');
  for (const folder of ['people', 'companies', 'plans']) mkdirSync(join(docs, folder), { recursive: true });
  const bring = async (...changed: string[]) => {
    const entries = changed.map(name => {
      const entry = journal.sent({ op: 'save', slug: name, rev: journal.entries.length + 1, size: between(random, 100, 900) });
      writeFileSync(join(docs, `${name}.md`), note(name, body(seed, name, entry.rev!, entry.size))); return entry;
    });
    const ran = await brain.bring(docs); trial.say('import', { code: null, out: ran.text });
    if (!ran.ok) throw new Error(`import: ${cut(ran.text, -400)}`);
    for (const entry of entries) journal.answered(entry, 'ok');
  };
  await bring(...NAMES);
  for (let round = 1; round <= 2; round++) {
    const agent = await brain.agent(); for (const kind of (['date', 'fact', 'take', 'grade'] as const).filter(kind => brain.can.includes(kind))) await trial.keep(kind, pick(random, NAMES), agent); await agent.close();
    await trial.look(`round ${round}, before the import`);
    await bring(); await trial.look('the same documents were imported again');
    await bring(pick(random, NAMES)); await trial.look('one document changed and all were imported again');
  }
}
