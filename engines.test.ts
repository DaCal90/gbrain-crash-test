// The programs that speak to the engines, against stand-ins that answer what no healthy one would.
import { afterAll, expect, setDefaultTimeout, spyOn, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Died, killBelow, type Agent } from './agent.ts';
import { cutShort } from './cases/cut-short.ts';
import { twice } from './cases/twice.ts';
import { Database, Gbrain, ROOT, type Brain, type Tell } from './gbrain.ts';
import { NAMES } from './history.ts';
import type { Page } from './judge.ts';
import { RustBrain } from './rust.ts';
import { RustNextBrain } from './rust-next.ts';
import { body } from './text.ts';
import { Trial } from './trial.ts';
setDefaultTimeout(30_000);   // on a busy machine

mkdirSync(ROOT);   // nothing here runs when it is there already: it is deleted at the end
const folder = mkdtempSync(join(tmpdir(), 'engines-')); let made = 0; afterAll(() => { for (const one of [folder, ROOT]) rmSync(one, { recursive: true, force: true }); });
/** A program that runs this. */
const program = (code: string): string => { const path = join(folder, `${++made}.ts`); writeFileSync(path, `#!${process.execPath}\n${code}`); chmodSync(path, 0o755); return path; };
type End = number | 'killed'; const says = (text: string, end: End) => `console.log(${JSON.stringify(text)}); ${end === 'killed' ? "process.kill(process.pid, 'SIGKILL'); await Bun.sleep(5_000);" : `process.exit(${end});`}`;
const answers = (text: string, end: End) => program(says(text, end));
const gbrain = (text: string, end: End) => { const at = join(folder, `g${++made}`); mkdirSync(join(at, 'src'), { recursive: true }); writeFileSync(join(at, 'src/cli.ts'), says(text, end)); return new Gbrain('pglite', 'managed', at, folder); };

test('an import that failed in part leaves open what it did', async () => {
  const rust = (text: string, code: number) => RustBrain.at(answers(text, code), folder).bring(folder);
  expect(await rust('{"extracted_docs":3,"failed_docs":0}', 0)).toMatchObject({ ok: true }); expect(await rust('{"extracted_docs":2,"failed_docs":1}', 0)).toMatchObject({ ok: false, undecided: true });
  expect(await rust('{"code":"database_error","side_effects":"unknown"}', 1)).toMatchObject({ ok: false, undecided: true }); expect(await rust('{"code":"invalid_params","side_effects":"none"}', 2)).toMatchObject({ ok: false, undecided: false });
  expect(await gbrain('3 pages imported, 0 errors', 0).bring(folder)).toMatchObject({ ok: true }); expect(await gbrain('2 pages imported, 1 errors', 0).bring(folder)).toMatchObject({ ok: false, undecided: true });
  expect(await gbrain('{"code":"invalid_params","side_effects":"none"}', 2).bring(folder)).toMatchObject({ ok: false, undecided: false });
});
/** What is said of a brain that has these pages, each with its text, when only `notes/caf\u00e9` was saved, as `TEXT`. */
const NONE = '{"code":"invalid_params","side_effects":"none"}', CAFE = 'notes/caf\u00e9', TEXT = body('1', CAFE, 1), looked = async (brain: Brain, engine = brain.engine) => {
  const trial = new Trial({ engine } as Brain, 'accents', '1', mkdtempSync(join(folder, 'j')), { checkout: '' }, []); trial.journal.answered(trial.journal.sent({ op: 'save', slug: CAFE, rev: 1 }), 'ok');
  try { await trial.look('read', { brain }); } finally { trial.journal.close(); } return trial.findings.map(({ check, slug, what }) => `${check}: ${slug} ${what}`).sort();
};
test('a page whose name differs from the saved one by an accent is another page, unless an import made it so', async () => {
  const next = async (pages: Record<string, string>) => {
    const at = join(folder, `g${++made}`), home = join(folder, `n${made}`), rows = Object.entries(pages).map(([slug, chunk_text]) => ({ slug, title: slug, type: 'note', chunk_text })); mkdirSync(join(at, 'src'), { recursive: true }); writeFileSync(join(at, 'src/cli.ts'), `for await (const line of console) {
      const { id, method } = JSON.parse(line); if (id) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? {} : { content: [{ type: 'text', text: ${JSON.stringify(JSON.stringify(rows))} }] } })); }`);
    // Its server doesn't listen to "stop": it is ended here, and by itself after half a minute.
    try { return await looked(await RustNextBrain.create(at, program(`console.log('{"ready":true}'); if (process.argv[2] === 'serve') setTimeout(() => {}, 30_000);`), home)); } finally { killBelow(home); }
  };
  // On gbrain-next both have the title and the text that was saved. `at`: a brain that was moved there.
  const pages = (slugs: string[]) => program(`const slugs = ${JSON.stringify(slugs)}; if (process.argv[2] === 'list') console.log(JSON.stringify(slugs.map(slug => ({ slug })))); if (process.argv[2] === 'import') { console.log(${JSON.stringify(NONE)}); process.exit(1); }
    if (process.argv[2] === 'serve') for await (const line of console) { const { id, method, params } = JSON.parse(line), there = slugs.includes(params?.arguments?.slug), text = JSON.stringify(there ? { body: ${JSON.stringify(TEXT)}, links: [], meta: { title: ${JSON.stringify(CAFE)}, page_type: 'note' } } : { code: 'not_found' });
      if (id) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? {} : { content: [{ type: 'text', text }], isError: !there } })); }`);
  const rust = async (how: 'create' | 'at', ...slugs: string[]) => looked(await RustBrain[how](pages(slugs), join(folder, `r${++made}`)), how === 'at' ? 'pglite' : 'rust');
  // This import brings the page under its plain name, and refuses another document.
  const partly = await RustBrain.create(pages(['notes/cafe']), join(folder, `r${++made}`)), docs = join(partly.home, 'docs'); mkdirSync(join(docs, 'notes'), { recursive: true }); for (const name of [CAFE, 'notes/other']) writeFileSync(join(docs, `${name}.md`), ''); await partly.bring(docs); expect(await looked(partly)).toEqual([]);
  const more = 'nothing invented: notes/cafe nobody saved this page', both = [`kept: ${CAFE} lost: should be revision 1`, more];
  expect(await next({ [CAFE]: TEXT })).toEqual([]); expect(await next({ 'notes/cafe': 'Another text', [CAFE]: TEXT })).toEqual([more]); expect(await next({ 'notes/cafe': TEXT })).toEqual(both);
  for (const how of ['create', 'at'] as const) { expect(await rust(how, CAFE)).toEqual([]); expect(await rust(how, 'notes/cafe', CAFE)).toEqual([more]); expect(await rust(how, 'notes/cafe')).toEqual(both); }
});
/** An import that brings three of four documents, and says this about the fourth: `twice` ends there, and says nothing of the three. */
const partly = async (counts: { gbrain: string; rust: string }, end: End) => {
  for (const [which, brain] of [['gbrain', gbrain(counts.gbrain, end)], ['rust', RustBrain.at(answers(counts.rust, end), join(folder, `p${++made}`))]] as const) {
    const pages = new Map<string, Page>(), memory = { engine: 'rust', home: join(folder, `p${++made}`), can: [], everything: async (tell: Tell) => tell({ pages, all: true }) }, trial = new Trial(memory as unknown as Brain, 'twice', '1', mkdtempSync(join(folder, 'j')), { checkout: '' }, []); mkdirSync(memory.home);
    Object.assign(memory, { bring: (docs: string) => { for (const { slug, rev, size } of trial.journal.entries.slice(0, 3)) pages.set(slug, { body: body('1', slug, rev!, size), place: slug }); return brain.bring(docs); } });
    try { await expect(twice(trial)).rejects.toThrow(/^import: /); } finally { trial.journal.close(); } expect([which, ...trial.findings]).toEqual([which]);
  }
}, NAMED = '{"file":"plans/budget.md","code":"invalid_params","side_effects":"none"}';
for (const code of [0, 1]) test(`an import that brings three of four documents and refuses the fourth has not refused the three, exit code ${code}`, () => partly({ gbrain: `3 pages imported, 1 errors\n${NONE}`, rust: `{"extracted_docs":3,"failed_docs":1}\n${NONE}` }, code));
for (const [how, said, end] of [['names the document', NAMED, 1], ['names it without its folder', NAMED.replace('plans/', ''), 2], ['comes after a line of progress', `[import.files] 3/4 (75%) imported=3\n${NONE}`, 1], ['is the last word of a killed program', NONE, 'killed'], ['comes with exit code 0', NONE, 0], ['is all it says', NONE, 1],
  ['is one of a list, beside a count', `{"extracted_docs":3,"errors":[{"index":3,${NONE.slice(1)}]}`, 1]] as const) test(`nor has one whose error ${how}`, () => partly({ gbrain: said, rust: said }, end));
test('an import of one document that says that nothing was done has refused it, whatever else it says', async () => {
  const docs = join(folder, 'one-document'); mkdirSync(join(docs, 'plans'), { recursive: true }); writeFileSync(join(docs, 'plans/budget.md'), '');
  for (const said of [NONE.replace('}', ',"message":"No documents were imported"}'), NAMED, `[import.files] 1/1 (100%) imported=0\n${NONE}`]) for (const brain of [gbrain(said, 2), RustBrain.at(answers(said, 2), join(folder, `p${++made}`))]) expect(await brain.bring(docs)).toMatchObject({ ok: false, undecided: false });
});
test('a page that can\'t be read before an edit: nothing was asked for, so nothing was refused', async () => {
  for (const brain of [gbrain('', 0), RustBrain.at('', folder)] as Brain[]) {
    const trial = new Trial(brain, 'edit', '1', mkdtempSync(join(folder, 'j')), { checkout: '' }, []), asked: string[] = [], agent = { call: async (tool: string) => { asked.push(tool); return { ok: false, text: '{"code":"storage_error"}', undecided: true }; } } as unknown as Agent;
    try { await expect(trial.write(agent, 'edit', 'a', 'Old. New.', state => brain.edit(agent, 'a', state, whole => `${whole} New.`))).rejects.toThrow(/^edit: can't read a: .*storage_error/); } finally { trial.journal.close(); } expect(asked).toEqual(['get_page']); expect(trial.journal.entries).toEqual([]);
  }
});
test('two pages with one title are two: in an export, and in the list of gbrain-next after an import', async () => {
  const at = join(folder, `g${++made}`), home = join(folder, `g${made}-home`), titles: string[] = [], tell: Tell = ({ pages = [], at = [] }) => { titles.push(...[...pages, ...at].map(([title]) => title)); }; for (const one of [join(at, 'src'), join(home, 'docs/notes')]) mkdirSync(one, { recursive: true }); writeFileSync(join(home, 'docs', `${CAFE}.md`), '');
  writeFileSync(join(at, 'src/cli.ts'), `import { mkdirSync, writeFileSync } from 'node:fs'; const to = process.argv[4]; mkdirSync(to, { recursive: true }); for (const name of ['a', 'b']) writeFileSync(to + '/' + name + '.md', '---\\ntitle: a\\n---\\n\\nText');`);
  await new Gbrain('pglite', 'managed', at, home).everything(tell); expect(titles.splice(0).sort()).toEqual(['a', expect.stringMatching(/^a \(second page with this title: [ab]\)$/)]);
  const rust = RustBrain.at(program(`if (process.argv[2] === 'list') console.log('[{"slug":"notes/cafe"},{"slug":"${CAFE}"}]'); if (process.argv[2] === 'import') console.log('{"failed_docs":0}'); if (process.argv[2] === 'serve') process.exit(1);`), home); await rust.bring(join(home, 'docs')); await expect(rust.everything(tell)).rejects.toThrow(Died); expect(titles).toEqual([CAFE, `${CAFE} (second page with this title: ${CAFE})`]);
});
/** `slug` was acknowledged. Then everything is read, which has to end with this error: what is said of the brain by then. */
const stopped = async (brain: Brain, slug: string, error: RegExp) => {
  const trial = new Trial({ engine: brain.engine } as Brain, 'stopped', '1', mkdtempSync(join(folder, 'j')), { checkout: '' }, []); trial.journal.answered(trial.journal.sent({ op: 'save', slug, rev: 1 }), 'ok');
  try { await expect(trial.look('read', { brain })).rejects.toThrow(error); } finally { trial.journal.close(); } return trial.findings;
};
test('a list whose rows have no name is no list: it says nothing of a page that was acknowledged', async () => {
  for (const rows of ['[{}]', '[{"slug":null}]', '[{"slug":""}]', '[{"slug":"notes/one"},{}]']) {
    const next = Object.assign(await RustNextBrain.create(folder, answers('{}', 0), join(folder, `n${++made}`)), { agent: async () => ({ call: async () => ({ ok: true, text: rows }), close: async () => {} }) });
    for (const brain of [RustBrain.at(answers(rows, 0), join(folder, `r${++made}`)), next]) expect(await stopped(brain, 'notes/one', /^(list|query) has a row that has a "\w+" that is (no text|empty)/)).toEqual([]);
  }
});
test("an error of the command line that isn't about this page doesn't say that it is gone, though the word is in it", async () => {
  // The list shows a page that was acknowledged, and an agent doesn't get it. The last two would say it, or give the page, with another exit code.
  for (const [said, code] of [['{"code":"storage_error","cause":{"code":"not_found"}}', 1], ['{"code":"storage_error","message":"no \\"not_found\\" here"}', 1], ['Storage error:\n{"code":"not_found"}', 1], ['{"code":"not_found"}', 0], ['{"code":"not_found"}', 2], ['{"body":"Text","links":[],"meta":{"title":"notes/one","page_type":"note"}}', 1]] as const) {
    const brain = RustBrain.at(program(`const [command] = process.argv.slice(2); if (command === 'list') console.log('[{"slug":"notes/one"}]'); if (command === 'get') { console.log(${JSON.stringify(said)}); process.exit(${code}); }
      if (command === 'serve') for await (const line of console) { const { id, method } = JSON.parse(line); if (id) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? {} : { content: [{ type: 'text', text: '{"code":"not_found"}' }], isError: true } })); }`), join(folder, `r${++made}`));
    expect([said, code, ...await stopped(brain, 'notes/one', code ? /get fails/ : /^get_page has a/)]).toEqual([said, code]);
  }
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
  const composed = async () => { const agent = await brain.agent(), both: unknown[] = [], tell: Tell = ({ at = [] }) => { for (const [, page] of at) both.push(page?.composed); }; await brain.state(agent, 'notes/one', tell); await brain.told(agent, ['notes/one'], tell); await agent.close(); return both; };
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
  await bring('refused'); expect(await composed()).toEqual([true, true]);   // the one before may still have brought it
});
test('every table of facts on a page is read', async () => {
  const table = (words: string) => `<!--- gbrain:facts:begin -->\n| # | claim | kind |\n|---|---|---|\n| 1 | ${words} | fact |\n<!--- gbrain:facts:end -->`, body = `Some text\n\n## Facts\n${table('one')}\n\n## Facts\n${table('two')}`;
  const brain = RustBrain.at(program(NEXT.replace("'Some text'", JSON.stringify(body))), join(folder, 'tables')), agent = await brain.agent(), facts: string[] = []; await brain.read(agent, 'notes/one', ({ beside = [] }) => { facts.push(...beside.map(({ text }) => text)); }); await agent.close(); expect(facts).toEqual(['one', 'two']);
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
  const brain = await RustNextBrain.create(checkout, program(`console.log('{"ready":true}'); if (process.argv[2] === 'serve') setTimeout(() => {}, 5_000);`), join(folder, 'next-twice')), agent = await brain.agent(); let told = 0;
  await expect(brain.state(agent, 'notes/one', () => { told++; })).rejects.toThrow('query shows notes/one twice'); await agent.kill(); expect(told).toBe(0);
});
test('nor is one that gbrain-next lists twice, and that list says nothing of any page', async () => {
  let told = 0; await expect(RustBrain.at(answers('[{"slug":"notes/two"},{"slug":"notes/one"},{"slug":"notes/one"}]', 0), join(folder, 'rust-twice')).everything(() => { told++; })).rejects.toThrow('list shows notes/one twice'); expect(told).toBe(0);
});
test('a page that is hidden first and lost later is said twice, the same loss once', () => {
  const trial = new Trial(RustBrain.at(answers('', 0), folder), 'told', '1', folder, { checkout: '' }, []), other = RustBrain.at(answers('', 0), join(folder, 'other'));
  const hidden = { check: 'kept', slug: 'a', what: "isn't given to an agent any more" } as const, lost = (rev: number) => ({ check: 'kept', slug: 'a', what: `lost: should be revision ${rev}` } as const);
  try { trial.add('first', [hidden]); trial.add('second', [lost(1)]); trial.add('third', [lost(2)]); trial.add('in the other brain', [lost(2)], other); } finally { trial.journal.close(); }
  expect(trial.findings.map(({ during }) => during)).toEqual(['first', 'second', 'in the other brain']);
});
/**
 * A gbrain-next whose first import never ends. Its first list after that shows `slug`, or one of the person's notes, though nobody can read it, and the lists after that
 * are `later`. What another import brings is there. `texts`: other pages with their text, which it has from the start (`first`), and what is there from the third list on (`back`).
 */
interface Texts { first: Record<string, string>; back: Record<string, string> }
const listing = (slug: string, later: string, texts?: Texts) => program(`import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'; import { join } from 'node:path';
  const [command, from] = process.argv.slice(2), at = process.env.HOME, count = join(at, 'count'), file = join(at, 'all.json'), texts = ${JSON.stringify(texts ?? null)}, lists = () => existsSync(count) ? readFileSync(count).length : 0;
  if (command === 'list') appendFileSync(count, '.'); const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : texts ? lists() > 2 ? texts.back : texts.first : {}, slugs = all => JSON.stringify(Object.keys(all).map(slug => ({ slug })));
  const notes = folder => readdirSync(folder, { recursive: true }).filter(name => name.endsWith('.md') && !name.startsWith('.git')).map(name => name.slice(0, -3));
  if (command === 'list') console.log(existsSync(file) || (texts && lists() > 1) ? slugs(all) : lists() === 1 ? slugs({ [${JSON.stringify(slug)} || notes(join(at, 'notes'))[0]]: '', ...all }) : ${JSON.stringify(later)});
  if (command === 'get') { console.log('{"code":"not_found"}'); process.exit(1); }
  if (command === 'import') {
    if (!existsSync(count)) await Bun.sleep(60_000); for (const name of notes(from)) all[name] = readFileSync(join(from, name + '.md'), 'utf8');
    writeFileSync(file + process.pid, JSON.stringify(all)); renameSync(file + process.pid, file); console.log('{"failed_docs":0}');
  }
  if (command === 'serve') for await (const line of console) {
    const { id, method, params } = JSON.parse(line); if (!id) continue; const { slug, query } = params.arguments ?? {}, body = all[slug], doc = body && { body, links: [], meta: { title: slug, page_type: 'note' } };
    const answer = query ? { response: { hits: Object.entries(all).filter(([, body]) => body.includes(query)).map(([slug, snippet]) => ({ slug, snippet })) } } : doc ?? { code: 'not_found' };
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? {} : { content: [{ type: 'text', text: JSON.stringify(answer) }], isError: !query && !doc } }));
  }`);
const listed = async (later: string, work: (trial: Trial) => Promise<unknown>, slug = 'notes/one', texts?: Texts) => {
  const home = join(folder, `listed-${++made}`), trial = new Trial(await RustBrain.create(listing(slug, later, texts), home), 'cut-short', '1', home, { checkout: '' }, []);
  try { await work(trial); } finally { trial.journal.close(); } return trial.findings.map(({ check, slug, what }) => `${check}: ${slug} ${what}`);
};
test('a page of gbrain-next that was listed and then gone was there: whether a deletion explains that is for the journal to say', async () => {
  const save = ({ journal }: Trial, slug = 'notes/one') => journal.sent({ op: 'save', slug, rev: 1 }), LOST = ['kept: notes/one lost: should be revision 1'];
  // Nobody asked for a deletion: neither an import without an answer nor one that was acknowledged explains it.
  expect(await listed('[]', async trial => { save(trial); await trial.look('read'); })).toEqual(LOST); expect(await listed('[]', async trial => { trial.journal.answered(save(trial), 'ok'); await trial.look('read'); })).toEqual(LOST);
  // One that nobody has heard the end of does. One that was over before does not: the page was saved again after it, and that is what was listed.
  const erase = ({ journal }: Trial) => journal.sent({ op: 'delete', slug: 'notes/one', rev: null });
  expect(await listed('[]', async trial => { trial.journal.answered(save(trial), 'ok'); erase(trial); await trial.look('read'); })).toEqual([]);
  expect(await listed('[]', async trial => { trial.journal.answered(erase(trial), 'ok'); trial.journal.sent({ op: 'save', slug: 'notes/one', rev: 2 }); await trial.look('read'); })).toEqual(['kept: notes/one lost: should be revision 2']);
  // An import makes the name plain, also one that was stopped. Nothing else does.
  const cafe = (imports: boolean) => listed('[]', async trial => { save(trial, 'notes/caf\u00e9'); if (imports) { const docs = join(trial.brain.home, 'docs/notes'); mkdirSync(docs, { recursive: true }); writeFileSync(join(docs, 'caf\u00e9.md'), ''); await trial.brain.sync(join(docs, '..'), [], { after: 50 }); } await trial.look('read'); }, 'notes/cafe');
  expect(await cafe(true)).toEqual(['kept: notes/caf\u00e9 lost: should be revision 1']); expect(await cafe(false)).toEqual(['nothing invented: notes/cafe nobody saved this page']);
  await expect(listed('[{"slug":"notes/one"}]', trial => trial.look('read'))).rejects.toThrow(/list shows notes\/one, an agent hears that it isn't there, and get fails/);   // it stays in the list: a contradiction
});
test('a page of gbrain-next that is gone for a moment, and is back in the next list as it was, was lost all the same; and what was read of the other pages before that counts', async () => {
  const acknowledged = (trial: Trial, slug: string, rev: number) => trial.journal.answered(trial.journal.sent({ op: 'save', slug, rev }), 'ok'), text = (slug: string, rev: number) => body('1', slug, rev), one = { 'notes/one': text('notes/one', 1) };
  const twice = async (trial: Trial) => { await trial.look('read'); await trial.look('read again'); };
  expect(await listed('', async trial => { acknowledged(trial, 'notes/one', 1); await twice(trial); }, 'notes/one', { first: {}, back: one })).toEqual(['kept: notes/one lost: should be revision 1']);
  // The other page has its older text in that first reading, and the right one in the next.
  const other = 'notes/other', said = await listed('', async trial => { acknowledged(trial, 'notes/one', 1); acknowledged(trial, other, 2); acknowledged(trial, other, 3); await twice(trial); }, 'notes/one', { first: { [other]: text(other, 2) }, back: { ...one, [other]: text(other, 3) } });
  expect(said.sort()).toEqual(['kept: notes/one lost: should be revision 1', 'kept: notes/other is at revision 2: should be revision 3']);
});
test('a list shows that a deleted page is back, and not with which text: that is for the reading of the page to say', async () => {
  const work = async (trial: Trial) => { const { journal } = trial; for (const rev of [1, 2, null]) journal.answered(journal.sent({ op: 'x', slug: 'notes/one', rev }), 'ok'); await trial.look('read'); }, back = { 'notes/one': body('1', 'notes/one', 2) };
  const LISTED = "gone: notes/one is in the list again, which doesn't say with which text: should be gone"; expect(await listed('[]', work)).toEqual([LISTED]); expect(await listed('', work, 'notes/one', { first: back, back })).toEqual([LISTED, 'gone: notes/one came back at revision 2']);
  const refused = async (trial: Trial) => { trial.journal.answered(trial.journal.sent({ op: 'save', slug: 'notes/one', rev: 1 }), 'refused'); await trial.look('read'); }; expect(await listed('[]', refused)).toEqual(["kept: notes/one is in the list, which doesn't say with which text: should be absent"]);
});
test('a page that was listed after an import was stopped, and is gone a moment later, is a loss, though the next import brings it: the whole of `cut-short`', async () => {
  const said = await listed('[]', cutShort, ''); expect(said.length).toBe(1); expect(said[0]).toMatch(/^kept: \w+\/page-\d+ lost: should be revision \d+$/);
});
/** A gbrain-next that keeps its word. It does every deletion, but only says that it isn't done yet. It takes its time to answer, so that a kill falls on a request. */
const PENDING = `import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'; const [command] = process.argv.slice(2), file = process.env.HOME + '/all.json', all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}, none = '{"code":"not_found"}';
  if (command === 'list') console.log(JSON.stringify(Object.keys(all).map(slug => ({ slug }))));
  if (command === 'serve') for await (const line of console) {
    const { id, method, params } = JSON.parse(line); if (!id) continue; const { slug, body, query } = params.arguments ?? {}, tool = params.name; let text = '{}';
    if (tool === 'get_page') text = slug in all ? JSON.stringify({ body: all[slug], links: [], meta: { title: slug, page_type: 'note' } }) : none; if (tool === 'put_page') all[slug] = body; if (tool === 'delete_page') { delete all[slug]; text = '{"status":"write_pending"}'; }
    if (tool === 'search') text = JSON.stringify({ response: { hits: Object.entries(all).filter(([, text]) => text.includes(query)).map(([slug, snippet]) => ({ slug, snippet })) } }); writeFileSync(file + '.new', JSON.stringify(all)); renameSync(file + '.new', file); await Bun.sleep(10);
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? {} : { content: [{ type: 'text', text }], isError: text === none } }));
  }`;
/** `crash-test.ts` with one run of a case on a gbrain-next that is this program: what it said. */
const next = (code: string, name: string, ...more: string[]) => new Response(Bun.spawn([process.execPath, join(import.meta.dir, 'crash-test.ts'), '--engines', 'rust', '--gbrain-next', program(code), '--cases', name, '--seeds', '1', ...more], { stdout: 'pipe', stderr: 'inherit', env: { ...process.env, TMPDIR: folder } }).stdout).text();
test('a deletion that only a reading showed was never acknowledged, which is another thing than never done', async () => {
  expect(await next(PENDING, 'kill')).toMatch(/^ok    rust kill seed 1: \d+ requests, 0 refused, \d+ without an answer, [\d.]+ s; never acknowledged: delete$/m);
});
test('a run in which gbrain acknowledged no fact, or only a few changes, or finds nothing at the end, is not ok', async () => {
  const put = "if (tool === 'put_page')", [facts, saves, searches] = await Promise.all([next(PENDING.replace(put, `if (tool === 'remember') text = none; ${put}`), 'rewrite'), next(PENDING.replace(put, `if (tool === 'put_page' && !slug.includes('open-again')) text = none; else ${put}`), 'kill'), next(PENDING.replace('Object.entries(all).filter', '[].filter'), 'kill')]);
  expect(facts).toMatch(/^void {2}rust rewrite/m); expect(facts).toContain('nothing tested: gbrain never acknowledged a fact'); expect(saves).toMatch(/^void {2}rust kill/m); expect(saves).toMatch(/nothing tested: gbrain acknowledged only \d+ of \d+ changes/); expect(searches).toMatch(/^FAIL {2}rust kill/m); expect(searches).toMatch(/^ {8}found: \S+ a search for/m);
});
/**
 * A gbrain-next for several agents, with a file for each page. With seed 1 two of the three agents ask for `MEET` before anything else. The first one hears that it isn't there and saves it.
 * The other one waits for that save, so it reads that text, and changes the page. Then the first one hears that its save was refused. After that every program ends at its next question,
 * so nobody reads that page again.
 */
const MEET = NAMES[0]!, REFUSES = `import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'; import { join } from 'node:path'; const at = process.env.HOME, [first, saved, over] = ['first', 'saved', 'over'].map(name => join(at, name));
  let mine = false; const until = async done => { for (let i = 0; i < 4_000 && !done(); i++) await Bun.sleep(5); };
  const page = slug => join(at, 'pages', encodeURIComponent(slug)), text = slug => existsSync(page(slug)) ? readFileSync(page(slug), 'utf8') : undefined, none = '{"code":"not_found"}', no = '{"side_effects":"none"}'; mkdirSync(join(at, 'pages'), { recursive: true });
  if (process.argv[2] === 'list') console.log(JSON.stringify(readdirSync(join(at, 'pages')).map(name => ({ slug: decodeURIComponent(name) }))));
  if (process.argv[2] === 'serve') for await (const line of console) {
    const { id, method, params } = JSON.parse(line); if (!id) continue; await Bun.sleep(3); if (existsSync(over)) process.exit(1); const { slug, body } = params.arguments ?? {}, tool = params.name; let answer = '{}';
    if (tool === 'get_page') {
      if (slug === ${JSON.stringify(MEET)} && !mine) try { writeFileSync(first, '', { flag: 'wx' }); mine = true; } catch { await until(() => existsSync(saved)); }
      const now = text(slug); answer = now === undefined ? none : JSON.stringify({ body: now, links: [], meta: { title: slug, page_type: 'note' } });
    }
    if (tool === 'delete_page') rmSync(page(slug), { force: true });
    if (tool === 'put_page') {
      const file = at + '/' + process.pid, changed = () => text(slug) !== body; writeFileSync(file, body); renameSync(file, page(slug));
      if (mine && slug === ${JSON.stringify(MEET)}) { writeFileSync(saved, ''); await until(changed); if (changed()) { await Bun.sleep(100); writeFileSync(over, ''); answer = no; } }
    }
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? {} : { content: [{ type: 'text', text: answer }], isError: [none, no].includes(answer) } }));
  }`;
test('a save that another agent read and covered before it was refused is said, though the program ends before anybody reads that page again', async () => {
  const said = await next(REFUSES, 'three-writers'); expect(said).toMatch(/^BROKE rust three-writers seed 1: \d+ requests, 1 refused/m); expect(said).toMatch(/^ {8}kept: \S+ is (at revision \d+, which|there at revision \d+, though it) was refused/m);
});
/** A stand-in for a Postgres server: how it answers one CREATE DATABASE after another (yes, an error with this code, or it hangs up), and what it was asked. `drops`: how it answers every DROP. */
const server = (answers: (string | (() => Promise<string>))[], drops = 'yes') => {
  const asked: string[] = [], message = (type: string, body: string | Uint8Array) => { const bytes = Buffer.from(body), head = Buffer.alloc(5); head.write(type); head.writeInt32BE(bytes.length + 4, 1); return Buffer.concat([head, bytes]); };
  const ready = message('Z', 'I'), hello = Buffer.concat([message('R', new Uint8Array(4)), ready]);
  const listening = Bun.listen<{ greeted?: true }>({ hostname: '127.0.0.1', port: 0, socket: {
    open(socket) { socket.data = {}; },
    async data(socket, data) {
      if (!socket.data.greeted) { socket.data.greeted = true; socket.write(hello); return; }
      const text = data.toString().match(/(?:CREATE|DROP) DATABASE [^\0]*/)?.[0]; if (!text) return; asked.push(text.replace(/"[^"]+"/, 'it')); const next = text.startsWith('CREATE') ? answers.shift()! : drops, answer = typeof next === 'string' ? next : await next();
      if (answer === 'hangs up') socket.end(); else socket.write(Buffer.concat([answer === 'yes' ? message('C', 'OK\0') : message('E', `SERROR\0C${answer}\0Mno\0\0`), ready]));
    },
  } });
  return { asked, url: `postgres://127.0.0.1:${listening.port}/x?sslmode=disable`, stop: () => listening.stop(true) };
};
test('a database is only dropped when the server said that it made it', async () => {
  const CREATE = 'CREATE DATABASE it', DROP = 'DROP DATABASE IF EXISTS it WITH (FORCE)', run = async (...answers: string[]) => {
    const { asked, url, stop } = server(answers), database = new Database(url, 10); let said = '', left = ''; try { await database.create().catch(error => { said = error.message; }); await database.drop().catch(error => { left = error.message; }); } finally { stop(); } return { asked, said, left, name: database.name };
  };
  expect((await run('yes')).asked).toEqual([CREATE, DROP]); expect((await run('53300', 'yes')).asked).toEqual([CREATE, CREATE, DROP]);   // too many connections: it did nothing, so it is asked again
  expect((await run('42P04')).asked).toEqual([CREATE]);   // somebody else's
  const lost = await run('hangs up', '42P04'); expect(lost.asked).toEqual([CREATE]); expect(lost.said).toContain(`${lost.name}. If it is there, make sure that it comes from this run`);
  for (const code of ['40003', '08006']) { const unclear = await run(code, 'yes'); expect(unclear.asked).toEqual([CREATE]); expect(unclear.left).toContain(unclear.name); }   // completion unknown, connection failure
  const full = Array.from({ length: 14 }, () => '53300'), last = await run(...full, 'hangs up');   // the server makes it at the fifteenth attempt, the last one
  expect(last.asked).toEqual(Array.from({ length: 15 }, () => CREATE)); expect(last.said).toContain(`${last.name}. If it is there, make sure that it comes from this run`); expect(last.left).toContain(last.name);   // and clearing up says so once more
  const never = await run(...full, '53300'); expect(never.asked.length).toBe(15); expect(never.said).not.toContain(never.name); expect(never.left).toBe('');   // refused each time: nothing can be there
}, 60_000);
test('a database that the server doesn\'t drop is named', async () => {
  const { url, stop } = server(['yes'], '55006'), database = new Database(url, 10); try { await database.create(); await expect(database.drop()).rejects.toThrow(database.name); } finally { stop(); }
});
test("a database that was made is dropped also when the connection to the server can't be closed", async () => {
  const asked: string[] = [], sql = spyOn(Bun, 'SQL').mockImplementation((() => ({ unsafe: async (text: string) => { asked.push(text.split(' ')[0]!); return []; }, close: () => Promise.reject(new Error('it is gone')) })) as never);
  try { const database = new Database('postgres://127.0.0.1:1/x', 10); await database.create(); await database.drop(); } finally { sql.mockRestore(); } expect(asked).toEqual(['CREATE', 'DROP']);
});
test('planted faults that were all skipped are not called noticed', async () => {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, 'sabotage.ts'), '--checkout', folder, '--only', 'rust-drops-a-save'], { stdout: 'pipe', stderr: 'inherit' }); expect(await new Response(child.stdout).text()).toMatch(/^noticed: 0; missed: 0; skipped: 1$/m); expect(await child.exited).toBe(1);
});
/** `crash-test.ts` with one run of `kill` on a gbrain that is this program, in a temporary folder of its own. `first`: what is done before it starts. Returns what it said, and its folder. */
const broken = async (cli: string, more: readonly string[] = [], first = '') => {
  const at = join(folder, `broken-${++made}`), temporary = join(at, 'with a space'); for (const one of ['src', 'with a space']) mkdirSync(join(at, one), { recursive: true }); writeFileSync(join(at, 'src/cli.ts'), cli); writeFileSync(join(at, 'first.ts'), first);
  const child = Bun.spawn([process.execPath, '--preload', join(at, 'first.ts'), join(import.meta.dir, 'crash-test.ts'), '--cases', 'kill', '--seeds', '1', '--checkout', at, ...more], { stdout: 'pipe', stderr: 'inherit', env: { ...process.env, TMPDIR: temporary } });
  const said = await new Response(child.stdout).text(); return { said, root: join(temporary, readdirSync(temporary).find(name => name.startsWith('crash-test-')) ?? '') };
};
test.skipIf(process.getuid?.() === 0)('a folder that could not be cleared away is said also when the run broke before', async () => {
  // This gbrain fails at once, and leaves a folder that nobody but root may empty.
  const { said, root } = await broken("import { chmodSync, mkdirSync } from 'node:fs'; const at = process.env.HOME + '/closed'; mkdirSync(at + '/in', { recursive: true }); chmodSync(at, 0o500); process.exit(1);");
  chmodSync(join(root, '1/closed'), 0o700); expect(said).toMatch(/^BROKE pglite kill/m); expect(said).toMatch(/init failed/); expect(said).toContain(`couldn't clear up: ${join(root, '1')} `);
});
test.skipIf(process.getuid?.() === 0)('the report says `broke` also of a run in which all was well until it was cleared away', async () => {
  const report = join(folder, 'report.json'), closed = "import { chmodSync, mkdirSync } from 'node:fs'; const closed = process.env.HOME + '/closed'; mkdirSync(closed + '/in', { recursive: true }); chmodSync(closed, 0o500);\n";
  const said = await next(closed + PENDING, 'kill', '--report', report), [, root] = said.match(/^working in (.*?)(?:, and in databases .*)?$/m)!, [row] = JSON.parse(readFileSync(report, 'utf8')).rows; chmodSync(join(root!, '1/closed'), 0o700);
  const left = `couldn't clear up: ${join(root!, '1')} is still there: `; expect(row).toMatchObject({ findings: [], broke: expect.stringContaining(left), cleanupError: row.broke, left: [row.broke] }); expect(row.untested).toBeUndefined();
  expect(said).toMatch(/^BROKE rust kill/m); expect(said.split(left).length).toBe(2);   // it is printed once
});
test('a journal that can\'t be closed keeps nothing else from being cleared away', async () => {
  const { asked, url, stop } = server(['yes']); try {   // the disk only says now that it didn't take the last lines
    const { said, root } = await broken('', ['--engines', 'postgres', '--postgres', url], `const { Journal } = await import(${JSON.stringify(join(import.meta.dir, 'journal.ts'))}); Journal.prototype.close = () => { throw new Error('EIO: i/o error, close'); };`);
    expect(said).toMatch(/^BROKE postgres kill/m); expect(said).toMatch(/the program ended before it answered/); expect(said).toMatch(/^runs: 1; with something wrong: 1;/m);
    expect(said.match(/couldn't clear up: .*/g)).toEqual([expect.stringMatching(/the journal .*postgres-kill-1\.journal.*EIO/)]); expect(asked).toEqual(['CREATE DATABASE it', 'DROP DATABASE IF EXISTS it WITH (FORCE)']); expect(readdirSync(root)).toEqual(['postgres-kill-1.journal']);
  } finally { stop(); }
});
test('a database that nobody may drop is named also when the run is stopped with Ctrl-C', async () => {
  const at = join(folder, 'stopped'); mkdirSync(join(at, 'src'), { recursive: true }); writeFileSync(join(at, 'src/cli.ts'), '');
  const { url, stop } = server([async () => { child.kill('SIGINT'); await Bun.sleep(1_000); return 'hangs up'; }]);
  const child = Bun.spawn([process.execPath, join(import.meta.dir, 'crash-test.ts'), '--engines', 'postgres', '--cases', 'kill', '--seeds', '1', '--checkout', at, '--postgres', url], { stdout: 'pipe', stderr: 'pipe', env: { ...process.env, TMPDIR: folder } });
  const [errors, code] = await Promise.all([new Response(child.stderr).text(), child.exited]); stop();
  expect(code).toBe(130); expect(errors).toMatch(/nobody knows whether the server made the database crashtest_\w+_test\. If it is there, make sure that it comes from this run/);
});
