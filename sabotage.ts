// Does it notice? Runs crash-test.ts against a gbrain that breaks one promise on purpose, once for each promise below, and against the same
// gbrain left alone. bun sabotage.ts --checkout ~/gbrain [--gbrain-next PROGRAM] [--only drop-save,half-page]
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

type Args = Record<string, any>;
/** A call of the stand-in's own to the real gbrain: the agent doesn't hear of it. */
type Ask = (tool: string, args: Args) => Promise<{ content: { text: string }[]; isError?: boolean }>;
/** What the stand-in does with a call: answers it itself, changes it on its way to the real gbrain (true), or hands on what that one said (as). */
type Done = { say: string; error?: true } | { as: object } | true | void;
/** One line of a report. */
interface Finding { check: string; slug: string; what: string; during: string }
/** `n` counts the calls of that tool. */
type Spoil = (args: Args, n: number, ask: Ask, tool: string) => Done | Promise<Done>;
const saved = (slug: string, status = 'created_or_updated') => ({ say: JSON.stringify({ slug, status, revision: crypto.randomUUID() }) });
const no = { say: '{"code":"internal_error","side_effects":"none"}', error: true } as const;
const set = (args: Args, name: string, value: string): true => { args[name] = value; return true; };
const revision = (text: string): string => text.match(/"revision": ?"([^"]+)"/)?.[1] ?? '';
/** The saves that were acknowledged and aren't written yet, and the true revision for each one made up here. */
let writing: Promise<unknown> = Promise.resolve(); const real = new Map<string, string>();
/** Pages beside which a fact is being saved right now; saves that were done and wait for their answer; pages whose last save ended in an unclear error. */
const busy = new Set<string>(), held = new Map<string, () => void>(), unclear = new Map<string, string>();
/** The text of a page on the Rust engine. */
const bodyOf = async (ask: Ask, slug: string): Promise<string | undefined> => (JSON.parse((await ask('get_page', { slug })).content[0]!.text) as { body?: string }).body?.trim();
/** What the stand-ins of one run tell each other, in files beside their program: the saves that were done, the pairs of saves at the same moment, that one of them is waiting, and the edit that is taken back. */
const [SAVES, TWINS, TURN, EDITS] = ['saves', 'twins', 'turn', 'edits'].map(name => join(dirname(process.argv[1] ?? '.'), name)) as [string, string, string, string];
const tell = (file: string, row: Args): void => appendFileSync(file, `${JSON.stringify(row)}\n`), told = (file: string): Args[] => existsSync(file) ? readFileSync(file, 'utf8').split('\n').slice(0, -1).map(row => JSON.parse(row)) : [];
/** A save that lost against another one at the same moment, until the agent that sent it has read the page. */
let loser: { slug: string; body: string; winner: string } | undefined;

/** `see`: the case that should notice, the words of its answer, which it doesn't give for the gbrain left alone, and how that run ends if not as FAIL: then nothing may be called a loss in it. `rust`: the Rust engine is the one spoiled. */
const BROKEN: Record<string, { see: [string, RegExp, ('BROKE' | 'void')?]; tool?: string; spoil?: Spoil; command?: string; rust?: true }> = {
  'drop-save': { see: ['three-writers', /^kept: \S+ (lost|is at revision)/], tool: 'put_page', spoil: (a, n) => n % 5 ? undefined : saved(a.slug) },
  'drop-one-save': { see: ['three-writers', /^kept: \S+ (lost|is at revision)/], tool: 'put_page', spoil: (a, n) => n === 17 ? saved(a.slug) : undefined },
  'save-later': { see: ['kill', /^kept: \S+ (lost|is at revision)/], tool: '*', spoil: async (a, _, ask, tool) => {   // a kill -9 comes in between
    await writing; a.expected_revision = real.get(a.expected_revision) ?? a.expected_revision; if (tool !== 'put_page') return;
    const answer = saved(a.slug); writing = Bun.sleep(150).then(() => ask(tool, a)).then(({ content }) => real.set(revision(answer.say), revision(content[0]!.text))); return answer;
  } },
  'last-one-wins': { see: ['three-writers', /^kept: \S+ \d changes were all accepted on top of version/], tool: 'put_page', spoil: async (a, _, ask) => {
    if (!a.expected_revision) return; const now = revision((await ask('get_page', { slug: a.slug, include_deleted: true })).content[0]!.text);
    return now === a.expected_revision ? undefined : set(a, 'expected_revision', now);
  } },
  'cut-long-pages': { see: ['three-writers', /^whole: \S+ a text nobody wrote/],
    tool: 'put_page', spoil: a => a.content.length > 32_768 ? set(a, 'content', a.content.slice(0, 32_768)) : undefined },
  'forget-two': { see: ['clock', /^kept: fact .* can't be found any more/], tool: 'forget', spoil: async (a, _, ask) => { await ask('forget', { fact_id: String(a.fact_id - 1) }); return true as const; } },
  'one-fact-of-two': { see: ['three-writers', /^kept: fact .* can't be found any more/], tool: 'remember', spoil: async (a, _, ask, tool) => {   // told at the same moment
    if (busy.has(a.entity)) return { say: '{"status":"inserted","fact_id":1}' };
    busy.add(a.entity); const as = await ask(tool, a); busy.delete(a.entity); return { as };
  } },
  // Its save was done, another agent read it and saved over it: only then does the first agent hear that it was refused.
  'refuse-what-was-done': { see: ['three-writers', /^kept: \S+ is (at revision \d+, which|there at revision \d+, though it) was refused/], tool: 'put_page', spoil: async (a, _, ask, tool) => {
    const before = held.get(a.slug), as = before || !held.size ? await ask(tool, a) : undefined; if (!as) return; if (as.isError) return { as }; if (before) { before(); return { as }; }
    const covered = await Promise.race([new Promise<true>(resolve => held.set(a.slug, () => resolve(true))), Bun.sleep(3_000)]); held.delete(a.slug); return covered ? no : { as };
  } },
  // The first save of that page isn't acknowledged, and gbrain makes a page of its own there for the facts: nothing may be asked of it.
  'own-page': { see: ['clock', /^nothing tested: gbrain never said that it had saved people\/carol-example/, 'void'], tool: 'put_page', spoil: a => a.slug === 'people/carol-example' ? { say: '{"status":"write_pending"}' } : undefined },
  // The same save is done and then refused. The case can't go on without it, so it has to be read before the case ends.
  'refuse-the-last-save': { see: ['clock', /^kept: people\/carol-example is there at revision \d+, though it was refused/], tool: 'put_page', spoil: async (a, _, ask, tool) => {
    if (a.slug !== 'people/carol-example') return; const as = await ask(tool, a); return as.isError ? { as } : no;
  } },
  'half-page': { see: ['three-writers', /^whole: \S+ a text nobody wrote/],
    tool: 'put_page', spoil: (a, n) => n % 5 ? undefined : set(a, 'content', a.content.slice(0, a.content.length / 2)) },
  undelete: { see: ['three-writers', /^gone: \S+ came back/], tool: 'delete_page', spoil: a => saved(a.slug, 'soft_deleted') },
  // But not the one that shows whether gbrain goes on at all.
  'refuse-most-saves': { see: ['three-writers', /^nothing tested: gbrain acknowledged only/, 'void'], tool: 'put_page', spoil: (a, n) => n % 5 && !a.slug.startsWith('notes/open-again-') ? no : undefined },
  'always-pending': { see: ['three-writers', /^nothing tested: after the first half, a new page didn't appear in 15 attempts/, 'void'], tool: 'put_page', spoil: () => ({ say: '{"status":"write_pending"}' }) },
  'search-nothing': { see: ['three-writers', /^found: \S+ a search for/], tool: 'search', spoil: () => ({ say: '[]' }) },
  'change-a-letter': { see: ['rewrite', /^whole: people\/alice-example a text nobody wrote/],
    tool: 'put_page', spoil: a => set(a, 'content', a.content.replace('harbor', 'harbour')) },
  'refuse-edits': { see: ['rewrite', /was refused/, 'BROKE'], tool: 'put_page', spoil: a => a.expected_revision ? no : undefined },
  'drop-fact': { see: ['rewrite', /^kept: fact .* can't be found any more \(before anything changes\)/],
    tool: 'remember', spoil: () => ({ say: '{"status":"inserted","fact_id":1}' }) },
  'cut-fact': { see: ['rewrite', /^whole: fact .* reads differently: marker/], tool: 'remember', spoil: a => set(a, 'fact', a.fact.slice(a.fact.indexOf('marker'))) },
  'longer-fact': { see: ['rewrite', /^whole: fact .* reads differently: .*The shed burned down/], tool: 'remember', spoil: a => set(a, 'fact', `${a.fact} The shed burned down.`) },
  'wrong-day': { see: ['rewrite', /^whole: date .* reads differently: 2026-11-29/], tool: 'add_timeline_entry', spoil: a => set(a, 'date', '2026-11-29') },
  'wrong-page': { see: ['twice', /^kept: fact .* is beside \S+ now/],
    tool: 'remember', spoil: a => set(a, 'entity', a.entity === 'plans/budget' ? 'people/bob-example' : 'plans/budget') },
  'revert-fails': { see: ['revert', /revert was refused/, 'BROKE'], command: 'revert' },
  'dream-fails': { see: ['clock', /dream \(1\): \{"code":"internal_error"/, 'BROKE'], command: 'dream' },
  'rust-drops-a-save': { rust: true, see: ['three-writers', /^kept: \S+ (lost|is at revision)/], tool: 'put_page', spoil: (a, n) => n % 5 ? undefined : saved(a.slug) },
  // Done, but the answer is an unclear error. When nobody has changed the page since, its next save is only said to be done.
  'rust-drops-a-retry': { rust: true, see: ['three-writers', /^kept: \S+ is at revision/], tool: 'put_page', spoil: async (a, n, ask, tool) => {
    const before = unclear.get(a.slug); unclear.delete(a.slug); if (before && await bodyOf(ask, a.slug) === before) return saved(a.slug);
    if (n % 3) return; await ask(tool, a); unclear.set(a.slug, a.body.trim()); return { say: '{"code":"internal_error"}', error: true };
  } },
  // Of two saves at the same moment one wins, and is there when the page is read. Until it is read again every change to it is refused, and then the other one is there.
  'rust-swaps-twins': { rust: true, see: ['three-writers', /^kept: \S+ is at revision/], tool: '*', spoil: async (a, _, ask, tool) => {
    const twin = told(TWINS).findLast(one => one.slug === a.slug), waits = twin && !twin.swapped;
    if (tool === 'get_page') {
      if (loser?.slug === a.slug) { const as = await ask(tool, a); if (await bodyOf(ask, a.slug) === loser!.winner) tell(TWINS, loser!); loser = undefined; return { as }; }
      if (!waits) return; await ask('put_page', { slug: a.slug, title: a.slug, body: twin.body }); tell(TWINS, { slug: a.slug, swapped: true }); return true;
    }
    if (waits && (tool === 'put_page' || tool === 'delete_page')) return no; if (tool !== 'put_page') return; const before = told(SAVES).length, first = !existsSync(TURN), as = await ask(tool, a); tell(SAVES, { slug: a.slug, body: a.body.trim(), by: process.pid }); if (!first || as.isError) return { as };
    // One agent at a time waits for its answer until another one has saved the same page.
    writeFileSync(TURN, ''); let other: Args | undefined; for (let i = 0; i < 100 && !other; i++) { await Bun.sleep(30); other = told(SAVES).slice(before).find(one => one.slug === a.slug && one.by !== process.pid); } rmSync(TURN, { force: true });
    if (other) { await Bun.sleep(100); loser = { slug: a.slug, body: a.body, winner: other.body }; } return { as };
  } },
  'rust-changes-a-letter': { rust: true, see: ['rewrite', /^whole: people\/alice-example a text nobody wrote/],
    tool: 'put_page', spoil: a => set(a, 'body', a.body.replace('harbor', 'harbour')) },
  'rust-drops-a-fact': { rust: true, see: ['rewrite', /^kept: fact .* can't be found any more \(before anything changes\)/],
    tool: 'remember', spoil: () => ({ say: '{"already_present":false}' }) },
  'rust-only-says-it-links': { rust: true, see: ['same', /^same: \S+ link .*: rust has nothing; .*, as on pglite/], tool: 'add_link', spoil: a => saved(a.from_slug) },
  'rust-only-says-it-deletes': { rust: true, see: ['same', /^same: \S+ page: rust has "there"; asked for: nothing, as on pglite/], tool: 'delete_page', spoil: a => saved(a.slug, 'soft_deleted') },
  // The first edit is done, but the answer is an unclear error. The next reading shows it, and the one after that shows the page as it was before.
  'rust-takes-an-edit-back': { rust: true, see: ['same', /^same: \S+ text: rust has "/], tool: '*', spoil: async (a, _, ask, tool) => {
    const all = told(EDITS), edit = all.findLast(one => one.slug === a.slug);
    if (tool === 'edit_page' && !all.length) { await ask(tool, a); tell(EDITS, { slug: a.slug, before: a.old_text, after: a.new_text, reads: 0 }); return { say: '{"code":"internal_error"}', error: true }; }
    if (tool !== 'get_page' || !edit || edit.reads > 1) return; tell(EDITS, { ...edit, reads: edit.reads + 1 }); if (!edit.reads) return; await ask('edit_page', { slug: a.slug, old_text: edit.after, new_text: edit.before }); return true;
  } },
  'rust-search-finds-nothing': { rust: true, see: ['same', /^same: \S+ search: rust has "doesn't find it"/], tool: 'search', spoil: () => ({ say: '{"response":{"hits":[]}}' }) },
  'pglite-changes-a-fact': { see: ['same', /^same: \S+ fact .*: pglite has "[^"]*shed burned down\."; .*, as on rust/], tool: 'remember', spoil: a => set(a, 'fact', `${a.fact} The shed burned down.`) },
};

const eachLine = (from: NodeJS.ReadableStream, tell: (line: string) => void) => {
  let buffer = ''; return from.setEncoding('utf8').on('data', (data: string) => { buffer += data; for (let end; (end = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(end + 1)) tell(buffer.slice(0, end)); });
};
/** Stands where gbrain's `src/cli.ts` or `gbrain-next` would, and calls the real one. Every time it spoils something it adds a line to the file `spoiled` beside it. */
export function standIn(name: string, command: readonly string[], cwd: string | undefined, cli: string): void {
  const args = process.argv.slice(2), { tool, spoil, command: broken } = BROKEN[name] ?? {}, spoiled = () => appendFileSync(join(dirname(cli), 'spoiled'), '.');
  if (broken && args[0] === broken) { spoiled(); console.error(no.say); process.exit(1); }
  const through = (stdio: ('pipe' | 'inherit')[]) =>
    spawn(command[0]!, [...command.slice(1), ...args], { cwd, stdio }).on('close', code => process.exit(code ?? 1));
  if (args[0] !== 'serve' || !spoil) { through(['inherit', 'inherit', 'inherit']); return; }
  const gbrain = through(['pipe', 'pipe', 'inherit']), send = (message: object) => gbrain.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n'); let n = 0;
  const waiting = new Map<string, (result: any) => void>(), ask: Ask = (name, args) => new Promise(resolve => {
    const id = `own-${crypto.randomUUID()}`; waiting.set(id, resolve); send({ id, method: 'tools/call', params: { name, arguments: args } });
  });
  eachLine(gbrain.stdout!, line => {
    const id = line.match(/"id":"(own-[^"]+)"/)?.[1], mine = id && waiting.get(id); if (mine) { waiting.delete(id); mine(JSON.parse(line).result); } else console.log(line);
  });
  eachLine(process.stdin, line => {
    const { id, method, params } = JSON.parse(line), called = method === 'tools/call' && (tool === '*' || params.name === tool);
    const go = (done: Done) => {
      if (done && !(typeof done === 'object' && 'as' in done)) spoiled();
      if (typeof done !== 'object') send({ id, method, params });
      else console.log(JSON.stringify({ jsonrpc: '2.0', id, result: 'as' in done ? done.as : { content: [{ type: 'text', text: done.say }], isError: done.error } }));
    };
    const done = called ? spoil(params.arguments, ++n, ask, params.name) : undefined; if (done instanceof Promise) void done.then(go); else go(done);
  }).on('end', () => void writing.then(() => gbrain.stdin!.end()));
}

if (import.meta.main) {
  const { values: o } = parseArgs({ options: { checkout: { type: 'string' }, 'gbrain-next': { type: 'string' }, only: { type: 'string' } } });
  const names = o.only?.split(',') ?? Object.keys(BROKEN), strange = names.filter(name => !BROKEN[name]); if (strange.length) { console.error(`no fault ${strange.join(', ')}: there are ${Object.keys(BROKEN).join(', ')}`); process.exit(2); }
  if (!o.checkout) { console.error('usage: bun sabotage.ts --checkout <gbrain folder> [--gbrain-next PROGRAM] [--only NAME,NAME]'); process.exit(2); }
  const root = mkdtempSync(join(tmpdir(), 'sabotage-')), alone = new Map<string, string[]>(); let missed = 0, skipped = 0, runs = 0;
  // A terminal sends Ctrl-C to the run that is going on too: it clears up after itself and ends. Then the folder with the stand-ins goes. Only SIGTERM has to be handed on.
  let going: ChildProcess | undefined, stopped = false; for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => { stopped = true; if (signal === 'SIGTERM') going?.kill(signal); });
  /** Everything the report says was wrong, how the run ended, and what it blamed gbrain for: a run that ends as BROKE may have done that before. */
  const run = async (name: string, test: string, rust: boolean): Promise<{ said: string[]; spoiled: boolean; end: string; blamed: Finding[] }> => {
    const folder = join(root, String(++runs)), cli = join(folder, 'src/cli.ts'), next = join(folder, 'src/gbrain-next.ts'), checkout = resolve(o.checkout!), program = o['gbrain-next'] && resolve(o['gbrain-next']);
    // Only one of the two is spoiled. The other one is called as it is.
    const stand = (path: string, as: string, real: readonly string[], cwd?: string) => writeFileSync(path, `#!${process.execPath}\nimport { standIn } from ${JSON.stringify(import.meta.path)};\nstandIn(${JSON.stringify(as)}, ${JSON.stringify(real)}, ${JSON.stringify(cwd)}, ${JSON.stringify(path)});\n`);
    mkdirSync(dirname(cli), { recursive: true }); stand(cli, rust ? 'left-alone' : name, [process.execPath, '--no-env-file', 'src/cli.ts'], checkout);
    if (program) { stand(next, rust ? name : 'left-alone', [program]); chmodSync(next, 0o755); }
    const report = join(folder, 'report'), command = [join(import.meta.dir, 'crash-test.ts'), '--report', report, '--checkout', folder, '--cases', test, '--seeds', '1', '--engines', test === 'same' ? 'pglite,rust' : rust ? 'rust' : 'pglite', ...(program ? ['--gbrain-next', next] : [])];
    const child = going = spawn(process.execPath, command, { env: { ...process.env, TMPDIR: folder }, stdio: ['ignore', 'pipe', 'pipe'] }); let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', (data: string) => { stdout += data; }); child.stderr.setEncoding('utf8').on('data', (data: string) => { stderr += data; });
    await new Promise<void>((resolve, reject) => { child.once('close', () => resolve()).once('error', reject); }); if (stopped) { rmSync(root, { recursive: true, force: true }); process.exit(130); }
    const end = stdout.match(/^(ok|FAIL|BROKE|void) /m)?.[1]; if (!end) throw new Error(`${test} didn't run: ${stderr.slice(-400)}`);
    // The screen shows the first findings only. What the gbrain left alone is said to do has to be all of it.
    const { findings, untested, broke } = JSON.parse(readFileSync(report, 'utf8')).rows[0] as { findings: Finding[]; untested?: string; broke?: string };
    return { end, blamed: findings, said: [...findings.map(one => `${one.check}: ${one.slug} ${one.what} (${one.during})`), ...(untested ? [`${findings.length ? 'ended early' : 'nothing tested'}: ${untested}`] : []), ...broke?.split('\n') ?? []], spoiled: existsSync(join(folder, 'src/spoiled')) };
  };
  try { for (const name of names) {
    const { see: [test, words, how = 'FAIL'], rust = false } = BROKEN[name]!, key = `${test}${rust && test !== 'same' ? '-rust' : ''}`;
    if ((rust || test === 'same') && !o['gbrain-next']) { console.log(`skip    ${name}: it needs --gbrain-next`); skipped++; continue; }
    if (!alone.has(key)) alone.set(key, (await run('left-alone', test, rust)).said);
    const { said, spoiled, end, blamed } = await run(name, test, rust), line = said.find(line => words.test(line)), before = alone.get(key)!.some(line => words.test(line));
    const why = !spoiled ? `nothing was spoiled${said.length ? `; ${test} says: ${said[0]!.slice(0, 200)}` : ''}`
      : before ? `${test} says the same of the gbrain left alone` : !line ? `not a word in ${test}` : end !== how ? `${test} ends as ${end}, not ${how}: ${said[0]!.slice(0, 200)}`
      : how !== 'FAIL' && blamed.length ? `${test} blames gbrain too: ${blamed[0]!.what.slice(0, 200)}` : undefined;
    if (why) missed++; console.log(why ? `MISSED  ${name}: ${why}` : `noticed ${name}, ${end}: ${line!.slice(0, 200)}`);
  } } finally { rmSync(root, { recursive: true, force: true }); }
  const noticed = names.length - missed - skipped; console.log(noticed === names.length ? 'all noticed' : `noticed: ${noticed}; missed: ${missed}; skipped: ${skipped}`); process.exit(missed || !noticed ? 1 : 0);
}
