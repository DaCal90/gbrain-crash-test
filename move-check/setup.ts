// What has to be true before anything is tested: the input is the revision that was named, the packages are those of its lock file, and the engine is built from its own sources.
// Everything here works without a network. What is missing is named, never fetched.
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { differing, gitOf, linesOf } from './evidence.ts';
import type { Finding, Stage } from './kit/release-proof/proof.ts';

export const shaOf = (file: string): string => { const hash = new Bun.CryptoHasher('sha256'); hash.update(readFileSync(file)); return hash.digest('hex'); };
const sha = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex');
export interface Ran { code: number; out: string; err: string }
/** What runs now, each in a group of its own, so that stopping this tool stops all of it. */
const running = new Set<Bun.Subprocess>(); let ending = false, pieces = 0;
/** Until what the programs had said by now is in their logs. On a busy machine a line still waits in its pipe, and a loss in it would count as written after the stop. `last`: nothing new begins any more. One that never stops talking gets a second. */
export async function heard(last = false): Promise<void> { if (last) ending = true; for (let quiet = 0, i = 0; quiet < 3 && i < 100; i++) { const before = pieces; await Bun.sleep(10); quiet = pieces === before ? quiet + 1 : 0; } }
/** First asked, so that the verifier can clear away its brains and databases, and then not asked any more. */
export async function stopAll(): Promise<void> {
  ending = true; const groups = [...running].map(({ pid }) => pid), signal = (name: 'SIGTERM' | 'SIGKILL' | 0) => groups.filter(pid => { try { return process.kill(-pid, name); } catch { return false; /* it has ended */ } });
  signal('SIGTERM'); for (let i = 0; i < 200 && signal(0).length; i++) await Bun.sleep(100); signal('SIGKILL');
}
/** The programs of this run that are still there after that: a check that was killed before it could end what it had started, or an engine that waits for the next command. Each has its HOME or its TMPDIR below `folder`, and nobody else's has. */
export async function endBelow(folder: string): Promise<void> {
  const below = /(?:^|[\0\s])(?:HOME|TMPDIR)=([^\0\s]*)/g, isOurs = (text: string) => [...text.matchAll(below)].some(([, at]) => `${at}/`.startsWith(`${folder}/`));
  const all = (): number[] => existsSync('/proc/self/environ') ? readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(name => { try { return isOurs(readFileSync(`/proc/${name}/environ`, 'utf8')) ? [Number(name)] : []; } catch { return []; /* it has ended, or it is somebody else's */ } })
    : Bun.spawnSync(['ps', '-axwwE', '-o', 'pid=,command=']).stdout.toString().split('\n').flatMap(line => isOurs(line) ? [parseInt(line)] : []);
  for (let i = 0; i < 50; i++) { const left = all().filter(pid => pid !== process.pid); if (!left.length) return; for (const pid of left) try { process.kill(pid, 'SIGKILL'); } catch { /* it has ended */ } await Bun.sleep(100); }
}
/** The databases of this run that are still there, because the program that made them was killed. `number` is in the name of each and in no other run's. Gives those that the server didn't drop. */
export async function dropOwn(server: string, number: string): Promise<string[]> {
  const db = new Bun.SQL(server, { max: 1, connectionTimeout: 10, database: decodeURIComponent(new URL(server).pathname.slice(1)) || 'postgres' }), mine = `crashtest\\_${number}\\_%`, there = async () => (await db`SELECT datname FROM pg_database WHERE datname LIKE ${mine}` as { datname: string }[]).map(({ datname }) => datname);
  try {
    // The server goes on making a database when the program that asked for it is gone.
    for (let i = 0; i < 40 && (await db`SELECT 1 FROM pg_stat_activity WHERE state = 'active' AND query LIKE ${`CREATE DATABASE "${mine}`}`).length; i++) await Bun.sleep(250);
    for (const name of await there()) await db.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); return await there();
  } finally { await db.close(); }
}
/** A program, to its end. Its two outputs go to a file as well when `log` is given, as they come: a stop, also a kill -9, leaves what there was until then. */
export async function run(command: readonly string[], options: { cwd?: string; env?: Record<string, string | undefined>; log?: string } = {}): Promise<Ran> {
  let child; try { child = Bun.spawn([...command], { cwd: options.cwd, env: { ...process.env, ...options.env }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', detached: true }); } catch (error) { return { code: 127, out: '', err: (error as Error).message }; }
  let log = options.log; const note = (what: string | Uint8Array): void => { if (log) try { appendFileSync(log, what); } catch (error) { console.error(`the log ${log} ends here: ${(error as Error).message}`); log = undefined; } };
  const all = async (stream: ReadableStream<Uint8Array>): Promise<string> => { const parts: Uint8Array[] = []; for await (const part of stream) { parts.push(part); note(part); pieces++; } return Buffer.concat(parts).toString('utf8'); };
  if (log) rmSync(log, { force: true }); note(`$ ${command.join(' ')}\n`); running.add(child); const [out, err, code] = await Promise.all([all(child.stdout), all(child.stderr), child.exited]); running.delete(child); note(`\n${ending ? 'stopped' : `exit ${code}`}\n`); if (ending) return new Promise(() => {});   /* After an interrupt only the shutdown handler continues. */ return { code, out, err };
}
/** The setup stops here. `todo` is what somebody does about it. */
export class Stop extends Error { constructor(message: string, readonly todo: string, readonly findings: Finding[] = [], readonly evidence: Record<string, unknown> = {}) { super(message); } }
export const stopped = (stage: string, error: unknown): Stage => /ENOSPC|No space left/.test(String((error as Error).message)) ? { stage, status: 'blocked', why: 'the disk is full', evidence: { do: 'Make room, about 2 GB, and run the same command again' } } : error instanceof Stop ? { stage, status: 'blocked', why: error.message, findings: error.findings, evidence: { ...error.evidence, do: error.todo } } : { stage, status: 'blocked', why: String((error as Error).stack ?? error).slice(0, 900), evidence: { do: 'This tool broke here. Say so to whoever keeps it' } };

export const FULL = /^[0-9a-f]{40}$/;
/** The files of a folder, by name, without what isn't part of a commit. */
export function filesOf(root: string, under: readonly string[] = ['.']): string[] {
  const all: string[] = [], walk = (at: string): void => { for (const one of readdirSync(at, { withFileTypes: true })) { const path = join(at, one.name); if (one.name === '.DS_Store') continue; if (one.isDirectory()) walk(path); else if (one.isFile()) all.push(relative(root, path)); } };   // macOS puts a .DS_Store into folders by itself
  for (const one of under) { const path = join(root, one); if (!existsSync(path)) continue; if (lstatSync(path).isDirectory()) walk(path); else all.push(one); } return all.sort();
}
/** `sha256sum`'s own lines, so that anybody can check them with `sha256sum -c`. */
export const listed = (root: string, names: readonly string[]): string => names.map(name => `${shaOf(join(root, name))}  ${name}\n`).join('');

/** The verifier that is in use, byte for byte. */
export function kitIsWhole(kit: string, list: string): Stage {
  const wrong: Finding[] = [], lines = readFileSync(list, 'utf8').trim().split('\n');
  for (const line of lines) { const [hash, name] = [line.slice(0, 64), line.slice(66)], path = join(kit, name); if (!existsSync(path)) wrong.push({ kind: 'missing', name, what: 'the verifier has this file' }); else if (shaOf(path) !== hash) wrong.push({ kind: 'changed', name, what: 'it isn\'t the file that was checked' }); }
  if (wrong.length) throw new Stop(`${wrong.length} of ${lines.length} files of the verifier aren't the ones that were checked`, 'Unpack this tool again', wrong); return { stage: '', status: 'verified', evidence: { files: lines.length, list_sha256: shaOf(list) } };
}

/** The checkout that a folder is in. Anything else stays what it is. */
export async function rootOf(input: string): Promise<string> {
  if (!existsSync(input) || !statSync(input).isDirectory()) return input; const up = await run(['git', '-C', input, 'rev-parse', '--show-cdup']); if (up.code !== 0 || !up.out.trim()) return input;
  const top = await run(['git', '-C', input, 'rev-parse', '--show-toplevel']); return top.code === 0 && top.out.trim() ? top.out.replace(/\n$/, '') : input;
}
/** The commit that a checkout is at, or that an archive is of. */
export async function commitOf(input: string): Promise<string | undefined> {
  if (!existsSync(input)) return undefined; const { out } = statSync(input).isDirectory() ? await run(['git', '-C', input, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}']) : await run(['bash', '-c', 'gzip -dcf -- "$1" 2> /dev/null | git get-tar-commit-id', '_', input]);
  return FULL.test(out.trim()) ? out.trim() : undefined;
}

/**
 * The input, unpacked, and the whole name of its commit. An archive that `git archive` made says itself which commit it is of. A folder is a Git checkout: what is committed there goes
 * the same way, so changes that aren't committed can't slip in and the folder itself isn't touched.
 */
export async function unpack(input: string, revision: string, out: string): Promise<{ tree: string; revision: string; stage: Stage }> {
  const from = resolve(input), tree = join(out, 'tree'), tar = join(out, 'input.tar'); if (!existsSync(from)) throw new Stop(`${input} isn't there`, 'Give an archive or a checkout with --input');
  const list = join(out, 'tree.sha256'), unpacked = join(out, 'unpacked.json'), OTHER = 'Give a new folder with --out. This one keeps what it has'; const isFolder = statSync(from).isDirectory(), archive = isFolder ? tar : from, evidence: Record<string, unknown> = { input: basename(from), kind: isFolder ? 'checkout' : 'archive' };
  if (isFolder) {
    const at = await run(['git', '-C', from, 'rev-parse', '--verify', '--quiet', `${revision}^{commit}`]); if (at.code !== 0) throw new Stop(`${input} has no commit ${revision}${at.err ? `: ${at.err.trim().slice(0, 200)}` : ''}`, 'Fetch that commit into the checkout first, or give an archive of it');
    if (!existsSync(tree)) { const made = await run(['git', '--no-replace-objects', '-c', 'core.autocrlf=false', '-C', from, 'archive', '--format=tar', '-o', tar, at.out.trim()]); if (made.code !== 0) throw new Stop(`git archive: ${made.err.trim().slice(0, 300)}`, 'Give an archive of the revision instead'); }
  } else {
    evidence.sha256 = shaOf(from); if (existsSync(tree) && existsSync(unpacked)) { const was = JSON.parse(readFileSync(unpacked, 'utf8')) as { sha256?: string }; if (was.sha256 !== evidence.sha256) throw new Stop(`${basename(from)} isn't the file that was unpacked here`, OTHER, [{ kind: 'changed', name: basename(from), what: `sha256 ${evidence.sha256}, and what was unpacked had ${was.sha256 ?? 'none'}` }], evidence); } const beside = `${from}.sha256`; if (existsSync(beside)) { const says = readFileSync(beside, 'utf8').trim().slice(0, 64); if (says !== evidence.sha256) throw new Stop(`${basename(from)} isn't the file that ${basename(beside)} names`, 'Get the archive again', [{ kind: 'changed', name: basename(from), what: `sha256 ${evidence.sha256}, and it should be ${says}` }], evidence); evidence.checked_against = basename(beside); }
  }
  // A finished tree says which commit it is, so a run that goes on doesn't need the archive's word again.
  const said = existsSync(archive) ? (await run(['bash', '-c', 'gzip -dcf -- "$1" 2> /dev/null | git get-tar-commit-id', '_', archive])).out.trim() : existsSync(join(out, 'revision')) ? readFileSync(join(out, 'revision'), 'utf8').trim() : '';
  if (!FULL.test(said)) throw new Stop(`${basename(from)} doesn't say which commit it is of`, `Make it with: git archive --format=tar.gz -o gbrain.tgz ${revision}`, [], evidence);
  if (!said.startsWith(revision)) throw new Stop(`${basename(from)} is commit ${said}, not ${revision}`, `Give the archive of ${revision}, or --revision ${said.slice(0, 12)}`, [], { ...evidence, revision: said });
  if (!existsSync(tree)) {
    const part = `${tree}.part`; rmSync(part, { recursive: true, force: true }); mkdirSync(part); const got = await run(['tar', '-xf', archive, '-C', part]); if (got.code !== 0) throw new Stop(`the archive can't be unpacked: ${got.err.trim().slice(-300)}`, 'Get the archive again, and look whether the disk is full', [], evidence);
    // tar takes an archive that ends between two files for a whole one. A whole one ends in zeros.
    const end = await run(['bash', '-c', 'gzip -dcf -- "$1" 2> /dev/null | tail -c 1024 | tr -d "\\000" | wc -c', '_', archive]); if (end.out.trim() !== '0') throw new Stop(`${basename(from)} breaks off before its end`, 'Get the archive again', [], evidence);
    // Some archives have one folder around everything.
    const inside = readdirSync(part), root = existsSync(join(part, 'src/cli.ts')) ? part : inside.length === 1 && existsSync(join(part, inside[0]!, 'src/cli.ts')) ? join(part, inside[0]!) : undefined; if (!root) throw new Stop(`${basename(from)} has no src/cli.ts, so it isn't gbrain`, 'Give an archive of the whole repository', [], evidence);
    writeFileSync(list, `${linesOf(root).join('\n')}\n`); writeFileSync(unpacked, `${JSON.stringify({ revision: said, ...evidence })}\n`); renameSync(root, tree); rmSync(part, { recursive: true, force: true });
  } else {
    // The engine and the packages of this folder are used again, and nobody watched it meanwhile.
    if (!existsSync(list)) throw new Stop(`nobody can say whether ${tree} is still what was unpacked: it has no list`, OTHER, [], evidence);
    const other = differing(readFileSync(list, 'utf8').trimEnd().split('\n'), linesOf(tree, ['node_modules'])); if (other.length) throw new Stop(`${other.length} files in ${tree} aren't what was unpacked`, OTHER, other.slice(0, 20), evidence);
  }
  // The name of a commit is only a word in an archive: somebody can change a file and leave the name. Git's number of the content can't be left. A checkout is asked for it here, file by file. For an archive it goes into the result, and whoever has a clone can ask that.
  const has = gitOf(tree, ['node_modules']); evidence.git_tree = has.tree;
  if (isFolder) {
    const asked = await run(['git', '--no-replace-objects', '-C', from, 'ls-tree', '-r', '-z', '--full-tree', said]); if (asked.code !== 0) throw new Stop(`Git doesn't say what is in ${said}: ${asked.err.trim().slice(0, 300)}`, 'Look with `git fsck` whether the checkout is whole', [], evidence);
    const its = new Map(asked.out.split('\0').flatMap(line => { const [, mode, number, name] = line.match(/^(\d+) \w+ (\w+)\t(.*)$/s) ?? []; return name && mode !== '160000' ? [[name, `${mode} ${number}`] as const] : []; }));   // 160000 is another repository, and git archive leaves it out
    const other = [...new Set([...its.keys(), ...has.files.keys()])].sort().filter(name => its.get(name) !== has.files.get(name)).map((name): Finding => ({ kind: !has.files.has(name) ? 'missing' : its.has(name) ? 'changed' : 'added', name, what: `not as the commit has it` }));
    if (other.length) throw new Stop(`${other.length} files that Git handed out aren't those of commit ${said.slice(0, 12)}`, 'Look for export-ignore, export-subst or a filter in .git/info/attributes and in the settings of Git, or run this in a new clone', other.slice(0, 20), evidence);
  }
  evidence.files = readFileSync(list, 'utf8').trimEnd().split('\n').length; evidence.files_sha256 = shaOf(list); evidence.file = '../tree.sha256';
  rmSync(tar, { force: true }); writeFileSync(join(out, 'revision'), `${said}\n`); return { tree, revision: said, stage: { stage: '', status: 'verified', evidence: { ...evidence, revision: said } } };
}

export interface Package { path: string; name: string; version: string; integrity?: string; /** It says for which systems it is, so it may be absent on this one. */ elsewhere: boolean; /** Only the tests or the type check need it, not gbrain itself. A package of types has nothing that runs, whoever asks for it. */ dev: boolean }
type Needs = Partial<Record<'dependencies' | 'optionalDependencies' | 'peerDependencies', Record<string, string>>>;
/** The packages that gbrain itself needs, by their key in the lock file: from its own dependencies on, each found the way Node looks for it, from the inside out. */
function needed(all: Record<string, unknown[]>, roots: readonly Needs[]): Set<string> {
  const seen = new Set<string>(), from = (key: string, needs: Needs): void => {
    for (const name of Object.keys({ ...needs.dependencies, ...needs.optionalDependencies, ...needs.peerDependencies })) {
      let at = key, found: string | undefined; for (;;) { const one = at ? `${at}/${name}` : name; if (all[one]) { found = one; break; } if (!at) break; at = at.includes('/') ? at.slice(0, at.lastIndexOf('/')) : ''; }
      if (found && !seen.has(found)) { seen.add(found); from(found, (all[found]!.find(one => typeof one === 'object' && one !== null) ?? {}) as Needs); }
    }
  }; for (const one of roots) from('', { dependencies: one.dependencies, optionalDependencies: one.optionalDependencies }); return seen;
}
/** Every package that a bun.lock puts below node_modules. */
export function packagesOf(lock: string): Package[] {
  const { packages: all, workspaces = {} } = Bun.JSONC.parse(lock) as { packages: Record<string, unknown[]>; workspaces?: Record<string, Needs> }, need = needed(all, Object.values(workspaces));
  return Object.entries(all).flatMap(([key, entry]) => {
    const spec = String(entry[0]), at = spec.indexOf('@', 1), name = spec.slice(0, at), from = spec.slice(at + 1), version = /^\d/.test(from) ? from : from.match(/(\d+\.\d+\.\d+[\w.+-]*?)\.tgz$/)?.[1]; if (!version) return [];
    const parts: string[] = []; for (const part of key.split('/')) if (parts.at(-1)?.startsWith('@') && !parts.at(-1)!.includes('/')) parts[parts.length - 1] += `/${part}`; else parts.push(part);
    const about = entry.find(one => typeof one === 'object' && one !== null) as { os?: unknown; cpu?: unknown } | undefined, last = entry.at(-1);
    return [{ path: join('node_modules', ...parts.flatMap((part, i) => i ? ['node_modules', part] : [part])), name, version, ...(typeof last === 'string' && last.startsWith('sha512-') ? { integrity: last } : {}), elsewhere: Boolean(about?.os || about?.cpu), dev: !need.has(key) || name.startsWith('@types/') }];
  });
}
/** Which installed packages aren't those of the lock file. `modules` is a node_modules folder. */
export function wrongPackages(lock: string, modules: string): (Package & { has?: string })[] {
  return packagesOf(lock).flatMap(one => { let has: string | undefined; try { has = (JSON.parse(readFileSync(join(modules, one.path.slice('node_modules/'.length), 'package.json'), 'utf8')) as { version: string }).version; } catch { /* it isn't there */ } return has === one.version || (has === undefined && one.elsewhere) ? [] : [{ ...one, has }]; });
}
/** What `bun install` would put there, from folders that are here already: a node_modules of a revision nearby, and the packed packages that differ. Each has to have the digest of the lock file. */
export async function packages(tree: string, modules: string | undefined, packed: string | undefined, out: string): Promise<Stage> {
  const there = join(tree, 'node_modules'), lock = readFileSync(join(tree, 'bun.lock'), 'utf8'), todo = `Run \`bun install --frozen-lockfile\` in a checkout of this revision, and run this there`;
  // A link to a folder that is gone, or packages that weren't the right ones the last time: they are ours, and are put there again. The folder that a link names stays as it is.
  if (!existsSync(there) || (modules && wrongPackages(lock, there).some(({ dev }) => !dev))) {
    rmSync(there, { recursive: true, force: true }); if (!modules) throw new Stop('there are no packages', todo); const from = resolve(modules); if (!existsSync(from)) throw new Stop(`${modules} isn't there`, todo); const wrong = wrongPackages(lock, from);
    const file = ({ name, version }: Package) => packed && join(resolve(packed), `${name.replace('@', '').replace('/', '-')}-${version}.tgz`), here = wrong.filter(one => { const path = file(one); return path && existsSync(path); });
    if (!here.length && basename(realpathSync(from)) === 'node_modules') symlinkSync(from, there); else {
      const part = join(out, 'node_modules.part'); rmSync(part, { recursive: true, force: true }); cpSync(from, part, { recursive: true, verbatimSymlinks: true });
      for (const one of here) {
        const path = file(one)!, digest = `sha512-${new Bun.CryptoHasher('sha512').update(readFileSync(path)).digest('base64')}`; if (one.integrity !== digest) throw new Stop(`${basename(path)} isn't the package that bun.lock names`, 'Get that package again', [{ kind: 'changed', name: one.name, what: one.integrity ? 'its sha512 is another one' : 'bun.lock has no digest for it' }]);
        const to = join(part, one.path.replace(/^node_modules\//, '')); rmSync(to, { recursive: true, force: true }); mkdirSync(to, { recursive: true }); const got = await run(['tar', '-xzf', path, '-C', to, '--strip-components=1']); if (got.code !== 0) throw new Stop(`${basename(path)} can't be unpacked: ${got.err.trim().slice(-200)}`, 'Get that package again');
      }
      renameSync(part, there);
    }
  }
  const all = packagesOf(lock), every = wrongPackages(lock, there), wrong = every.filter(({ dev }) => !dev), only = every.filter(({ dev }) => dev).map(({ name, version, has }) => `${name} ${has ?? 'missing'} instead of ${version}`), findings = wrong.map(({ name, version, has }): Finding => ({ kind: 'package', name, what: has ? `${has} instead of ${version}` : `${version} isn't there` }));
  // The run goes on with them: a fault that shows is still a fault. But nothing is proven then about the program that people get.
  return { stage: '', status: wrong.length ? 'blocked' : 'verified', ...(wrong.length ? { why: `${wrong.length} of the packages that gbrain needs aren't those of bun.lock, so this isn't quite the program that people get` } : {}), findings, evidence: { installed_sha256: sha(`${sha(lock)}\n${every.map(({ path, has }) => `${path} ${has ?? 'missing'}`).join('\n')}`), packages: all.length, gbrain_needs: all.filter(({ dev }) => !dev).length, lock_sha256: sha(lock), ...(only.length ? { differ_and_only_tests_need_them: only } : {}), ...(wrong.length ? { do: todo, goes_on: true } : {}) } };
}

const RUST = 'rust-next/stage1-integrated', DEFAULT = `cargo build --release --locked --manifest-path ${RUST}/Cargo.toml -p gbrain-query --bin gbrain-engine`;
export interface Engine { engine: string; rows: string; stage: Stage }
/**
 * Rust writes the folder of its crates into a program, so one commit gave another engine wherever CARGO_HOME had another path, and a result from a second machine couldn't be put beside this one.
 * Under one name for that folder the engine is the same. It goes in through a wrapper, because RUSTFLAGS would take the place of flags that somebody has in a config of Cargo.
 */
export const CRATES = '/crates';
function oneName(tree: string, temporary: string): Record<string, string> {
  const wrapper = join(temporary, 'rustc-wrapper'), home = resolve(tree, process.env.CARGO_HOME || join(process.env.HOME || homedir(), '.cargo'));
  writeFileSync(wrapper, `#!/bin/sh\nexec \${MOVE_CHECK_WRAPPER:+"$MOVE_CHECK_WRAPPER"} "$@" --remap-path-prefix="$MOVE_CHECK_CRATES=${CRATES}"\n`, { mode: 0o755 });
  return { RUSTC_WRAPPER: wrapper, MOVE_CHECK_CRATES: join(home, 'registry/src'), MOVE_CHECK_WRAPPER: process.env.RUSTC_WRAPPER ?? '' };
}
/** Both programs from this tree's own Rust sources, with the command that its documentation gives. The digest of the sources is taken before and after, so nothing can change on the way. */
export async function build(tree: string, kit: string, out: string, temporary: string): Promise<Engine> {
  const at = join(out, 'engine'), engine = join(at, 'gbrain-engine'), rows = join(at, 'engine-rows'), note = join(at, 'built.json'), sources = () => sha(listed(tree, filesOf(tree, [RUST]))), before = sources();
  const as = (built: Record<string, string>): Engine => ({ engine, rows, stage: { stage: '', status: 'verified', evidence: { ...built, engine_sha256: built.gbrain_engine_sha256, file: '../engine/built.json' } } });
  if (existsSync(note)) { const built = JSON.parse(readFileSync(note, 'utf8')) as Record<string, string>; if (built.rust_sources_sha256 === before && existsSync(engine) && existsSync(rows) && shaOf(engine) === built.gbrain_engine_sha256 && shaOf(rows) === built.engine_rows_sha256) return as(built); }
  const cargo = await run(['cargo', '--version'], { cwd: join(tree, RUST) }), rustc = await run(['rustc', '--version'], { cwd: join(tree, RUST) }); if (cargo.code !== 0 || rustc.code !== 0) throw new Stop(`cargo doesn't run: ${(cargo.err || rustc.err).trim().slice(0, 300)}`, `Put the Rust toolchain that ${RUST}/rust-toolchain.toml names on the PATH`);
  rmSync(at, { recursive: true, force: true }); mkdirSync(at); const docs = join(tree, 'docs/reference/engines-internals.md'), command = (existsSync(docs) ? readFileSync(docs, 'utf8').match(/^cargo build .* --bin gbrain-engine$/m)?.[0] : undefined) ?? DEFAULT, target = join(temporary, 'target'), env = { CARGO_TARGET_DIR: target, CARGO_TERM_COLOR: 'never', ...oneName(tree, temporary) };
  const fail = (what: string, ran: Ran, log: string): never => { throw new Stop(`${what} doesn't build: ${ran.err.trim().split('\n').filter(line => /^error|No space/.test(line)).slice(0, 3).join(' | ').slice(0, 500) || ran.err.trim().slice(-300)}`, `See ${relative(out, log)}. Without a network, the crates of its Cargo.lock have to be in CARGO_HOME`); };
  const log = join(at, 'build.log'), made = await run(command.split(' '), { cwd: tree, env, log }); if (made.code !== 0) fail('gbrain-engine', made, log);
  // The kit's own reader of the Rust store, against the crates of this very revision.
  const reader = join(temporary, 'reader'); rmSync(reader, { recursive: true, force: true }); cpSync(join(kit, 'checks/parity/exporters/engine-rows'), reader, { recursive: true });
  writeFileSync(join(reader, 'Cargo.toml'), readFileSync(join(reader, 'template.toml'), 'utf8').replaceAll('@CRATES@', join(tree, RUST, 'crates'))); cpSync(join(tree, RUST, 'Cargo.lock'), join(reader, 'Cargo.lock'));
  const log2 = join(at, 'build-rows.log'), read = await run(['cargo', 'build', '--release'], { cwd: reader, env, log: log2 }); if (read.code !== 0) fail('the reader of the Rust store', read, log2);
  if (sources() !== before) throw new Stop('the Rust sources changed during the build', 'Leave the folder of the result alone while this runs');
  for (const [name, to] of [['gbrain-engine', engine], ['engine-rows', rows]] as const) cpSync(join(target, 'release', name), to); rmSync(target, { recursive: true, force: true });
  const built = { command, crates_are_called: CRATES, rust_sources_sha256: before, gbrain_engine_sha256: shaOf(engine), engine_rows_sha256: shaOf(rows), rustc: rustc.out.trim() }; writeFileSync(note, `${JSON.stringify(built, null, 1)}\n`); return as(built);
}
/** The list that ties a tree without Git to its commit, as release-proof.ts --files wants it. */
export function listOf(tree: string, revision: string, out: string): string {
  const file = join(out, `${revision.slice(0, 12)}.files.sha256`), names = filesOf(tree, ['VERSION', 'bun.lock', 'package.json', 'src', RUST]); writeFileSync(file, `# revision ${revision}\n${listed(tree, names)}`); return file;
}
