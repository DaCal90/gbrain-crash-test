// unreadable: the person's folder can't be read for a while: a closed folder, a closed file, a disk that isn't mounted. gbrain syncs
// in the meantime. Nothing may be deleted, because nobody deleted anything; one page the person really deletes must go.
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { Folder } from '../folder.ts';
import { between, pick, shuffled } from '../text.ts';
import { NotTested, type Trial } from '../trial.ts';

const FOLDERS = ['travel', 'people', 'projects/boats', 'caf\u00e9', '\u4f1a\u8b70'];
/** What goes wrong with the folder, and how it is put right. */
const TROUBLES: Record<string, (notes: string, file: string) => () => void> = {
  'a folder without permission': (_, file) => { chmodSync(dirname(file), 0o000); return () => chmodSync(dirname(file), 0o755); },
  'a file without permission': (_, file) => { chmodSync(file, 0o000); return () => chmodSync(file, 0o644); },
  'the whole folder is not there': notes => { renameSync(notes, `${notes}.away`); return () => renameSync(`${notes}.away`, notes); },
  'the whole folder is empty, as when a disk is not mounted': notes => {
    renameSync(notes, `${notes}.away`); mkdirSync(notes);
    return () => { rmSync(notes, { recursive: true }); renameSync(`${notes}.away`, notes); };
  },
};

const readable = (file: string) => { try { readFileSync(file); return true; } catch { return false; } };
/** For root a folder without permission stops nothing. */
export const userNeeds = (): string | undefined => process.getuid?.() === 0 ? 'an ordinary user, not root' : undefined;

export async function unreadable(trial: Trial): Promise<void> {
  const { random } = trial, folder = new Folder(trial);
  for (const place of FOLDERS) for (let i = between(random, 2, 4); i > 0; i--) folder.write(`${place}/page-${i}`);
  folder.commit('notes'); await folder.connect(); await folder.mustSync(); await trial.look('after the first sync');
  for (const [trouble, begin] of Object.entries(TROUBLES)) {
    const file = folder.file(pick(random, [...folder.at.keys()])), end = begin(folder.path, file);
    try {
      if (readable(file)) throw new NotTested(`${trouble}: it can still be read`);
      for (const how of shuffled(random, [[], ['--full']])) { await folder.sync(how); await trial.look(`${trouble}, sync ${how.join('')}`.trimEnd()); }
    } finally { end(); }
    await folder.mustSync(); await trial.look(`${trouble}, and after it is readable again`);
  }
  if (!trial.brain.can.includes('sync')) { trial.said.push('not done: a real deletion, which an import passes over'); return; }
  folder.remove(pick(random, [...folder.at.keys()])); folder.commit('one page deleted'); await folder.mustSync(); await trial.look('after a real deletion');
}
