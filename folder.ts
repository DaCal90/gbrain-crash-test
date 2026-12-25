// The person's own notes: a Git folder that gbrain reads with `sync`. Every change is a commit. What the person wrote counts as told to
// gbrain once a sync has ended well.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PATIENCE } from './agent.ts';
import type { Kill, Ran } from './gbrain.ts';
import type { Entry } from './journal.ts';
import { between, body, cut, note } from './text.ts';
import type { Trial } from './trial.ts';

const SYNC = ['sync', '--source', 'notes', '--no-embed', '--no-pull'];

export class Folder {
  /** Where each note is now. A note keeps its title wherever it goes, so the judge knows it under any name. */
  readonly at = new Map<string, string>();
  readonly path: string;
  private untold: Entry[] = [];
  constructor(private readonly trial: Trial) {
    this.path = join(trial.brain.home, 'notes'); mkdirSync(this.path, { recursive: true });
    this.git('init', '-q', '-b', 'main'); trial.where = title => this.at.get(title);
  }
  git(...args: string[]): void {
    // Without the settings and hooks of whoever runs this.
    const env = { PATH: process.env.PATH!, HOME: this.trial.brain.home, GIT_CONFIG_NOSYSTEM: '1' };
    const ran = spawnSync('git', ['-C', this.path, '-c', 'user.name=Example', '-c', 'user.email=person@example.invalid', ...args], { encoding: 'utf8', env, timeout: PATIENCE });
    if (ran.status !== 0) throw new Error(`git ${args[0]}: ${ran.stderr || ran.stdout}`);
  }
  file(title: string): string { return join(this.path, `${this.at.get(title)}.md`); }

  write(title: string, size = between(this.trial.random, 80, 1_500)): void {
    const { journal, seed } = this.trial, entry = journal.sent({ op: this.at.has(title) ? 'edit' : 'save', slug: title, rev: journal.entries.length + 1, size });
    if (!this.at.has(title)) this.at.set(title, title);
    mkdirSync(dirname(this.file(title)), { recursive: true }); writeFileSync(this.file(title), note(title, body(seed, title, entry.rev!, size))); this.untold.push(entry);
  }
  /** The person deletes a note. Returns the name that is free now. */
  remove(title: string): string { this.untold.push(this.trial.journal.sent({ op: 'delete', slug: title, rev: null })); return this.deleted(title); }
  /** gbrain has deleted the page. Its file goes too, if gbrain left it. */
  deleted(title: string): string { const place = this.at.get(title)!; rmSync(this.file(title), { force: true }); this.at.delete(title); return place; }
  move(title: string, place: string): void {
    mkdirSync(dirname(join(this.path, place)), { recursive: true }); this.git('mv', '-f', `${this.at.get(title)}.md`, `${place}.md`);
    this.at.set(title, place); this.trial.journal.did(`the note ${title} moves to ${place}`, null, '');
  }
  commit(message: string): void { this.git('add', '-A'); this.git('commit', '-qm', message, '--allow-empty'); }

  /** Tell gbrain about the folder. */
  async connect(): Promise<void> {
    const ran = await this.trial.brain.run(['sources', 'add', 'notes', '--path', this.path]); if (ran.code !== 0) throw new Error(`sources add: ${cut(ran.out, -400)}`);
  }
  async sync(more: readonly string[] = [], kill?: Kill): Promise<Ran> {
    // gbrain can only read each file as it is now, and not what stood there in between.
    const last = new Map(this.untold.map(entry => [entry.slug, entry]));
    for (const entry of this.untold) if (last.get(entry.slug) !== entry) this.trial.journal.answered(entry, 'unread'); this.untold = [...last.values()];
    const ran = await this.trial.brain.run([...SYNC, ...more], kill); this.trial.say(['sync', ...more, ...(kill ? [`kill after ${kill.after} ms`] : [])].join(' '), ran);
    if (ran.code === 0) { for (const entry of this.untold) this.trial.journal.answered(entry, 'ok'); this.untold = []; }
    return ran;
  }
  /** The same where nothing is in the way: a sync that fails here would leave the judge with nothing to hold gbrain to. */
  async mustSync(more: readonly string[] = []): Promise<Ran> {
    const ran = await this.sync(more); if (ran.code !== 0) throw new Error(`sync ${more.join(' ')} failed (${ran.code}): ${cut(ran.out, -600)}`); return ran;
  }
}
