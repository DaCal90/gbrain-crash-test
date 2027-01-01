// Does return.ts tell a way back from what only looks like one? Real commands make each wrong ending, and each has to get its own answer.
//   bun replay.ts OUT --checkout GBRAIN --engine GBRAIN_ENGINE --revision HEX
// Exit code 0: every case ended as it should. That is about this tool, not about whether the revision is good.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { killBelow, killGroup, start } from '../../kit/release-proof/agent.ts';
import { Gbrain, run } from '../../kit/release-proof/gbrain.ts';
import type { Evidence } from '../../kit/release-proof/proof.ts';
import { markOf, RECOVERED, THIS_WAY } from './judge.ts';
const { values: o, positionals: [to] } = parseArgs({ allowPositionals: true, options: { checkout: { type: 'string' }, engine: { type: 'string' }, revision: { type: 'string' } } });
if (!to || !o.checkout || !o.engine || !o.revision || existsSync(to)) { console.error('usage: bun replay.ts NEW_FOLDER --checkout GBRAIN --engine GBRAIN_ENGINE --revision HEX'); process.exit(2); }
const out = resolve(to), checkout = resolve(o.checkout), engine = resolve(o.engine), work = mkdtempSync(join(tmpdir(), 'release-proof-')); mkdirSync(out, { recursive: true }); let wrong = 0;
const common = ['--checkout', checkout, '--engine', engine, '--revision', o.revision], clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('PROOF_') && !name.startsWith('RETURN_'))) as Record<string, string>;
/** `want`: exit code, and what each stage has to be, with the word that its reason or a finding has. */
async function expect(name: string, args: string[], want: number, stages: Record<string, [string, string?]>, more: Record<string, string> = {}): Promise<void> {
  const file = join(out, `${name}.json`), { code, out: said } = await run([process.execPath, join(import.meta.dir, 'return.ts'), ...common, ...args, '--out', file], { ...clean, ...more }, work); writeFileSync(join(out, `${name}.txt`), said);
  const got = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Evidence).stages : [], bad = Object.entries(stages).flatMap(([stage, [status, word]]) => { const one = got.find(({ stage: name }) => name === stage); return one?.status === status && (!word || JSON.stringify([one.why, one.findings, one.evidence?.way]).includes(word)) ? [] : [`"${stage}" is ${one?.status ?? 'not there'}: ${one?.why ?? ''}`]; });
  for (const folder of used.splice(0)) rmSync(folder, { recursive: true, force: true });
  if (code !== want) bad.push(`exit ${code} instead of ${want}`); if (bad.length) wrong++; console.log(`${bad.length ? 'DIFFERENT  ' : 'as expected'} ${name}: exit ${code}${bad.length ? `; ${bad.join('; ')}\n${said.slice(-1500)}` : ''}`);
}
const note = (title: string, text: string) => `---\ntitle: ${title}\ntype: note\n---\n\n${text}\n`;
/** A brain over and one save further, with made-up notes. */
async function moved(name: string): Promise<{ brain: Gbrain; go(...args: string[]): Promise<string>; keep(states: string, moment: string): Promise<void> }> {
  const home = join(work, name), brain = await Gbrain.create('pglite', checkout, home, 'managed'); Object.assign(brain.env, { GBRAIN_RUST_NEXT_BIN: engine, GIT_CONFIG_GLOBAL: '/dev/null' });
  const go = async (...args: string[]) => { const { code, out: said } = await brain.run(args); if (code !== 0) throw new Error(`${args.join(' ')}: ${code}: ${said.slice(-600)}`); return said; };
  const save = async (slug: string, text: string) => { const agent = await brain.agent(), reply = await agent.call('put_page', { slug, content: note(slug, text) }); await agent.close(); if (!reply.ok) throw new Error(reply.text.slice(0, 600)); };
  const keep = async (states: string, moment: string) => { await run([engine, 'stop', join(home, 'rust')], brain.env, home); cpSync(home, join(states, moment), { recursive: true, filter: from => !from.endsWith('.sock'), preserveTimestamps: true, verbatimSymlinks: true }); };
  await save('notes/first', 'Said before the move.'); await keep(join(work, `${name}-states`), 'before'); await go('engine', 'move', '--to', join(home, 'rust'), '--leave-out', 'proposals'); await keep(join(work, `${name}-states`), 'moved'); await save('notes/second', 'Said on the Rust engine.'); await keep(join(work, `${name}-states`), 'before_return'); return { brain, go, keep };
}
/** `states`, with some moments taken from somewhere else. Left out: null. A brain has 70 MB, so these copies go once they were asked. */
const used: string[] = [];
function mixed(name: string, states: string, other: Record<string, string | null>): string { const folder = join(work, name); used.push(folder); mkdirSync(folder); for (const moment of ['before', 'moved', 'before_return', 'returned']) { const from = other[moment] === undefined ? join(states, moment) : other[moment]; if (from) cpSync(from, join(folder, moment), { recursive: true, preserveTimestamps: true, verbatimSymlinks: true }); } return folder; }
try {
  const kept = join(work, 'kept'), good = join(kept, 'states'), last = join(kept, 'came-back.gbrain-backup'), early = join(kept, 'before-the-move.gbrain-backup'), GIVEN = 'the backup that was given is of what came back';
  await expect('1-over-and-back', ['--keep', kept], 0, { [THIS_WAY]: ['verified', 'returned'], [RECOVERED]: ['verified'], 'a lost folder of the Rust engine comes back from its backup': ['verified'], 'the backup from before the move is told apart': ['verified'] });
  if (!existsSync(join(good, 'returned'))) throw new Error('the first case left no brain, so the others can\'t be made');
  await expect('2-the-same-as-a-check', ['--states', good, '--backup', last], 0, { [THIS_WAY]: ['verified'], [RECOVERED]: ['verified'], [GIVEN]: ['verified'] });
  await expect('3-a-backup-from-before-the-move', ['--states', good, '--backup', early], 3, { [THIS_WAY]: ['verified'], [RECOVERED]: ['verified'], [GIVEN]: ['blocked', 'before the brain came back'] });
  await expect('4-a-row-is-missing-in-the-restored-brain', ['--states', good], 1, { [THIS_WAY]: ['verified'], [RECOVERED]: ['failed', 'pages'] }, { RETURN_BREAK: 'row' });
  await expect('5-only-a-part-of-the-evidence', ['--states', mixed('part', good, { before_return: null })], 3, { [THIS_WAY]: ['blocked', 'before_return'], [RECOVERED]: ['not_run'] });
  const one = await moved('one'), states = join(work, 'one-states'), mark = join(one.brain.home, 'rust/moved-back.json'), is = () => markOf(existsSync(mark) ? readFileSync(mark, 'utf8') : undefined);
  const killed = async (when: () => unknown) => {
    const child = start([process.execPath, '--no-env-file', 'src/cli.ts', 'engine', 'back', '--json'], one.brain.env, checkout, 'ignore'), gone = new Promise<void>(resolve => child.once('close', () => resolve())); child.stdout!.resume(); child.stderr!.resume();
    for (let i = 0; i < 60_000 && !when() && child.exitCode === null; i++) await Bun.sleep(2); const wasRunning = child.exitCode === null; killGroup(child.pid!); await gone; if (!wasRunning || !when()) throw new Error('the way back wasn\'t stopped in time, so this shows nothing');
  };
  // Since 34f679fc76d7 it first says that it's leaving. Killed there, it isn't back, and the next one does all of it again.
  await killed(() => is().marked || is().says); const leaving = is().says === 'leaving';
  if (leaving) { await one.keep(join(work, 'leaving'), 'returned'); await expect('6a-killed-while-leaving', ['--states', mixed('left-too-early', states, { returned: join(work, 'leaving/returned') })], 1, { [THIS_WAY]: ['failed', 'about to be closed'], [RECOVERED]: ['not_run'] }); await killed(() => is().marked); }
  // Killed right after the Rust folder is marked: this engine is closed, and config.json still names it.
  await one.keep(states, 'returned'); await expect('6-killed-halfway', ['--states', states], 1, { [THIS_WAY]: ['failed', 'halfway'], [RECOVERED]: ['not_run'] });
  const said = await one.go('engine', 'back', '--json'); writeFileSync(join(out, '7-what-gbrain-said.txt'), said); await one.keep(join(work, 'later'), 'returned');
  await expect('7-an-earlier-way-back-is-finished', ['--states', mixed('finished', states, { before_return: join(states, 'returned'), returned: join(work, 'later/returned') })], 3, { [THIS_WAY]: ['blocked', 'finished_earlier'], [RECOVERED]: ['not_run'] });
  // The whole of it, over the stop: from before the first `back` to after the second.
  await expect('8-stopped-and-then-finished', ['--states', mixed('over-the-stop', states, { returned: join(work, 'later/returned') })], 0, { [THIS_WAY]: ['verified', 'returned'], [RECOVERED]: ['verified'] });
  await expect('9-moments-of-two-brains', ['--states', mixed('two', good, { returned: join(work, 'later/returned') })], 3, { [THIS_WAY]: ['blocked', 'another_brain'], [RECOVERED]: ['not_run'] });
  if (leaving) await expect('9a-finished-after-it-was-killed-while-leaving', ['--states', mixed('left-again', states, { before_return: join(work, 'leaving/returned'), returned: join(work, 'later/returned') })], 0, { [THIS_WAY]: ['verified', 'returned'], [RECOVERED]: ['verified'] });
  for (const name of ['kept', 'one', 'one-states', 'later', 'leaving']) rmSync(join(work, name), { recursive: true, force: true });
  const two = await moved('two-brain'); writeFileSync(join(out, '10-what-gbrain-said.txt'), await two.go('engine', 'back', '--discard', '--json')); await two.keep(join(work, 'two-brain-states'), 'returned');
  await expect('10-discarded', ['--states', join(work, 'two-brain-states')], 1, { [THIS_WAY]: ['failed', 'discarded'], [RECOVERED]: ['not_run'] });
  const { subject } = JSON.parse(readFileSync(join(out, '1-over-and-back.json'), 'utf8')) as Evidence; console.log(`${wrong ? `${wrong} cases DIFFERENT` : 'every case as expected'}: ${JSON.stringify(subject)}`);
} catch (error) { wrong++; console.log(`DIFFERENT   the replay stopped: ${(error as Error).stack}`); }
finally { killBelow(work); rmSync(work, { recursive: true, force: true }); }
process.exit(wrong ? 1 : 0);
