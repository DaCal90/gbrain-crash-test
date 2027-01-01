// What the program was asked, what it said and what was read back, written down outside the brain. One line when a request leaves, one when its
// answer arrives, each handed to the operating system before the next step: a kill -9 of the program, or of this tool, can't change what was
// promised. A crash of the whole machine can.
import { closeSync, openSync, writeSync } from 'node:fs';
import { NeverSent, type Reply } from './agent.ts';
import type { Check } from './judge.ts';
import { cut } from './text.ts';

/** A line kept beside a page. A grade says how a take turned out. */
export type Kept = 'fact' | 'take' | 'grade' | 'date';
/** Everything that can be added to a page without writing its text. */
export type Beside = Kept | 'link' | 'tag';
/** What is read one by one and judged as a record. A tag is, where a case asks for that (`there-and-back`); `same` compares them by itself. */
export type Listed = Kept | 'tag';
/** The day of every date, and the verdict of every grade. */
export const DAY = '2026-11-30', VERDICT = 'correct';
/**
 * `rev` null means it is to be gone afterwards. The text of a page follows from its name, `rev` and `size`, unless `text` gives it.
 * For a `record`, `slug` is a name of ours, `page` says where it belongs, and `as` is the part that isn't words: a day, or a verdict and its take.
 * `base` is the version of the page that the request was made on top of, `made` the version it became.
 */
export interface Request { op: string; slug: string; rev: number | null; size?: number; text?: string; record?: Beside; page?: string; as?: string; base?: string; client?: number }
/** ok: done. refused: nothing was done. unread: it never reached gbrain. unknown: gbrain never said. */
export type Answer = 'ok' | 'refused' | 'unread' | 'unknown';
export interface Entry extends Request { n: number; sent: number; answered?: number; answer?: Answer; said?: string; made?: string }
/**
 * What the brain showed in the place of one page, or of one record beside it, at some moment between `from` and `to`. `shows`: the requests that
 * leave it like that, by their number; -1 stands for "none yet". `unlike`: what is said when no request does. `but`: what else is wrong with it.
 * `listed`: a list named it, and `shows` has every request that leaves some text there. `during`: that moment, for whoever reads a finding.
 */
export interface Reading { slug: string; record?: true; shows: number[]; unlike?: Fault; but?: Fault[]; listed?: true; from: number; to: number; during: string }
interface Fault { check: Check; what: string }
/** All that is known at one moment. */
export interface Story { entries: readonly Entry[]; readings: readonly Reading[] }

export class Journal implements Story {
  readonly entries: Entry[] = []; readonly readings: Reading[] = [];
  /** What another brain showed, such as a restored backup: each remembers its own readings, by its folder. */
  private readonly others = new Map<string, Reading[]>();
  private clock = 0;
  private constructor(readonly path: string, private readonly fd: number) {}
  static create(path: string): Journal { return new Journal(path, openSync(path, 'ax')); }
  private write(row: object): void { const line = Buffer.from(`${JSON.stringify(row)}\n`); for (let at = 0; at < line.length;) at += writeSync(this.fd, line, at); }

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
  /** This moment. A question to the brain is asked after it, or was answered before it. */
  now(): number { return ++this.clock; }
  /**
   * What was read at one time, of the brain itself or of `other`. All that is judged later is kept here, in memory. The line on disk is for whoever
   * reads the file: when it was, and which requests could have left it like that, not what else was wrong.
   */
  saw(readings: readonly Reading[], other?: string): void {
    if (other === undefined) this.readings.push(...readings); else this.others.set(other, [...this.shownBy(other), ...readings]);
    const [one] = readings; if (one) this.write({ read: one.during, in: other, from: one.from, to: one.to, shows: readings.map(({ slug, shows }) => [slug, ...shows]) });
  }
  /** What `other` has shown so far. */
  shownBy(other: string): readonly Reading[] { return this.others.get(other) ?? []; }
  /** A command that isn't a request of its own: a sync, a kill, the nightly run. */
  did(what: string, code: number | null, said: string): void { this.write({ did: what, code, said }); }
  /** After a crash, once the brain is open again and has saved something: a request without an answer won't overtake later ones. */
  settle(): void { for (const entry of this.entries) if (!entry.answer) this.answered(entry, 'unknown'); }
  /** All that is known now. */
  copy(): Story { return { entries: this.entries.map(entry => ({ ...entry })), readings: [...this.readings] }; }
  close(): void { closeSync(this.fd); }
}
