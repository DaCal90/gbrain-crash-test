// Does it notice? Runs crash-test.ts against a gbrain that breaks one promise on purpose, once for each promise below, and against the same
// gbrain left alone. bun sabotage.ts --checkout ~/gbrain [--gbrain-next PROGRAM] [--only drop-save,half-page]
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

type Args = Record<string, any>;
/** What the stand-in does with a call: answers it itself, or changes it on its way to the real gbrain (true). `n` counts the calls of that tool. */
type Spoil = (args: Args, n: number) => { say: string; error?: true } | true | void;
const saved = (slug: string, status = 'created_or_updated') => ({ say: JSON.stringify({ slug, status, revision: crypto.randomUUID() }) });
const no = { say: '{"code":"internal_error","side_effects":"none"}', error: true } as const;
const set = (args: Args, name: string, value: string): true => { args[name] = value; return true; };

/** `see`: the case that should notice, and the words of its answer, which it doesn't give for the gbrain left alone. `rust`: the Rust engine is the one spoiled. */
const BROKEN: Record<string, { see: [string, RegExp]; tool?: string; spoil?: Spoil; command?: string; rust?: true }> = {
  'drop-save': { see: ['three-writers', /^kept: \S+ (lost|is at revision)/], tool: 'put_page', spoil: (a, n) => n % 5 ? undefined : saved(a.slug) },
  'half-page': { see: ['three-writers', /^whole: \S+ a text nobody wrote/],
    tool: 'put_page', spoil: (a, n) => n % 5 ? undefined : set(a, 'content', a.content.slice(0, a.content.length / 2)) },
  undelete: { see: ['three-writers', /^gone: \S+ came back/], tool: 'delete_page', spoil: a => saved(a.slug, 'soft_deleted') },
  'refuse-most-saves': { see: ['three-writers', /^(nothing tested|ended early): gbrain did only/], tool: 'put_page', spoil: (_, n) => n % 5 ? no : undefined },
  'always-pending': { see: ['three-writers', /^nothing tested: gbrain never finished saving/], tool: 'put_page', spoil: () => ({ say: '{"status":"write_pending"}' }) },
  'search-nothing': { see: ['three-writers', /^found: \S+ a search for/], tool: 'search', spoil: () => ({ say: '[]' }) },
  'change-a-letter': { see: ['rewrite', /^whole: people\/alice-example a text nobody wrote/],
    tool: 'put_page', spoil: a => set(a, 'content', a.content.replace('harbor', 'harbour')) },
  'refuse-edits': { see: ['rewrite', /was refused/], tool: 'put_page', spoil: a => a.expected_revision ? no : undefined },
  'drop-fact': { see: ['rewrite', /^kept: fact .* can't be found any more \(before anything changes\)/],
    tool: 'remember', spoil: () => ({ say: '{"status":"inserted","fact_id":1}' }) },
  'cut-fact': { see: ['rewrite', /^whole: fact .* reads differently: marker/], tool: 'remember', spoil: a => set(a, 'fact', a.fact.slice(a.fact.indexOf('marker'))) },
  'longer-fact': { see: ['rewrite', /^whole: fact .* reads differently: .*The shed burned down/], tool: 'remember', spoil: a => set(a, 'fact', `${a.fact} The shed burned down.`) },
  'wrong-day': { see: ['rewrite', /^whole: date .* reads differently: 2026-11-29/], tool: 'add_timeline_entry', spoil: a => set(a, 'date', '2026-11-29') },
  'wrong-page': { see: ['twice', /^kept: fact .* is beside \S+ now/],
    tool: 'remember', spoil: a => set(a, 'entity', a.entity === 'plans/budget' ? 'people/bob-example' : 'plans/budget') },
  'revert-fails': { see: ['revert', /revert was refused/], command: 'revert' },
  'dream-fails': { see: ['clock', /dream \(1\): \{"code":"internal_error"/], command: 'dream' },
  'rust-drops-a-save': { rust: true, see: ['three-writers', /^kept: \S+ (lost|is at revision)/], tool: 'put_page', spoil: (a, n) => n % 5 ? undefined : saved(a.slug) },
  'rust-changes-a-letter': { rust: true, see: ['rewrite', /^whole: people\/alice-example a text nobody wrote/],
    tool: 'put_page', spoil: a => set(a, 'body', a.body.replace('harbor', 'harbour')) },
  'rust-drops-a-fact': { rust: true, see: ['rewrite', /^kept: fact .* can't be found any more \(before anything changes\)/],
    tool: 'remember', spoil: () => ({ say: '{"already_present":false}' }) },
  'rust-only-says-it-links': { rust: true, see: ['same', /^same: \S+ link .*: rust has nothing; .*, as on pglite/], tool: 'add_link', spoil: a => saved(a.from_slug) },
  'rust-only-says-it-deletes': { rust: true, see: ['same', /^same: \S+ page: rust has "there"; asked for: nothing, as on pglite/], tool: 'delete_page', spoil: a => saved(a.slug, 'soft_deleted') },
  'rust-search-finds-nothing': { rust: true, see: ['same', /^same: \S+ search: rust has "doesn't find it"/], tool: 'search', spoil: () => ({ say: '{"response":{"hits":[]}}' }) },
  'pglite-changes-a-fact': { see: ['same', /^same: \S+ fact .*: pglite has "[^"]*shed burned down\."; .*, as on rust/], tool: 'remember', spoil: a => set(a, 'fact', `${a.fact} The shed burned down.`) },
};

/** Stands where gbrain's `src/cli.ts` or `gbrain-next` would, and calls the real one. Every time it spoils something it adds a line to the file `spoiled` beside it. */
export function standIn(name: string, command: readonly string[], cwd: string | undefined, cli: string): void {
  const args = process.argv.slice(2), { tool, spoil, command: broken } = BROKEN[name] ?? {}, spoiled = () => appendFileSync(join(dirname(cli), 'spoiled'), '.');
  if (broken && args[0] === broken) { spoiled(); console.error(no.say); process.exit(1); }
  const real = (stdio: ('pipe' | 'inherit')[]) =>
    spawn(command[0]!, [...command.slice(1), ...args], { cwd, stdio }).on('close', code => process.exit(code ?? 1));
  if (args[0] !== 'serve' || !spoil) { real(['inherit', 'inherit', 'inherit']); return; }
  const gbrain = real(['pipe', 'inherit', 'inherit']); let buffer = '', n = 0;
  process.stdin.setEncoding('utf8').on('data', (data: string) => {
    buffer += data;
    for (let end; (end = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(end + 1)) {
      const { id, method, params, jsonrpc } = JSON.parse(buffer.slice(0, end)), answer = method === 'tools/call' && params.name === tool ? spoil(params.arguments, ++n) : undefined;
      if (answer) spoiled();
      if (typeof answer === 'object') console.log(JSON.stringify({ jsonrpc, id, result: { content: [{ type: 'text', text: answer.say }], isError: answer.error } }));
      else gbrain.stdin!.write(JSON.stringify({ jsonrpc, id, method, params }) + '\n');
    }
  }).on('end', () => gbrain.stdin!.end());
}

if (import.meta.main) {
  const { values: o } = parseArgs({ options: { checkout: { type: 'string' }, 'gbrain-next': { type: 'string' }, only: { type: 'string' } } });
  if (!o.checkout) { console.error('usage: bun sabotage.ts --checkout <gbrain folder> [--gbrain-next PROGRAM] [--only NAME,NAME]'); process.exit(2); }
  const root = mkdtempSync(join(tmpdir(), 'sabotage-')), alone = new Map<string, string[]>(); let missed = 0, runs = 0;
  /** The lines that say what was wrong. */
  const run = (name: string, test: string, rust: boolean): { said: string[]; spoiled: boolean } => {
    const folder = join(root, String(++runs)), cli = join(folder, 'src/cli.ts'), next = join(folder, 'src/gbrain-next.ts'), checkout = resolve(o.checkout!), program = o['gbrain-next'] && resolve(o['gbrain-next']);
    // Only one of the two is spoiled. The other one is called as it is.
    const stand = (path: string, as: string, real: readonly string[], cwd?: string) => writeFileSync(path, `#!${process.execPath}\nimport { standIn } from ${JSON.stringify(import.meta.path)};\nstandIn(${JSON.stringify(as)}, ${JSON.stringify(real)}, ${JSON.stringify(cwd)}, ${JSON.stringify(path)});\n`);
    mkdirSync(dirname(cli), { recursive: true }); stand(cli, rust ? 'left-alone' : name, [process.execPath, '--no-env-file', 'src/cli.ts'], checkout);
    if (program) { stand(next, rust ? name : 'left-alone', [program]); chmodSync(next, 0o755); }
    const command = [join(import.meta.dir, 'crash-test.ts'), '--checkout', folder, '--cases', test, '--seeds', '1', '--engines', test === 'same' ? 'pglite,rust' : rust ? 'rust' : 'pglite', ...(program ? ['--gbrain-next', next] : [])];
    const { stdout, stderr } = spawnSync(process.execPath, command, { encoding: 'utf8', env: { ...process.env, TMPDIR: folder } });
    if (!/^(ok|FAIL|BROKE|void) /m.test(stdout)) throw new Error(`${test} didn't run: ${stderr.slice(-400)}`);
    return { said: stdout.split('\n').filter(line => /^ {8}\S/.test(line)).map(line => line.trim()), spoiled: existsSync(join(folder, 'src/spoiled')) };
  };
  for (const name of o.only?.split(',') ?? Object.keys(BROKEN)) {
    const { see: [test, words], rust = false } = BROKEN[name]!, key = `${test}${rust && test !== 'same' ? '-rust' : ''}`;
    if ((rust || test === 'same') && !o['gbrain-next']) { console.log(`skip    ${name}: it needs --gbrain-next`); continue; }
    if (!alone.has(key)) alone.set(key, run('left-alone', test, rust).said);
    const { said, spoiled } = run(name, test, rust), line = said.find(line => words.test(line)), before = alone.get(key)!.some(line => words.test(line));
    const why = !spoiled ? `nothing was spoiled${said.length ? `; ${test} says: ${said[0]!.slice(0, 200)}` : ''}`
      : before ? `${test} says the same of the gbrain left alone` : !line ? `not a word in ${test}` : undefined;
    if (why) missed++; console.log(why ? `MISSED  ${name}: ${why}` : `noticed ${name}: ${line!.slice(0, 200)}`);
  }
  rmSync(root, { recursive: true, force: true }); console.log(missed ? `${missed} missed` : 'all noticed'); process.exit(missed ? 1 : 0);
}
