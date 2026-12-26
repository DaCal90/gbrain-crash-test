// The programs that speak to the engines, against stand-ins that answer what no healthy one would.
import { afterAll, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Died } from './agent.ts';
import { Gbrain, ROOT } from './gbrain.ts';
import { RustBrain } from './rust.ts';
import { RustNextBrain } from './rust-next.ts';
import { Trial } from './trial.ts';

const folder = mkdtempSync(join(tmpdir(), 'engines-')); mkdirSync(ROOT, { recursive: true }); let made = 0; afterAll(() => { for (const one of [folder, ROOT]) rmSync(one, { recursive: true, force: true }); });
/** A program that runs this. */
const program = (code: string): string => { const path = join(folder, `${++made}.ts`); writeFileSync(path, `#!${process.execPath}\n${code}`); chmodSync(path, 0o755); return path; };
const answers = (text: string, code: number) => program(`console.log(${JSON.stringify(text)}); process.exit(${code});`);
const gbrain = (text: string, code: number) => { const at = join(folder, `g${++made}`); mkdirSync(join(at, 'src'), { recursive: true }); writeFileSync(join(at, 'src/cli.ts'), `console.log(${JSON.stringify(text)}); process.exit(${code});`); return new Gbrain('pglite', 'managed', at, folder); };

test('an import that failed in part leaves open what it did', async () => {
  const rust = (text: string, code: number) => RustBrain.at(answers(text, code), folder).bring(folder);
  expect(await rust('{"extracted_docs":3,"failed_docs":0}', 0)).toMatchObject({ ok: true }); expect(await rust('{"extracted_docs":2,"failed_docs":1}', 0)).toMatchObject({ ok: false, undecided: true });
  expect(await rust('{"code":"database_error","side_effects":"unknown"}', 1)).toMatchObject({ ok: false, undecided: true }); expect(await rust('{"code":"invalid_params","side_effects":"none"}', 2)).toMatchObject({ ok: false, undecided: false });
  expect(await gbrain('3 pages imported, 0 errors', 0).bring(folder)).toMatchObject({ ok: true }); expect(await gbrain('2 pages imported, 1 errors', 0).bring(folder)).toMatchObject({ ok: false, undecided: true });
  expect(await gbrain('{"code":"invalid_params","side_effects":"none"}', 2).bring(folder)).toMatchObject({ ok: false, undecided: false });
});
/** A gbrain-next with one page. How it answers an import or a save is in the name of the folder or in the text: it does it, refuses, or never says. */
const NEXT = `const [command, from] = process.argv.slice(2), none = '{"side_effects":"none"}';
if (command === 'import') { console.log(from.endsWith('refused') ? none : from.endsWith('lost') ? '{"side_effects":"unknown"}' : '{"failed_docs":0}'); process.exit(from.endsWith('fine') ? 0 : 1); }
for await (const line of console) {
  const { id, method, params } = JSON.parse(line); if (!id) continue; const { body } = params.arguments ?? {}; if (body === 'lost') process.exit(1);
  const text = body === 'refused' ? none : JSON.stringify({ body: 'Some text', links: [], meta: { title: 'notes/one', page_type: 'note' } });
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? {} : { content: [{ type: 'text', text }], isError: body === 'refused' } }));
}`;
const accents = () => {
  const brain = RustBrain.at(program(NEXT), join(folder, `accents-${++made}`));
  const bring = (how: string) => { const docs = join(brain.home, how); mkdirSync(join(docs, 'notes'), { recursive: true }); writeFileSync(join(docs, 'notes/one.md'), 'Some text'); return brain.bring(docs); };
  const save = async (how: string, by: 'save' | 'write') => { const agent = await brain.agent(); await brain[by](agent, 'notes/one', how).catch(error => { if (!(error instanceof Died)) throw error; }); await agent.close(); };
  /** Whether accents may be written in the other way now, as each of the two readings says. */
  const composed = async () => { const agent = await brain.agent(), both = [(await brain.page(agent, 'notes/one'))!.composed, (await brain.told(agent, ['notes/one'])).get('notes/one')!.composed]; await agent.close(); return both; };
  return { bring, save, composed };
};
for (const by of ['save', 'write'] as const) test(`an imported page stays one until another ${by} is acknowledged`, async () => {
  const { bring, save, composed } = accents(); await bring('fine'); expect(await composed()).toEqual([true, true]);
  await save('refused', by); expect(await composed()).toEqual([true, true]); await save('lost', by); expect(await composed()).toEqual([true, true]);
  await save('fine', by); expect(await composed()).toEqual([false, false]);
});
test("a refused import doesn't make a saved page an imported one, a lost answer may", async () => {
  const { bring, save, composed } = accents(); await save('fine', 'write');
  await bring('refused'); expect(await composed()).toEqual([false, false]); await bring('lost'); expect(await composed()).toEqual([true, true]);
});
test('every table of facts on a page is read', async () => {
  const table = (words: string) => `<!--- gbrain:facts:begin -->\n| # | claim | kind |\n|---|---|---|\n| 1 | ${words} | fact |\n<!--- gbrain:facts:end -->`, body = `Some text\n\n## Facts\n${table('one')}\n\n## Facts\n${table('two')}`;
  const brain = RustBrain.at(program(NEXT.replace("'Some text'", JSON.stringify(body))), join(folder, 'tables')), agent = await brain.agent(); expect((await brain.read(agent, 'notes/one')).map(({ text }) => text)).toEqual(['one', 'two']); await agent.close();
});
test('an engine that never says it is ready is stopped', async () => {
  const brain = await RustNextBrain.create(folder, program(`if (process.argv[2] === 'serve') setInterval(() => {}, 1000); else console.log('{}');`), join(folder, 'next'));
  await expect(brain.agent(500)).rejects.toThrow(/wasn't ready/); await Bun.sleep(1_500); expect(Bun.spawnSync(['pgrep', '-f', `${folder}/[0-9]+.ts serve`]).stdout.toString()).toBe('');
});
test('a page that rust-next lists twice is not taken for one', async () => {
  const checkout = join(folder, 'checkout'); mkdirSync(join(checkout, 'src'), { recursive: true }); writeFileSync(join(checkout, 'src/cli.ts'), `for await (const line of console) {
    const { id, method } = JSON.parse(line); if (!id) continue; const row = { slug: 'notes/one', title: 'notes/one', type: 'note', chunk_text: 'Some text' };
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? {} : { content: [{ type: 'text', text: JSON.stringify([row, row]) }] } }));
  }`);
  const brain = await RustNextBrain.create(checkout, program(`console.log('{"ready":true}'); if (process.argv[2] === 'serve') setTimeout(() => {}, 5_000);`), join(folder, 'next-twice')), agent = await brain.agent();
  await expect(brain.told(agent, ['notes/one'])).rejects.toThrow(/lists notes\/one twice/); await agent.kill();
});
test('a page that is hidden first and lost later is said twice, the same loss once', () => {
  const trial = new Trial(RustBrain.at(answers('', 0), folder), 'told', '1', folder, { checkout: '' }, []), other = RustBrain.at(answers('', 0), join(folder, 'other'));
  const hidden = { check: 'kept', slug: 'a', what: "isn't given to an agent any more" } as const, lost = (rev: number) => ({ check: 'kept', slug: 'a', what: `lost: should be revision ${rev}` } as const);
  trial.add('first', [hidden]); trial.add('second', [lost(1)]); trial.add('third', [lost(2)]); trial.add('in the other brain', [lost(2)], other);
  expect(trial.findings.map(({ during }) => during)).toEqual(['first', 'second', 'in the other brain']);
});
