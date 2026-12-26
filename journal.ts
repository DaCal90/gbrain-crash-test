// What the program was asked and what it said, written down outside the brain. One line when a request leaves, one when its answer
// arrives, each on disk before the next step: a kill -9 of the program, or of this tool, can't change what was promised.
import { closeSync, fsyncSync, openSync, readFileSync, writeSync } from 'node:fs';
import { NeverSent, type Reply } from './agent.ts';
import { cut } from './text.ts';

/** A line kept beside a page. A grade says how a take turned out. */
export type Kept = 'fact' | 'take' | 'grade' | 'date';
/** Everything that can be added to a page without writing its text. */
export type Beside = Kept | 'link' | 'tag';
/** The day of every date, and the verdict of every grade. */
export const DAY = '2026-11-30', VERDICT = 'correct';
/**
 * `rev` null means it is to be gone afterwards. The text of a page follows from its name, `rev` and `size`, unless `text` gives it.
 * For a `record`, `slug` is a name of ours, `page` says where it belongs, and `as` is the part that isn't words: a day, or a verdict and its take.
 * `base` is the version of the page that the request was made on top of, `made` the version it became. `seen`: when a look last found it.
 */
export interface Request { op: string; slug: string; rev: number | null; size?: number; text?: string; record?: Beside; page?: string; as?: string; base?: string; client?: number }
/** ok: done. refused: nothing was done. unread: it never reached gbrain. unknown: gbrain never said. */
export type Answer = 'ok' | 'refused' | 'unread' | 'unknown';
export interface Entry extends Request { n: number; sent: number; answered?: number; answer?: Answer; said?: string; made?: string; seen?: number }

export class Journal {
  readonly entries: Entry[] = [];
  private clock = 0;
  private constructor(private readonly fd: number) {}
  static create(path: string): Journal { return new Journal(openSync(path, 'ax')); }
  /** The requests of a journal on disk. Its last line may be cut short, if this tool was killed too. */
  static read(path: string): Entry[] {
    const all: Entry[] = [], lines = readFileSync(path, 'utf8').split('\n'); lines.pop();
    for (const line of lines) {
      const row = JSON.parse(line) as Partial<Entry>; if (row.n === undefined) continue;
      if (all[row.n]) Object.assign(all[row.n]!, row); else all[row.n] = row as Entry;
    }
    return all;
  }
  private write(row: object): void { writeSync(this.fd, JSON.stringify(row) + '\n'); fsyncSync(this.fd); }

  sent(request: Request): Entry {
    const entry: Entry = { n: this.entries.length, sent: ++this.clock, ...request };
    this.entries.push(entry); this.write(entry); return entry;
  }
  answered(entry: Entry, answer: Answer, said?: string, made?: string): void {
    Object.assign(entry, { answered: ++this.clock, answer, made, ...(said ? { said: cut(said, 300) } : {}) });
    this.write({ n: entry.n, answered: entry.answered, answer, said: entry.said, made });
  }
  /** Write a request down, send it, and write the answer down. */
  async ask(request: Request, send: () => Promise<Reply>): Promise<{ entry: Entry; reply: Reply }> {
    const entry = this.sent(request);
    try { const reply = await send(); this.heard(entry, reply); return { entry, reply }; }
    catch (error) { if (error instanceof NeverSent) this.answered(entry, 'unread'); throw error; }
  }
  /** The same, from what the program said. When it didn't say how the request ended, that is no answer yet. */
  private heard(entry: Entry, { ok, text, undecided, revision }: Reply): void {
    if (undecided) { entry.said = cut(text, 300); this.write({ n: entry.n, said: entry.said }); } else this.answered(entry, ok ? 'ok' : 'refused', text, revision);
  }
  /** A look found the brain as this request left it. */
  seen(entry: Entry): void { entry.seen = ++this.clock; this.write({ n: entry.n, seen: entry.seen }); }
  /** A command that isn't a request of its own: a sync, a kill, the nightly run. */
  did(what: string, code: number | null, said: string): void { this.write({ did: what, code, said }); }
  /** After a crash, once the brain is open again and has saved something: a request without an answer won't overtake later ones. */
  settle(): void { for (const entry of this.entries) if (!entry.answer) this.answered(entry, 'unknown'); }
  /** The requests as they stand now. */
  copy(): Entry[] { return this.entries.map(entry => ({ ...entry })); }
  close(): void { closeSync(this.fd); }
}
