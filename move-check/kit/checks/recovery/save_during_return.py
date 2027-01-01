#!/usr/bin/env python3
"""One question: a save that begins while `gbrain engine back` runs, and that GBrain acknowledges. Where is it afterwards?

    python3 -I save_during_return.py --checkout GBRAIN --engine GBRAIN_ENGINE --out result.json [--times 5] [--most 12]

Each time a new PGLite brain (or a Postgres one, --postgres-env) in a temporary folder, one page moved over and back. Two people save, each one page after the other, from the start of `engine back` until it has ended.
So does an agent, through one `gbrain serve` that it had before, and it saves once more when all is over. A save that was refused is sent once more then, too.
The engine runs through between.py, which notes when each of its processes began and ended, and what it said. A loss needs one that began before the way back ended and got the brain afterwards, so the last
line of the way back waits there until a save's engine is in the middle of its own wait.
--most: goes on after --times returns until a save was lost or an engine had waited so in three returns, up to that many.
The texts are guides of the made-up company. Every answer is kept whole. Afterwards each page is asked for in the old brain, and looked for in the Git repositories that the Rust engine
left in its folder.
"""
import argparse, json, os, re, select, shutil, subprocess, sys, tempfile, threading, time, uuid
from pathlib import Path
ap = argparse.ArgumentParser(); ap.add_argument('--checkout', required=True); ap.add_argument('--engine', required=True); ap.add_argument('--out', required=True); ap.add_argument('--times', type=int, default=5); ap.add_argument('--most', type=int, default=0); ap.add_argument('--people', type=int, default=2); ap.add_argument('--keep-listing', action='store_true'); ap.add_argument('--postgres-env', help='the old brain is a Postgres one: the environment variable with the address of a server where databases may be made')
o = ap.parse_args(); tree, engine = Path(o.checkout).resolve(), Path(o.engine).resolve()
texts = Path(__file__).resolve().parents[2] / 'release-proof/fixture/before/docs/guides'
docs = [p for p in sorted(texts.rglob('*.md')) if 500 < p.stat().st_size < 20_000]
if len(docs) < 12: sys.exit(f'{len(docs)} texts of 500 to 20,000 bytes in {texts}, and 12 are needed')
sys.dont_write_bytecode = True; sys.path.insert(0, str(Path(__file__).resolve().parent)); from between import PEOPLE, engines_of, held_of, put_between; from waited import is_enough, said_of, same_text, waited
class Agent:
    """One `gbrain serve`, spoken to over stdio."""
    def __init__(self, env):
        self.p = subprocess.Popen(['bun', '--no-env-file', 'src/cli.ts', 'serve'], cwd=tree, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL); self.n, self.text = 0, b''
        self.ask('initialize', {'protocolVersion': '2025-03-26', 'capabilities': {}, 'clientInfo': {'name': 'codex', 'version': '1'}})
    def ask(self, method, params, most=120):
        self.n += 1; self.p.stdin.write((json.dumps({'jsonrpc': '2.0', 'id': self.n, 'method': method, 'params': params}) + '\n').encode()); self.p.stdin.flush(); until = time.time() + most
        while time.time() < until:
            while b'\n' in self.text:
                line, self.text = self.text.split(b'\n', 1); said = json.loads(line)
                if said.get('id') == self.n: return said
            if select.select([self.p.stdout], [], [], 1)[0]:
                part = os.read(self.p.stdout.fileno(), 1 << 16)
                if not part: break
                self.text += part
        return {'error': {'message': "it isn't known whether: gbrain serve said nothing"}}
    def save(self, page, text, request):
        said = self.ask('tools/call', {'name': 'put_page', 'arguments': {'slug': page, 'content': text, 'request_id': request}}); r = said.get('result') or {}; ok = 'result' in said and not r.get('isError'); words = ''.join(c.get('text', '') for c in r.get('content', [])) or json.dumps(said.get('error')); return ok, words
    def end(self):
        self.p.stdin.close()
        try: self.p.wait(20)
        except subprocess.TimeoutExpired: self.p.kill(); self.p.wait()
rounds = []
server = os.environ[o.postgres_env] if o.postgres_env else None
def sql(text):
    from urllib.parse import unquote, urlsplit
    u = urlsplit(server); pg = {k: v for k, v in os.environ.items() if not k.startswith('PG')} | {'PGDATABASE': unquote(u.path[1:]) or 'postgres'} | {k: unquote(str(v)) for k, v in (('PGHOST', u.hostname), ('PGPORT', u.port), ('PGUSER', u.username), ('PGPASSWORD', u.password)) if v}
    ran = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', text], env=pg, capture_output=True, text=True)
    if ran.returncode: sys.exit('psql: ' + ran.stderr.strip()[:300])
def address(name):
    from urllib.parse import urlsplit, urlunsplit
    return urlunsplit(urlsplit(server)._replace(path='/' + name))
def keep():
    """After each return, whole: what the first ones showed is there when a later one breaks off or somebody stops this."""
    part = Path(f'{o.out}.part'); part.write_text(json.dumps({'old_brain': 'postgres' if server else 'pglite', 'version': (tree / 'VERSION').read_text().strip(), 'rounds': rounds}, indent=1) + '\n'); part.replace(o.out)
Path(o.out).unlink(missing_ok=True)   # an older one isn't about this run
for n in range(max(o.times, o.most)):
    if is_enough(rounds, o.times): break
    home = Path(tempfile.mkdtemp(prefix='r-'))   # short: GBrain's socket is below it, and a socket's path has 103 bytes at most
    (home / 'tmp').mkdir(); T0 = time.monotonic(); now = lambda: round(time.monotonic() - T0, 3)
    env = {'PATH': os.environ['PATH'], 'HOME': str(home), 'GBRAIN_HOME': str(home), 'TMPDIR': str(home / 'tmp'), 'TZ': 'UTC', 'NO_COLOR': '1', 'GBRAIN_SEARCH_ARMS': 'keyword', 'GBRAIN_RUST_NEXT_BIN': str(put_between(home, engine)), **({'BUN_RUNTIME_TRANSPILER_CACHE_PATH': C} if (C := os.environ.get('BUN_RUNTIME_TRANSPILER_CACHE_PATH')) else {})}
    def gbrain(*args, text=None):
        began = now(); p = subprocess.run(['bun', '--no-env-file', 'src/cli.ts', *args], cwd=tree, env=env, input=text, capture_output=True, text=True)
        return {'began': began, 'ended': now(), 'exit': p.returncode, 'out': p.stdout.replace(str(home), 'HOME').replace(str(engine), 'GBRAIN_ENGINE'), 'err': p.stderr.replace(str(home), 'HOME').replace(str(engine), 'GBRAIN_ENGINE')}
    must = lambda r: r if r['exit'] == 0 else sys.exit(r['out'][-800:] + r['err'][-800:])
    base = f"crashtest_{os.environ.get('MOVE_CHECK_NUMBER', 'alone')}_during_{os.getpid()}_{n}_test"
    if server: sql(f'CREATE DATABASE "{base}"')
    must(gbrain('init', *(['--url', address(base)] if server else ['--pglite']), '--no-embedding', '--non-interactive')); must(gbrain('put', 'guides/first', '--force', '--json', text=docs[0].read_text()))
    move = gbrain('engine', 'move', '--to', str(home / 'rust'), '--leave-out', 'proposals')
    if move['exit'] != 0:
        # Then there is no return to look at. It is counted apart, and is neither good nor bad for the question here.
        why = (move['out'] + move['err']).strip()[-400:]; rounds.append({'round': n + 1, 'not_tested': why, 'move_exit': move['exit'], 'saves': [], 'acknowledged_and_not_there': []}); keep(); print(f'round {n + 1}: not tested, the move ended with {move["exit"]}: {why[-200:]!r}', flush=True)
        subprocess.run([str(engine), 'stop', str(home / 'rust')], capture_output=True); shutil.rmtree(home, ignore_errors=True); server and sql(f'DROP DATABASE IF EXISTS "{base}" WITH (FORCE)'); continue
    must(gbrain('put', 'guides/on-rust', '--force', '--json', text=docs[1].read_text()))
    agent = Agent(env); first = agent.save('guides/agent-before', docs[2].read_text(), str(uuid.uuid4()))
    if not first[0]: sys.exit(f'the agent could not save before the way back: {first[1][-600:]}')
    saves, over = [], threading.Event(); T0 = time.monotonic(); hide = lambda s: s.replace(str(home), 'HOME').replace(str(engine), 'GBRAIN_ENGINE')
    text_of = lambda s: docs[(2 + s['number']) % len(docs)].read_text()
    def send(s, through):
        if s['by'] != 'an agent': got = gbrain('put', s['page'], '--force', '--json', '--request-id', s['request'], text=text_of(s))
        else: began = now(); ok, words = through.save(s['page'], text_of(s), s['request']); got = {'began': began, 'ended': now(), 'exit': 0 if ok else 1, 'out': hide(words) if ok else '', 'err': '' if ok else hide(words)}
        got['answer'] = said_of(got['exit'] == 0, got['out'] + got['err']); return got
    def save(i, by, **more):
        doc = docs[(2 + i) % len(docs)]; row = {'page': f'guides/during-{i}', 'by': by, 'number': i, 'text': doc.name, 'request': str(uuid.uuid4()), **more}; saves.append(row); row |= send(row, agent)
    numbers = iter(range(10_000)); lock = threading.Lock()
    def person(by):
        while not over.is_set():
            with lock: i = next(numbers)
            save(i, by)
            if by == 'an agent': time.sleep(1)
    def seen(s):
        got = gbrain('get', s['page'], '--json')
        if got['exit'] != 0: return ('page_not_found' if 'page_not_found' in got['err'] + got['out'] else (got['err'] + got['out'])[-300:]), None
        want, has = text_of(s), json.loads(got['out'][got['out'].index('{'):got['out'].rindex('}') + 1]).get('compiled_truth')
        return 'there', same_text(want, has)
    threads = [threading.Thread(target=person, args=(by,)) for by in [*(f'person {k + 1}' for k in range(o.people)), 'an agent']]; (home / PEOPLE).touch(); [t.start() for t in threads]
    back = gbrain('engine', 'back'); over.set(); (home / PEOPLE).unlink(); [t.join() for t in threads]
    save(next(numbers), 'an agent', late=True); agent.end()
    for s in saves:
        s['old_brain'], s['same_text'] = seen(s)
        try: answer = json.loads(s['out'][s['out'].index('{'):s['out'].rindex('}') + 1]); s['said'] = {k: answer.get(k) for k in ('status', 'state', 'revision', 'persistence')}
        except ValueError: s['said'] = None
    refused = [s for s in saves if s['answer'] == 'refused' and s['old_brain'] == 'page_not_found']
    if refused and back['exit'] == 0:
        fresh = Agent(env) if any(s['by'] == 'an agent' for s in refused) else None
        for s in refused: s['again'] = {k: v for k, v in send(s, fresh).items() if k in ('exit', 'answer')}; s['again']['old_brain'], s['again']['same_text'] = seen(s)
        if fresh: fresh.end()
    subprocess.run([str(engine), 'stop', str(home / 'rust')], capture_output=True); time.sleep(0.2); engines, let_go = engines_of(home, home / 'rust', hide), held_of(home, home / 'rust')
    git = lambda repo, *a: subprocess.run(['git', '-c', 'safe.directory=*', '-C', str(repo), *a], capture_output=True, text=True).stdout
    kept = {f for head in (home / 'rust').rglob('HEAD') if (head.parent / 'objects').is_dir() for f in git(head.parent, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n')}
    for s in saves: s['left_in_rust_folder'] = any(f.endswith(s['page'] + '.md') for f in kept)
    if o.keep_listing: print(sorted(kept)[:40], [str(p.relative_to(home)) for p in (home / 'rust').iterdir()])
    shutil.rmtree(home, ignore_errors=True); server and sql(f'DROP DATABASE IF EXISTS "{base}" WITH (FORCE)')
    lost = [s['page'] for s in saves if s['answer'] == 'acknowledged' and s['old_brain'] != 'there']; rounds.append({'round': n + 1, 'back': back, 'saves': saves, 'acknowledged_and_not_there': lost, 'engines': engines, 'held': let_go}); keep()
    print(f"round {n + 1}: back exit {back['exit']} {back['began']}-{back['ended']}; {sum(s['answer'] == 'acknowledged' for s in saves)} of {len(saves)} acknowledged; acknowledged and not there: {lost}; engines that waited and got the brain, or were refused: {waited(rounds[-1])}", flush=True)
