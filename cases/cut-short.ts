// cut-short: gbrain is stopped with kill -9 in the middle of reading the person's folder, then run again. The Rust engine has no sync: there
// it is an import, which takes no page away and is over in a tenth of a second.
import { Folder } from '../folder.ts';
import { cut, pick } from '../text.ts';
import { NotTested, type Trial } from '../trial.ts';

export async function cutShort(trial: Trial): Promise<void> {
  const { brain, random } = trial, folder = new Folder(trial), rust = brain.engine === 'rust', least = rust ? 5 : 300;
  for (let i = 0; i < (rust ? 100 : 40); i++) folder.write(`${pick(random, ['travel', 'people', 'projects', 'notes'])}/page-${i}`);
  folder.commit('first'); await folder.connect();
  let usual = rust ? 120 : 1_600, stopped = 0;   // how long a whole sync takes here, and how many were stopped before their end
  for (let round = 1; round <= 4; round++) {
    if (round > 1) {
      for (let i = 0; i < 6; i++) folder.write(random() < 0.5 ? pick(random, [...folder.at.keys()]) : `notes/later-${round}-${i}`);
      if (brain.can.includes('sync')) for (let i = 0; i < 3; i++) folder.remove(pick(random, [...folder.at.keys()]));
      folder.commit(`round ${round}`);
    }
    const after = Math.round(least + random() * usual), more = random() < 0.3 ? ['--full'] : [], ran = await folder.sync(more, { after }); if (ran.killed) stopped++;
    const first = `round ${round}, after a sync ${ran.killed ? `stopped at ${after} ms` : 'that ended before its kill'}`; await trial.look(first);
    let again = await folder.sync(more);
    // On Postgres the dead sync's locks last a minute more. `--break-lock` breaks only one of the two.
    for (let tries = 0; again.code !== 0 && tries < 20; tries++) { await Bun.sleep(5_000); again = await folder.sync(more); }
    const during = `${first} and run again`;
    if (again.code !== 0) { trial.add(during, [{ check: 'goes on', slug: 'sync', what: `no longer ends well: ${cut(again.out, -300)}` }]); return; }
    usual = Math.max(2 * least, again.ms); await trial.look(during);
  }
  if (!stopped) throw new NotTested('every sync ended before the kill');
  trial.said.push(`${stopped} syncs were stopped before their end`);
}
