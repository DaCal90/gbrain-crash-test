#!/usr/bin/env python3
"""What becomes of a save when something on the way to the Rust engine and back is done again: `gbrain engine move` or `gbrain engine back` killed (`kill -9`) and run again, a move given up with `gbrain engine back`, a save that was refused or got no answer sent again, and a call repeated with its request_id after the brain changed its engine.

    --check "again=python3 -I -B $K/checks/again/again.py"          as a check of release-proof.ts (kit/INTERFACE.md)
    python3 -I -B again.py --checkout GBRAIN --engine GBRAIN_ENGINE --revision COMMIT --files LIST --out FOLDER [--postgres-env NAME] [--only CASE,CASE]
    python3 -I -B again.py --judge FOLDER_OR_FILE ... [--revision COMMIT --engine-sha256 HASH] [--stages FILE]

The first two record each case in a file of its own and judge the files. A case that is there already for the same revision and engine isn't recorded again. The third only judges, starts no gbrain and writes only FILE. `move-check.ts --replay` uses it.
Every brain is made here, with made-up pages, and is deleted at the end. FOLDER/stages.json has the result in the words of kit/INTERFACE.md. LIST has the sha256 of each file of the revision; before a check of release-proof.ts starts, that has compared the checkout already.

What gbrain says of a save, by its exit code and its own words, never by what is found later:
  confirmed    exit 0, and it doesn't say that the save still waits. From then on it has to be there
  refused      an error of gbrain's own that says no, such as "This was not saved". It has to be nowhere
  no answer    killed, or no word, or "it isn't known whether this was saved", or it still waits. It may be there or not, and is never counted as confirmed, lost or refused
A save that is sent again is a save of its own here, with `again_of`. It is never counted with the first ones. Exit code: 0 all verified, 1 something failed, 3 something is open, 2 a wrong command line."""
import argparse, collections, hashlib, importlib.util, itertools, json, os, queue, random, re, shutil, signal, subprocess, sys, tempfile, threading, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import unquote, urlsplit, urlunsplit
NOTHING = "wasn't moved, and it takes saves"; MOVE, BACK = 'gbrain engine move', 'gbrain engine back'; CLOSING, BRINGING = 'line=Closing the brain for saves.', 'line=Bringing back what was saved on the Rust engine.'
# Name, where the move is killed, where the way back is killed, and what somebody runs after the first kill. A Postgres brain says itself in which state it is, a PGLite one is open in one program at a time.
KILLS = {'pglite': [('copying-midway', 'line=Copying the brain.', BRINGING+'+700', 'move'), ('closed-bringing', CLOSING+'+150', BRINGING+'+100', 'move'), ('closed-given-up', CLOSING+'+150', 'file=moved-back.json', 'back')],
         'postgres': [('copying-returning', 'line=Copying the brain.', 'state=returning', 'move'), ('closing-midway', 'state=closing', 'state=returning+700', 'move'), ('closed-written', 'state=closing+150', 'file=moved-back.json', 'move'), ('moved-open', 'state=moved', 'state=open', 'move'), ('closing-given-up', 'state=closing', BRINGING+'+100', 'back')]}
sys.dont_write_bytecode = True; sys.path.insert(0, str(Path(__file__).resolve().parent.parent/'recovery')); import so_far; from between import CHANGE, CHANGED, COPIES, PEOPLE, engines_of, held_of, put_between; from waited import waited
sha = lambda b: hashlib.sha256(b).hexdigest(); HEADER = re.compile(r'\A---\n.*?\n---\n', re.S); body = lambda t: HEADER.sub('', t).strip()

# ---- Made-up pages. The same number and edition always give the same text, and no two give the same.
WORDS = 'harbour ferry lantern orchard violin bakery tunnel compass garden mill bridge market kettle meadow station archive window quarry sail ladder'.split(); DOES = ('opens before', 'was moved behind', 'belongs beside', 'is older than', 'was painted like', 'is counted with', 'closes after', 'was drawn from')
def made_up(n, edition=0):
    r = random.Random(f'{n}/{edition}'); line = lambda: f'The {r.choice(WORDS)} {r.choice(DOES)} the {r.choice(WORDS)}, and {r.randint(2, 900)} of them were noted.'; title = f'{WORDS[n % 20].title()} {n}'
    return f'---\ntype: note\ntitle: {title}\n---\n\n# {title}\n\nNote {n}, edition {edition}.\n\n'+'\n\n'.join(' '.join(line() for _ in range(r.randint(2, 6))) for _ in range(r.randint(3, 8)))+'\n'
slug = lambda n: f'notes/{WORDS[n % 20]}-{n}'; FIRST = range(1, 17)   # the pages from before the move. New ones that are saved while something runs have the numbers from 100 on
OLD = FIRST[5:]   # these are changed, deleted and made again while something runs, each one once between two looks at it, so that the look says what became of just that change

# ---- What gbrain said.
def says_no(words): return bool(re.search(r'(?:This was not|Nothing was) saved', words)) and 'known whether' not in words
def last_object(said):
    """The last JSON object that begins a line: the answer, or the error."""
    got = {}
    for m in re.finditer(r'(?m)^\{', said):
        try: one, _ = json.JSONDecoder().raw_decode(said, m.start())
        except ValueError: continue
        if isinstance(one, dict): got = one
    return got
def answer_of(code, stdout, stderr):
    """gbrain's answer to a save, in the words of recovery_check.py: acknowledged, refused or unknown."""
    said = last_object(stdout) or last_object(stderr); inner = said.get('write_request') if isinstance(said.get('write_request'), dict) else {}; state = said.get('state') or inner.get('state'); more = {k: said[k] for k in ('code', 'retryable') if k in said}
    if code == 0: return ('acknowledged', more) if state in (None, 'committed') else ('unknown', {**more, 'why': f'it still waits: {state}'})
    message = str(said.get('message') or ''); more['why'] = (message or (stderr+stdout).strip()[-300:])[:300]
    if named := re.search(r'request_id ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})', str(said.get('suggestion') or '')): more['request_id'] = named[1]
    # `internal_error` is gbrain's word for a save whose end it doesn't know. An error without a code is no answer of gbrain's.
    nobody_knows = not says_no(message) and (code < 0 or not said.get('code') or said['code'] == 'internal_error' or 'known whether' in message or state in ('queued', 'running') or said.get('outcome') in ('unknown', 'pending'))
    return ('unknown' if nobody_knows else 'refused'), more

# ---- One brain, and what is done with it.
STATE = "SELECT max(obj_description(p.oid, 'pg_proc')::json->>'state') FROM pg_proc p WHERE p.proname = 'gbrain_closed'"
class Brain:
    cli = ['bun', '--no-env-file', 'src/cli.ts']
    def __init__(s, o, name):
        s.o, s.name, s.T0, s.lock = o, name, time.monotonic(), threading.Lock(); s.server = os.environ[o.postgres_env] if o.postgres_env else None; s.base = f"crashtest_{os.environ.get('MOVE_CHECK_NUMBER', 'alone')}_again_{os.getpid()}_{re.sub('[^a-z0-9]', '_', name)}_test"
        s.home = Path(tempfile.mkdtemp(prefix='again-')); (s.home/'tmp').mkdir(); s.rust = s.home/'rust'; s.commands, s.writes, s.reads, s.texts, s.next, s.touched, s.editions = [], [], [], {}, iter(range(100, 1000)), set(), iter(range(100, 1000))
        s.env = {'PATH': os.environ['PATH'], 'HOME': str(s.home), 'GBRAIN_HOME': str(s.home), 'TMPDIR': str(s.home/'tmp'), 'TZ': 'UTC', 'NO_COLOR': '1', 'GBRAIN_SEARCH_ARMS': 'keyword', 'GBRAIN_RUST_NEXT_BIN': str(put_between(s.home, o.engine)), **({'BUN_RUNTIME_TRANSPILER_CACHE_PATH': C} if (C := os.environ.get('BUN_RUNTIME_TRANSPILER_CACHE_PATH')) else {})}
    now = lambda s: round(time.monotonic()-s.T0, 3)
    hide = lambda s, t: t.replace(s.server or '\0', 'DATABASE').replace(str(s.home), 'HOME').replace(str(s.o.engine), 'GBRAIN_ENGINE')
    def psql(s, text, name=None, file=False):
        u = urlsplit(s.server); env = {k: v for k, v in os.environ.items() if not k.startswith('PG')} | {'PGDATABASE': name or unquote(u.path[1:]) or 'postgres'} | {k: unquote(str(v)) for k, v in (('PGHOST', u.hostname), ('PGPORT', u.port), ('PGUSER', u.username), ('PGPASSWORD', u.password)) if v}
        return subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', *(['-f', '-'] if file else ['-c', text])], env=env, input=text if file else None, capture_output=True, text=True)
    def __enter__(s):
        try:
            if s.server and (made := s.psql(f'CREATE DATABASE "{s.base}"')).returncode: raise RuntimeError('psql: '+made.stderr[:200])
            if (made := s.gbrain(['init', *(['--url', urlunsplit(urlsplit(s.server)._replace(path='/'+s.base))] if s.server else ['--pglite']), '--no-embedding', '--non-interactive']))[2]: raise RuntimeError(f'gbrain init ended with {made[2]}: '+s.hide(made[4]+made[3]).strip()[-300:])
            return s
        except BaseException: s.__exit__(); raise
    def __exit__(s, *_):
        for folder in (s.rust, s.home/'rust', s.home/'rust2'): subprocess.run([str(s.o.engine), 'stop', str(folder)], capture_output=True)
        for _ in range(20):   # a program that gbrain left running can still write for a moment
            shutil.rmtree(s.home, ignore_errors=True)
            if not s.home.exists(): break
            time.sleep(.25)
        s.server and s.psql(f'DROP DATABASE IF EXISTS "{s.base}" WITH (FORCE)')
    def gbrain(s, args, text=None):
        began = s.now(); p = subprocess.run(s.cli+args, cwd=s.o.checkout, env=s.env, input=text, capture_output=True, text=True); return began, s.now(), p.returncode, p.stdout, p.stderr
    def found(s):
        """What a kill left behind."""
        config = json.loads((s.home/'.gbrain/config.json').read_text()); return {'old_brain': (s.psql(STATE, s.base).stdout.strip() or 'open') if s.server else 'not asked', 'config_engine': config.get('engine'), 'rust_folder_says_moved_back': (s.rust/'moved-back.json').exists(), **({'is_leaving': True} if s.mark() == 'leaving' else {})}
    def mark(s):
        """What the folder on the Rust engine says of the way back: nothing, 'leaving' or 'left'. Since 34f679fc76d7 the way back first writes that it's leaving, and two seconds later that it has left. Killed in between, it hasn't."""
        try: said = json.loads((s.rust/'moved-back.json').read_text())
        except (OSError, ValueError): return None
        return None if not isinstance(said, dict) else 'leaving' if said.get('leaving') is True else 'left'
    def command(s, what, args, stop='none'):
        """Run it, keep each line with its time, and kill -9 its whole process group at `stop`: line=TEXT[+MS], state=STATE[+MS], file=NAME, or left: when the folder on the Rust engine says that the way back has left it, and not only that it's leaving."""
        m = re.fullmatch(r'line=(.*?)(?:\+(\d+))?|state=(\w+)(?:\+(\d+))?|file=(.+)|(left)', stop); row = {'id': f'c{len(s.commands)+1}', 'what': what, 'args': [s.hide(a) for a in args], 'start': s.now(), 'asked_to_stop': None if stop == 'none' else stop, 'lines': []}; s.commands.append(row); timer = None
        p = subprocess.Popen(s.cli+args, cwd=s.o.checkout, env=s.env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True)
        def kill():
            with s.lock:
                if p.poll() is None: row['killed_at'] = s.now(); os.killpg(p.pid, signal.SIGKILL)
        def watch_file():
            while p.poll() is None and not (s.mark() == 'left' if m[6] else (s.rust/m[5]).exists()): time.sleep(.0005)
            kill()
        def watch_state():
            # The session that sees the state does the kill, so that nothing is between the two but one process.
            want = 's IS NULL' if m[3] == 'open' else f"s = '{m[3]}'"
            got = s.psql(f"DO $$ DECLARE s text; t timestamptz := clock_timestamp(); BEGIN LOOP {STATE.replace(' FROM', ' INTO s FROM', 1)}; EXIT WHEN {want}; IF clock_timestamp()-t > interval '300 s' THEN RAISE EXCEPTION 'never'; END IF; PERFORM pg_sleep(0.001); END LOOP; PERFORM pg_sleep({int(m[4] or 0)/1000}); END $$;\n\\! kill -KILL -{p.pid} 2>/dev/null\n", s.base, file=True)
            if got.returncode == 0: row['killed_at'] = s.now()
        if m and (m[3] or m[5] or m[6]): threading.Thread(target=watch_state if m[3] else watch_file, daemon=True).start()
        for line in p.stdout:
            row['lines'].append([s.now(), s.hide(line.rstrip('\n'))[:300]])
            if m and m[1] and timer is None and m[1] in line: timer = threading.Timer(int(m[2] or 0)/1000, kill); timer.start()
        code = p.wait(); row['end'] = s.now(); (s.home/COPIES).unlink(missing_ok=True); timer and timer.cancel(); code < 0 or row.pop('killed_at', None); row['exit'] = code if code >= 0 else None; row['signal'] = signal.Signals(-code).name if code < 0 else None
        if row['signal']: row.setdefault('killed_at', row['end']); row['found'] = s.found()
        return row
    def write(s, phase, op, page, text=None, again_of=None, request_id=None):
        if text is not None: s.texts[sha(body(text).encode())] = text
        with s.lock: row = {'id': f'w{len(s.writes)+1}', 'phase': phase, 'op': op, 'page': page, 'text_sha256': None if text is None else sha(body(text).encode()), 'sent': s.now()}; s.writes.append(row)
        if again_of: row |= {'again_of': again_of, 'with_request_id': bool(request_id)}
        waits = (s.home/COPIES).exists()
        row['sent'], row['ended'], row['exit'], out, err = s.gbrain(['put' if op == 'save' else 'delete', page, '--force', '--json', *(['--request-id', request_id] if request_id else [])], text); row['answer'], more = answer_of(row['exit'], out, err); row |= {k: s.hide(v) if isinstance(v, str) else v for k, v in more.items()}
        # Begun and confirmed while the copy had looked at the brain and waited: the copy can't have it, so the move has to bring it over afterwards.
        if waits and row['answer'] == 'acknowledged' and page in map(slug, OLD) and (s.home/COPIES).exists():
            row['after_the_copy_looked'] = True
            with s.lock, open(s.home/CHANGED, 'a') as f: f.write(op+'\n')
        return row
    def look(s, phase, pages=None):
        """Each page that was ever asked for, read by a new process."""
        if not pages: s.touched.clear()
        for page in pages or dict.fromkeys(w['page'] for w in s.writes):
            began, ended, code, out, err = s.gbrain(['get', page, '--json']); row = {'phase': phase, 'page': page, 'from': began, 'to': ended}; said = last_object(out) or last_object(err)
            if code == 0: row |= {'state': 'there', 'text_sha256': sha(body(said['compiled_truth']).encode())}
            elif said.get('code') == 'page_not_found': row['state'] = 'absent'
            else: row |= {'state': 'unreadable', 'code': said.get('code'), 'why': s.hide(str(said.get('message') or err[-300:]))[:300]}
            s.reads.append(row)
    def one_more(s, phase):
        with s.lock: n = next(s.next)
        return s.write(phase, 'save', slug(n), made_up(n))
    def on_old_page(s, phase, op):
        """A page from before the move that nobody has touched since the last look is changed or deleted. One that was deleted earlier is made again. Nothing when all were touched."""
        with s.lock:
            last = {w['page']: w['op'] for w in s.writes if w.get('answer') == 'acknowledged'}   # one that is still on its way has no answer yet
            n = next((n for n in OLD if n not in s.touched and (op == 'save' or last.get(slug(n)) != 'delete')), None)
            if n is None: return None
            s.touched.add(n); edition = next(s.editions)
        return s.write(phase, 'save', slug(n), made_up(n, edition)) if op == 'save' else s.write(phase, 'delete', slug(n))
    def during(s, phase, work, people=2):
        """What somebody runs, while two people save, each one page after the other, each save a process of its own: a new page, then one that is there, which is changed or deleted, and so on."""
        over = threading.Event(); (s.home/PEOPLE).touch(); s.server and (s.home/CHANGE).touch()   # a PGLite brain is open in one program at a time, so there nobody can change a page during a move
        def person(i):
            for op in itertools.islice(itertools.cycle(('save', 'delete')), i, None):   # one begins with a change, the other with a deletion
                if over.is_set(): return
                s.one_more(phase); time.sleep(.05)
                if not over.is_set(): s.on_old_page(phase, op); time.sleep(.05)
        all_ = [threading.Thread(target=person, args=(i,)) for i in range(people)]; [t.start() for t in all_]
        try: return work()
        finally: over.set(); (s.home/PEOPLE).unlink(missing_ok=True); (s.home/CHANGE).unlink(missing_ok=True); [t.join() for t in all_]
    def send_again(s):
        """Each save that wasn't confirmed, once more: the same command with the same text. One without an answer goes with the request_id that gbrain named for it. Then what is there. Nobody sends one again when a later one of that page was confirmed: it would go over it. Of several that weren't, only the last."""
        last = {}
        for w in s.writes:
            if w['answer'] == 'acknowledged': last.pop(w['page'], None)
            elif w['op'] == 'save': last[w['page']] = w
        for w in (some := list(last.values())): s.write('sent again', 'save', w['page'], s.texts[w['text_sha256']], w['id'], w.get('request_id') if w['answer'] == 'unknown' else None)
        if some: s.look('after sending again', list(dict.fromkeys(w['page'] for w in some)))
        _, _, code, out, _ = s.gbrain(['list', '--limit', '1000']); return {'exit': code, 'pages': [l.split('\t')[0] for l in out.splitlines() if '\t' in l]}

def recording(b, form, error, scope, **more):
    return {'format': form, 'rehearsal': b.name, 'recorded_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'error': error, 'scope': {'from': 'postgres' if b.server else 'pglite', 'embeddings': False, 'machine': f'load {os.getloadavg()[0]/os.cpu_count():.1f} for each core at the end', **scope}, 'revision': b.o.subject, 'clock': 'seconds, one monotonic clock', **more}
def while_busy(b, what, args, stop, most=5):
    """Run it, and again when gbrain says that another gbrain has the brain open: "Retry after the holder finishes". It waits for 30 seconds, and on a very busy machine one save can take longer. Such a command never got the brain, so only a note on the next one stays of it."""
    for n in range(most+1):
        c = b.command(what, args, stop)
        if not c['exit'] or n == most or not any('pglite_busy' in l for _, l in c['lines']): break
        b.commands.pop()
    if n: c['was_busy'] = n
    return c
def run_kill(o, name, stop, stop_back, then):
    """Over and back once, killed at two places, while two people save."""
    error = listed = None
    with Brain(o, name) as b:
        work = lambda args, stop='none': while_busy(b, MOVE if args[1] == 'move' else BACK, args, stop); tail = lambda c: ' '.join(l for _, l in c['lines'][-3:])
        try:
            for n in FIRST: b.write('before the move', 'save', slug(n), made_up(n))
            b.look('before the move', list(map(slug, OLD)))   # read once before somebody changes them, or nobody could say what became of these first saves
            move = ['engine', 'move', '--to', str(b.rust), '--leave-out', 'proposals']; done = b.during('while the move ran', lambda: work(move, stop))
            if done['signal']:
                b.one_more('after the move was killed'); [b.on_old_page('after the move was killed', op) for op in ('save', 'delete')]
                if then == 'back':
                    done = b.during('while the move was given up', lambda: work(['engine', 'back'])); b.one_more('after the move was given up'); move[3] = str(b.home/'rust2'); b.look('after the move was given up')
                    if done['exit'] != 0: raise RuntimeError('the move could not be given up: '+tail(done))
                b.rust = Path(move[3]); done = b.during('while the move ran again', lambda: work(move))
            if done['exit'] != 0: raise RuntimeError('the move never finished: '+tail(done))
            b.one_more('on the Rust engine'); b.look('after the move')
            for n in FIRST[:4]: b.write('on the Rust engine', 'save', slug(n), made_up(n, 1))
            b.write('on the Rust engine', 'delete', slug(FIRST[4]))
            done = b.during('while the return ran', lambda: work(['engine', 'back'], stop_back))
            if done['signal']:
                b.one_more('after the return was killed'); [b.on_old_page('after the return was killed', op) for op in ('save', 'delete')]
                # Killed while it was leaving, it does all of it again. Then it's killed a second time, when it has left and nobody has opened the old brain yet.
                done = b.during('while the return ran again', lambda: work(['engine', 'back'], 'left' if done['found'].get('is_leaving') else 'none'))
                if done['signal']:
                    b.one_more('after the return was killed again'); [b.on_old_page('after the return was killed again', op) for op in ('save', 'delete')]
                    done = b.during('while the return ran once more', lambda: work(['engine', 'back']))
            # Killed after its last step there is nothing left to do, and the second command says that with exit 1.
            if done['exit'] != 0 and not (b.server and b.found()['old_brain'] == 'open' and b.found()['config_engine'] == 'postgres'): raise RuntimeError('the return never finished: '+tail(done))
            b.one_more('after the return'); b.look('after the return'); listed = b.send_again()
        except Exception as e: error = b.hide(f'{type(e).__name__}: {e}')[:600]
        if NOTHING in (error or ''):   # the brain is open and in use, so each save can still be looked for. Without that nobody may throw this recording away
            try: b.look('after the brain was found open'); listed = b.send_again()
            except Exception as e: error += b.hide(f'. And what is there then couldn\'t be read: {type(e).__name__}: {e}')[:300]
        return recording(b, 'gbrain-recovery/1', error, {'killed': [stop, stop_back, then], 'old_pages_changed': True}, commands=b.commands, writes=b.writes, reads=b.reads, listed_at_the_end=listed, engines=engines_of(b.home, b.rust, b.hide), held=held_of(b.home, b.rust))

# ---- The same call sent again with its request_id, as an agent does that never got the answer. Through MCP.
def waits(r): said = r.get('said') or r; return not r['ok'] and said.get('code') in ('unavailable', 'write_pending')
class Agent:
    # Seconds for one answer, for a save that gbrain is still writing, and for a program to end. gbrain itself says after 5 seconds that a save still waits. Whoever gets no answer in this time has none, and the run breaks off with that.
    most, waiting, ending = 300, 600, 20
    def __init__(s, b): s.b = b
    def __enter__(s):
        s.p = subprocess.Popen([*s.b.cli, 'serve'], cwd=s.b.o.checkout, env=s.b.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True); s.n = 0; s.lines = queue.SimpleQueue(); threading.Thread(target=s.read, daemon=True).start()
        s.ask('initialize', {'protocolVersion': '2025-06-18', 'capabilities': {}, 'clientInfo': {'name': 'move-check', 'version': '1'}}); s.p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'); s.p.stdin.flush(); return s
    def read(s):
        for line in s.p.stdout: s.lines.put(line)
        s.lines.put(None)
    def ask(s, method, params, most=None):
        s.n += 1; until = time.monotonic()+(most or s.most); other = ''
        try: s.p.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': s.n, 'method': method, 'params': params})+'\n'); s.p.stdin.flush()
        except BrokenPipeError: until = min(until, time.monotonic()+s.ending)   # it takes no more questions. What it still says, or what it ended with, is below
        while True:
            try: line = s.lines.get(timeout=max(.01, until-time.monotonic()))
            except queue.Empty: raise RuntimeError(f"gbrain serve is running and gave no answer to {params.get('name', method)}{other}") from None
            if line is None: break
            if (d := json.loads(line)).get('id') == s.n: return d.get('result') or {'isError': True, 'content': [{'text': json.dumps(d.get('error'))}]}
            other = ', only other messages'
            if time.monotonic() > until: raise RuntimeError(f"gbrain serve is running and gave no answer to {params.get('name', method)}{other}")
        try: code = s.p.wait(s.ending)
        except subprocess.TimeoutExpired: raise RuntimeError('gbrain serve is running and has closed its answers') from None
        raise RuntimeError(f'gbrain serve ended with {code}')
    def call(s, tool, **a):
        ask = lambda name, args, most=None: (r := s.ask('tools/call', {'name': name, 'arguments': args}, most)) and {'ok': not r.get('isError'), 'said': last_object(''.join(c.get('text', '') for c in r.get('content', [])))}
        got, began = ask(tool, a), time.monotonic()
        # On a busy machine gbrain answers after 5 seconds that it has accepted the save and is still writing it. What became of it is in the receipt, as its answer says.
        while waits(got) and a.get('request_id') and time.monotonic()-began < s.waiting:
            time.sleep(1); receipt = ask('get_write_request', {'request_id': a['request_id']}, max(1, began+s.waiting-time.monotonic())); said = receipt['said']
            if receipt['ok'] and said.get('state') and said.get('retry_after_ms') is None: got = {'ok': said['state'] == 'committed', 'said': {**(said.get('outcome') or {}), 'state': said['state'], 'waited_for': round(time.monotonic()-began, 1)}}
        return got
    def __exit__(s, *_):
        try: s.p.stdin.close()
        except BrokenPipeError: pass
        try: s.p.wait(s.ending)
        except subprocess.TimeoutExpired: s.p.kill(); s.p.wait()
WAYS = {'repeat-on-the-old-engine': (False, None), 'repeat-on-rust': (True, None), 'repeat-after-the-move': (False, MOVE), 'repeat-after-the-return': (True, BACK)}
# What was saved first, and what it means when the repeat changes it. In between somebody changed all but the last.
STORY = {'corrected fact': ('back_again', 'a fact that was corrected since is told again'), 'forgotten fact': ('back_again', 'a fact that was forgotten since is told again'), 'deleted page': ('back_again', 'a page that was deleted since is there again'), 'page with a newer text': ('lost_write', 'the older text goes over the newer one'), 'page made again': ('lost_write', 'a page that somebody made again since is deleted'), 'fact and date': ('twice', 'what nobody changed is there once more')}
def run_repeat(o, name):
    """An agent never got the answers to its calls. Somebody goes on working, the brain changes its engine or stays, and the agent sends the same calls again, word for word, each with its request_id."""
    on_rust, way = WAYS[name]; ids = lambda n: f'{n:08d}-1111-4111-8111-111111111111'; was = before = after = error = None; confirmed = 0; calls, first, again, later = [], [], [], {}; who = lambda n: f'people/{n}-example'
    with Brain(o, name) as b:
        def facts(n):
            _, _, code, out, err = b.gbrain(['recall', '--entity', who(n), '--json'])
            if code: raise RuntimeError(f'gbrain recall ended with {code}: {(err+out).strip()[-200:]}')
            return sorted(f['fact'] for f in last_object(out)['facts'])
        def page(p):
            _, _, code, out, err = b.gbrain(['get', p, '--json']); said = last_object(out) or last_object(err)
            return re.sub(r'\s+', ' ', body(said['compiled_truth']).split('## Facts')[0]+' '+str(said.get('timeline') or ''))[:400].strip() if code == 0 else 'not there' if said.get('code') == 'page_not_found' else f"can't be read: {said.get('code')}"
        def change(what, args):
            if (c := b.command(what, args))['exit'] != 0: raise RuntimeError(f"{what} never finished, it ended with {-9 if c['signal'] == 'SIGKILL' else c['signal'] or c['exit']}: {' '.join(l for _, l in c['lines'][-3:])}")
        state = lambda: {'corrected fact': facts('ben'), 'forgotten fact': facts('cleo'), 'deleted page': page('notes/lighthouse'), 'page with a newer text': page('notes/harbour'), 'page made again': page('notes/pier'), 'fact and date': [facts('anna'), f"{page(who('anna')).count('Anna took the ferry')} times the date"]}; move = ['engine', 'move', '--to', str(b.rust), '--leave-out', 'proposals']
        try:
            for n in ('anna', 'ben', 'cleo'):
                if b.gbrain(['put', who(n), '--force', '--json'], f'---\ntype: person\ntitle: {n.title()} Example\n---\n\n# {n.title()} Example\n\nA made-up person.\n')[2]: raise RuntimeError('the first pages were not saved')
                confirmed += 1
            if b.gbrain(['put', 'notes/pier', '--force', '--json'], '# Pier\n\nThe old pier.\n')[2]: raise RuntimeError('the first pages were not saved')
            confirmed += 1
            if on_rust: change(MOVE, move)
            fact = lambda n, what: {'fact': what, 'provenance': 'a made-up chat', 'entity': who(n)}
            calls = [('corrected fact', 'remember', fact('ben', 'Ben Example has his birthday on 3 March.')), ('forgotten fact', 'remember', fact('cleo', 'Cleo Example owns a red boat.')), ('deleted page', 'put_page', {'slug': 'notes/lighthouse', 'content': '# Lighthouse\n\nA made-up lighthouse.\n'}),
                     ('page with a newer text', 'put_page', {'slug': 'notes/harbour', 'content': '# Harbour\n\nThe harbour opens at six.\n', 'force': True}), ('page made again', 'delete_page', {'slug': 'notes/pier', 'force': True}), ('fact and date', 'remember', fact('anna', 'Anna Example prefers the morning ferry.')), ('fact and date', 'add_timeline_entry', {'slug': who('anna'), 'date': '2026-12-01', 'summary': 'Anna took the ferry'})]
            with Agent(b) as a:
                first = [a.call(tool, **args, request_id=ids(n)) for n, (_, tool, args) in enumerate(calls, 1)]; id_of = lambda n: str(first[n]['said'].get('id'))
                later = {'corrected fact': a.call('remember', **fact('ben', 'Ben Example has his birthday on 5 May.'), replaces=id_of(0), request_id=ids(11)), 'forgotten fact': a.call('forget', **{'fact_id' if on_rust else 'id': id_of(1)}, reason='the user asked for it', request_id=ids(12)),
                         'deleted page': a.call('delete_page', slug='notes/lighthouse', force=True, request_id=ids(13)), 'page with a newer text': a.call('put_page', slug='notes/harbour', content='# Harbour\n\nThe harbour opens at seven, says the port.\n', force=True, request_id=ids(14)), 'page made again': a.call('put_page', slug='notes/pier', content='# Pier\n\nThe new pier, built this year.\n', force=True, request_id=ids(15))}
            was = state() if way else None   # what gets lost on the way itself would be equally gone before and after the repeat
            if way: change(way, move if way == MOVE else ['engine', 'back'])
            before = state()
            with Agent(b) as a: again = [a.call(tool, **args, request_id=ids(n)) for n, (_, tool, args) in enumerate(calls, 1)]
            after = state()
        except Exception as e: error = b.hide(f'{type(e).__name__}: {e}')[:600]
        # Also when it broke off: what the way had lost by then was seen, and may not go with the error.
        brief = lambda r: {'ok': r['ok'], **{k: str(r['said'][k])[:200] for k in ('state', 'status', 'code', 'message', 'waited_for') if r['said'].get(k) is not None}}
        rows = [{'case': c, 'calls': [{'tool': t, 'first': brief(f), 'again': g and brief(g)} for (k, t, _), f, g in zip(calls, first, again or [None]*len(first)) if k == c], 'later': brief(later[c]) if c in later else None, **({'before_the_change': was[c]} if way else {}), 'before': before[c], 'after': after and after[c]} for c in STORY] if before else []
        return recording(b, 'gbrain-repeat/1', error, {'changed_engine_with': way}, rows=rows, **({'confirmed_before_the_error': confirmed} if error else {}))

# ---- Judging. recovery_check.py follows each first save. What was sent again is looked at beside it, so that it never hides what became of the first one.
def judge_of_saves():
    spec = importlib.util.spec_from_file_location('recovery_check', Path(__file__).resolve().parent/'recovery_check.py'); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m
NEEDED = ('rehearsal_ended', 'every_save_accounted_for', 'move_finished', 'return_finished', 'acknowledged_after_move', 'acknowledged_after_return', 'acknowledged_saves_survive', 'no_late_saves', 'nothing_unobservable')
def was_done(c): f = c.get('found') or {}; return c['what'] == BACK and bool(c['signal']) and f.get('old_brain') == 'open' and f.get('config_engine') not in (None, 'rust-next') and f.get('rust_folder_says_moved_back') is True
def named(w): return f"{w['page']} (gbrain { {'acknowledged': 'confirmed it', 'refused': 'refused it'}.get(w['answer'], 'gave no answer')})"   # a save that nobody could read, and what gbrain had said of it
def follow(rc, j):
    j = {**j, 'writes': [{**w, 'answer': 'refused'} if w['answer'] == 'unknown' and w['exit'] and says_no(str(w.get('why') or '')) else w for w in j['writes']]}
    firsts = {**j, 'commands': [{**c, 'exit': 0, 'signal': None} if was_done(c) else c for c in j['commands']], 'writes': [w for w in j['writes'] if not w.get('again_of')], 'reads': [r for r in j['reads'] if r['phase'] != 'after sending again']}
    with tempfile.NamedTemporaryFile('w', suffix='.json') as f: json.dump(firsts, f); f.flush(); ev = rc.from_recording(f.name)
    checks, outcomes = rc.check_all(ev, SimpleNamespace(revision=None, most_pause=None, most_recovery=None)); first = {w['id']: w for w in firsts['writes']}; last_look = {r['page']: r for r in firsts['reads']}; is_there = lambda r, w: bool(r) and r['state'] == 'there' and r.get('text_sha256') == w['text_sha256']
    seen = {r['page']: r for r in j['reads'] if r['phase'] == 'after sending again'}; listed = (j.get('listed_at_the_end') or {}).get('pages', []); names = collections.Counter(listed); again = []
    for w in (w for w in j['writes'] if w.get('again_of')):
        r, one, n = seen.get(w['page']), first[w['again_of']], names[w['page']]
        fate = 'still no answer' if w['answer'] == 'unknown' else 'not read' if not r or r['state'] == 'unreadable' else 'refused again' if w['answer'] == 'refused' else 'not read' if not listed else 'confirmed and not there' if r['state'] == 'absent' else 'another text' if not is_there(r, w) else 'there once' if n == 1 else f'in the list {n} times'
        again.append({'of': j['rehearsal'], 'page': w['page'], 'answer': w['answer'], 'first': one['answer'], 'was_there_before': is_there(last_look.get(w['page']), one), 'fate': fate, 'why': w.get('why')})
    return {'j': j, 'checks': {c['check']: c for c in checks}, 'first': first, 'again': again, 'could_not_be_read': [named(first[i]) for i, (k, _) in outcomes.items() if k.endswith('unobservable')], 'answers': collections.Counter(w['answer'] for w in first.values()), 'lost': [(first[i], k, how) for i, (k, how) in outcomes.items() if k in ('lost', 'contradictory')], 'refused_but_there': [first[i] for i, (k, _) in outcomes.items() if k == 'refused_but_there'],
            'extra': sorted(set(names)-{w['page'] for w in j['writes']}), 'too_late': [c['asked_to_stop'] for c in j['commands'] if c['asked_to_stop'] and not c['signal']]}
def after_the_copy(j):
    """Confirmed edits and deletions of pages that a copy had already looked at. None for an older recording, where nobody changed any, and for PGLite, where nobody can."""
    if not j['scope'].get('old_pages_changed') or j['scope'].get('from') != 'postgres': return None
    return collections.Counter(w['op'] for w in j['writes'] if w.get('after_the_copy_looked') and w['answer'] == 'acknowledged')
def has_loss(f):
    """Whether it shows a save that is gone, there although it was refused, there twice, or there without anybody having sent it. That counts also when the recording broke off."""
    return bool(f['lost'] or f['refused_but_there'] or f['extra'] or any(a['fate'] not in ('there once', 'still no answer', 'not read') for a in f['again']))
def is_wrong(f):
    """Whether this recording has a fault in it. Such a one is never made again."""
    return has_loss(f) or never_ends(f) or any(f['checks'].get(c, {}).get('status') == 'fail' for c in NEEDED)
def never_ends(f): return any(f['checks'].get(c, {}).get('status') == 'fail' for c in NEEDED if c.endswith('_finished'))
def broke_off(j):
    """Whether a recording ended with an error that another one, which is right, doesn't make undone: nobody had looked at all of its saves yet. When the machine ended gbrain (signal 9), only if gbrain had confirmed a save by then that nobody looked for any more. Not when there was nothing to bring back: then each save was read and is right, or `stays` keeps it."""
    last = [c for c in j.get('commands', []) if 'held_in' not in c][-1:]; machine = 'ended with -9' in (j['error'] or '') or any(c.get('signal') == 'SIGKILL' and not c.get('asked_to_stop') for c in last)
    return bool(j['error']) and NOTHING not in j['error'] and (not machine or not_looked_for(j))
def not_looked_for(j):
    """Whether gbrain had confirmed a save that nobody looked for once the last command was over."""
    if j['format'] != 'gbrain-recovery/1': return bool(j.get('confirmed_before_the_error', 1))
    return bool({w['page'] for w in j['writes'] if w['answer'] == 'acknowledged'} & set(unread({'j': j})))
def tries_before(j):
    """What is to be said of the tries before this one."""
    return [f"The try before it broke off, and nobody knows which of the two is the rule: {t['error'][:300]}" for t in j.get('earlier_tries', []) if t['never_finished']][:1]
def unread(f):
    """The pages that nobody could read once the last command was over, or that nobody tried to. While there is one, a recording without a loss doesn't say that there is none."""
    j = f['j']; over = max([c['end'] for c in j['commands']], default=0); last = {r['page']: r for r in j['reads'] if r['phase'] != 'after sending again'}
    return [p for p in dict.fromkeys(w['page'] for w in j['writes']) if p not in last or last[p]['state'] == 'unreadable' or last[p]['from'] < over]+([] if (j.get('listed_at_the_end') or {}).get('pages') else ['the list of all pages'])
def confirmed(r):
    """Whether gbrain had confirmed all that was saved for this case before the repeat. What still waited can come in late, and then a difference is no loss. An older recording that broke off has no calls: there the later save, which went over the first one, has to be confirmed."""
    return all(c['first']['ok'] for c in r['calls']) and bool(r['later']['ok'] if r.get('later') else r['calls'])
def lost_on_the_way(r): return confirmed(r) and None not in (r.get('before_the_change'), r['before']) and r['before_the_change'] != r['before'] and "can't be read" not in json.dumps([r['before_the_change'], r['before']])
def stays(j):
    """Whether a recording is kept as it is. One with an error is made once more, but never one with a loss in it, nor one in which there was nothing to bring back and not every page could be read."""
    if not j['error']: return True
    if j['format'] == 'gbrain-repeat/1': return any(map(lost_on_the_way, j['rows']))
    return j['format'] == 'gbrain-recovery/1' and (has_loss(f := follow(judge_of_saves(), j)) or NOTHING in j['error'] and bool(unread(f)))
def judge(places, subject=None, to=None, wanted=(), broken={}):
    files = [f for p in places for f in (sorted(p.glob('*.json')) if p.is_dir() else [p])]; of_file, J, out = {}, {}, []
    for p in files:
        if not isinstance(j := json.loads(p.read_text()), dict) or j.get('format') not in ('gbrain-recovery/1', 'gbrain-repeat/1'): continue
        # A file may have any name. Which brain the repeated calls are of, the recording says itself.
        n = own if (own := j.get('rehearsal')) in WAYS and own not in J and j['format'] == 'gbrain-repeat/1' else p.stem if p.stem not in J else str(p); J[n], of_file[n] = j, p
    if not J and not wanted: print(f"no recording in {', '.join(map(str, places))}", file=sys.stderr); return 2
    of = lambda j: (j['revision']['commit'], j['revision']['engine_sha256']); subject = tuple(subject or collections.Counter(map(of, J.values())).most_common(1)[0][0])
    stage = lambda name, status, why, findings=(), evidence=None: out.append({'stage': name, 'status': status, 'why': why, **({'findings': list(findings)} if findings else {}), 'evidence': evidence or {}})
    # Measurements of two programs are never one proof, and neither are those of a tree that isn't the revision.
    for name, no in (('the recordings are of this revision and engine', lambda j: of(j) != subject), ('the tree is the revision', lambda j: j['revision'].get('kind') != 'full')):
        if bad := [n for n, j in J.items() if no(j)]: stage(name, 'blocked', f"not so in {len(bad)} of {len(J)} recordings, and they don't count: {', '.join(bad)}"); J = {n: j for n, j in J.items() if n not in bad}
    for n in wanted:
        if n not in J and n not in WAYS: stage(f'killed and run again: {n}', 'blocked', f"it couldn't be recorded: {broken.get(n, 'nobody knows why')}")
    rc = judge_of_saves(); F = {n: follow(rc, j) for n, j in J.items() if j['format'] == 'gbrain-recovery/1'}
    for n, f in F.items():
        checks = {c: f['checks'][c]['status'] for c in NEEDED if c in f['checks']}; failed = [c for c, s in checks.items() if s == 'fail']; open_ = [c for c, s in checks.items() if s == 'missing']
        says = lambda w, k, how: 'readings of it take turns' if k == 'contradictory' else ('the page is there again ' if w['op'] == 'delete' else 'the page has another text ' if how and how[0]['shows'] is not None and rc.START not in how[0]['shows'] else 'not there ')+(how[0]['phase'] if how else '')
        found = [{'kind': 'lost_write', 'name': w['page'], 'what': f"confirmed {w['phase']}{' after the copy had looked at the brain' if w.get('after_the_copy_looked') else ''}{', a deletion' if w['op'] == 'delete' else ''}, and {says(w, k, how)}"} for w, k, how in f['lost']]+[{'kind': {'no_late_saves': 'late_write'}.get(c, 'not_finished' if c.endswith('_finished') else 'changed'), 'name': c, 'what': f['checks'][c]['reason']+' '+json.dumps(f['checks'][c]['observed'], ensure_ascii=False)[:300]} for c in failed if not (f['lost'] and c.startswith('acknowledged_'))]
        story = [{'command': c['what'].split()[-1], 'seconds': round(c['end']-c['start'], 1), 'exit': c['exit'], **({'killed': c['asked_to_stop'], 'found': c.get('found')} if c['signal'] else {})} for c in f['j']['commands']]; kills = sum('killed' in c for c in story); a = f['answers']
        # No loss says something only when an engine had waited for the way back to end, and was refused. An older recording doesn't say.
        got, held = waited(f['j']); none = f"none of {a['acknowledged']} confirmed saves is gone after {kills} kills, but "; lucky = none+('an engine got the brain that was left. What it took in from then on may be nowhere, so that proves nothing' if got else "no save's engine had waited for the way back to end, so that proves nothing" if 'engines' in f['j'] else "the recording doesn't say whether a save's engine had waited for the way back to end, so that proves nothing") if got or not held else ''
        late = after_the_copy(f['j']); came = '' if late is None else f". Confirmed after the copy had looked at the brain: {late['save']} changed and {late['delete']} deleted"; lucky = lucky or (none+'nobody had changed one page and deleted another after the copy had looked at the brain, so that proves nothing about such pages' if late is not None and len(late) < 2 else '')
        tries = f['j'].get('earlier_tries', []); stuck = tries_before(f['j']); lucky = f"all {a['acknowledged']} confirmed saves are there in this try. {stuck[0]}" if stuck else lucky
        why = f"{len(f['lost'])} of {a['acknowledged']} confirmed saves are gone after {kills} kills" if f['lost'] else f['j']['error'] or f"the kill came too late, so nothing was stopped at {' and '.join(f['too_late'])}" if f['j']['error'] or f['too_late'] else '; '.join(f"{c}: {f['checks'][c]['reason']}" for c in failed+open_) or lucky or f"all {a['acknowledged']} confirmed saves are there after {kills} kills, and {held} {'engine that' if held == 1 else 'engines that'} had waited for the way back to end {'was' if held == 1 else 'were'} refused{came}"
        stage(f'killed and run again: {n}', 'failed' if found else 'blocked' if f['j']['error'] or open_ or f['too_late'] or lucky else 'verified', why, found, {'engines_that_got_the_brain_that_was_left': got, 'engines_refused_after_they_waited': held, 'confirmed': a['acknowledged'], 'confirmed_and_gone': len(f['lost']), 'refused': a['refused'], 'without_an_answer': a['unknown'], 'sent_again': len(f['again']), **({'earlier_tries': tries, 'never_finished_before': bool(stuck)} if tries else {}), **({} if late is None else {'edits_after_the_copy_looked': late['save'], 'deletions_after_the_copy_looked': late['delete']}), 'checks': checks, **({'could_not_be_read': f['could_not_be_read']} if f['could_not_be_read'] else {}), 'commands': story, 'recording_sha256': sha(of_file[n].read_bytes())})
    if F:
        again = [a for f in F.values() for a in f['again']]
        for word, name, never in (('refused', 'refused saves are nowhere, and there once when they are sent again', 'gbrain refused nothing here, so this was never tried'), ('unknown', 'saves without an answer are there once when they are sent again', '')):
            some = [a for a in again if a['first'] == word]
            if not some and not never: continue   # it comes by chance, and the repeats below ask the same on purpose
            open_ = [a for a in some if a['fate'] in ('still no answer', 'not read')]; before = sum(a['was_there_before'] for a in some); found = [{'kind': 'lost_write' if a['fate'] == 'confirmed and not there' else 'sent_again', 'name': a['page'], 'what': f"{a['of']}: sent again: {a['fate']}{': '+str(a['why'])[:200] if a['why'] else ''}"} for a in some if a['fate'] != 'there once' and a not in open_]
            if word == 'refused': found += [{'kind': 'extra', 'name': w['page'], 'what': f"{f['j']['rehearsal']}: gbrain refused it, and it is there: {w.get('why', '')[:160]}"} for f in F.values() for w in f['refused_but_there']]+[{'kind': 'extra', 'name': x, 'what': f"{f['j']['rehearsal']}: a page that nobody saved"} for f in F.values() for x in f['extra']]
            right = f"all {len(some)} are there once"+(', and were nowhere before' if word == 'refused' else f'. The first try had saved {before} of them')
            stage(name, 'failed' if found else 'blocked' if open_ or not some else 'verified', f"{len(found)} of {len(some)} aren't right" if found else never if not some else f'{len(open_)} of {len(some)} still have no answer' if open_ else right, found, {'saves': len(some), **({'could_not_be_read': [named(a) for a in open_]} if open_ else {}), 'there_before': before, 'sent_again': dict(collections.Counter(a['fate'] for a in some)), 'what_gbrain_said': dict(collections.Counter(re.sub(r'[0-9a-f]{8}-[0-9a-f-]{27}', 'ID', w.get('why', ''))[:200] for f in F.values() for w in f['first'].values() if w['answer'] == word).most_common(5))})
    R = {n: j for n, j in J.items() if j['format'] == 'gbrain-repeat/1'}
    if R or any(n in WAYS for n in wanted):
        on_the_way = lambda n, r: {'kind': 'lost_on_the_way', 'name': f"{n}: {r['case']}", 'what': f"the way itself changed it, before anything was sent again. Before it: {json.dumps(r['before_the_change'], ensure_ascii=False)[:160]}. After it: {json.dumps(r['before'], ensure_ascii=False)[:200]}"}
        found, open_, seen = [], [f"{n}: {j['error']}" for n, j in R.items() if j['error']]+[f"{n} couldn't be recorded: {broken.get(n, 'nobody knows why')}" for n in wanted if n in WAYS and n not in R]+[f'{n}: {said}' for n, j in R.items() for said in tries_before(j)], {}
        for n, j in R.items():
            if not j['error']: open_ += [f'{n}: {c} was never tried' for c in STORY if c not in {r['case'] for r in j['rows']}]
            for r in j['rows']:
                if lost_on_the_way(r): found.append(on_the_way(n, r))   # whatever became of the repeat after it
                if not r['calls'] or not confirmed(r) or r['before'] is None or r['after'] is None or "can't be read" in json.dumps([r.get('before_the_change'), r['before'], r['after']]): open_.append(f"{n}: {r['case']} was not tried to the end"); continue
                kind, what = STORY[r['case']]; same = r['before'] == r['after']
                if same and any(not c['again'] or waits(c['again']) for c in r['calls']): open_.append(f"{n}: {r['case']}: the repeat was still waiting when the brain was looked at"); continue
                seen.setdefault(n, {})[r['case']] = 'unchanged' if same else 'changed'
                if not same: found.append({'kind': kind, 'name': f"{n}: {r['case']}", 'what': f"{what}. Before the repeat: {json.dumps(r['before'], ensure_ascii=False)[:160]}. After it: {json.dumps(r['after'], ensure_ascii=False)[:200]}"})
        # What also happens in a brain that never changed its engine has nothing to do with the move.
        stays = [n for n in seen if n in WAYS and not WAYS[n][1]]; calm = len(stays) == 2 and not any(x['name'].split(': ')[0] in stays for x in found); told = {}
        for x in found: told.setdefault(x['name'].split(': ')[0].removeprefix('repeat-').replace('-', ' '), []).append(x['what'].split('. ')[0])
        stage('a call sent again with its request_id changes nothing', 'failed' if found else 'blocked' if open_ or len(seen.keys() & WAYS.keys()) < len(WAYS) else 'verified', '. '.join(f"{w[0].upper()+w[1:]} {', '.join(x)}" for w, x in told.items())+('. While the brain stays on one engine nothing changes' if calm else '') if found else '; '.join(open_[:3]) or (f'only {len(seen.keys() & WAYS.keys())} of {len(WAYS)} brains were asked' if len(seen.keys() & WAYS.keys()) < len(WAYS) else f"{sum(map(len, seen.values()))} times in {len(seen)} brains"), found, {'brains': seen, 'open': open_})
    if to: part = to.with_name(to.name+'.part'); part.write_text(json.dumps({'schema': 'gbrain-release-proof/1', 'subject': {'revision': subject[0], 'engine_sha256': subject[1]}, 'stages': out}, indent=1, ensure_ascii=False)+'\n'); part.rename(to)
    for s in out: print(f"{s['status']:<11} {s['stage']}: {s['why']}", flush=True)
    have = {s['status'] for s in out}; return 1 if 'failed' in have else 3 if have != {'verified'} else 0

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); add = ap.add_argument; env = os.environ; check = bool(env.get('PROOF_STAGES'))
    add('--judge', type=lambda p: Path(p).resolve(), nargs='+')
    for name in ('checkout', 'engine', 'files', 'out', 'stages'): add('--'+name, type=lambda p: Path(p).resolve())
    add('--revision'); add('--engine-sha256'); add('--postgres-env'); add('--at-once', type=int, help='how many cases run side by side. 3 from Postgres, 1 from PGLite, where each brain is a database in the memory of its program'); add('--only', help='some cases, with commas between them'); o = ap.parse_args()
    if o.judge: return judge(o.judge, (o.revision, o.engine_sha256) if o.revision and o.engine_sha256 else None, o.stages)
    if check:
        o.checkout, o.engine, o.revision = Path(env['PROOF_CHECKOUT']).resolve(), Path(env['PROOF_ENGINE']).resolve(), env['PROOF_REVISION']; o.postgres_env = o.postgres_env or (env.get('DURING_POSTGRES') or 'DATABASE_URL' if env.get('PROOF_OLD_BRAIN') == 'postgres' else None)
        o.out = o.out or (Path(env['DURING_KEEP']).resolve().parent if env.get('DURING_KEEP') else Path(tempfile.mkdtemp(prefix='again-')))/'again'
    if missing := [n for n in ('checkout', 'engine', 'out', 'revision', *(() if check else ('files',))) if not getattr(o, n)]: ap.error('--'+' --'.join(missing)+' is needed')
    if o.postgres_env and not env.get(o.postgres_env): ap.error(f'{o.postgres_env} is empty')
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143)); o.out.mkdir(parents=True, exist_ok=True); db = 'postgres' if o.postgres_env else 'pglite'
    listed = [l.split('  ', 1) for l in o.files.read_text().splitlines() if not l.startswith('#')] if o.files else []; wrong = [n for h, n in listed if not (o.checkout/n).is_file() or sha((o.checkout/n).read_bytes()) != h]
    o.subject = {'commit': o.revision, 'kind': 'other' if wrong or not (listed or check) else 'full', 'version': (o.checkout/'VERSION').read_text().strip(), 'engine_sha256': sha(o.engine.read_bytes()), 'tree': {'files': len(listed), 'differ': len(wrong), 'which': wrong[:10]} if listed else 'compared by release-proof.ts'}
    def killed(name, stop, back, then):
        """On a fast machine a command can be over before the kill. Then once more, a quarter as late each time. Also once more when no save's engine had waited for the way back to end, or nobody had changed a page that was copied already, but never when anything is wrong."""
        late = early = 0
        for _ in range(int(env.get('AGAIN_TRIES') or 3)):
            sooner = [re.sub(r'\+(\d+)$', lambda m: f'+{int(m[1])//4**late+400*early}', x) for x in (stop, back)]; j = run_kill(o, name, *sooner, then)
            if is_wrong(follow(judge_of_saves(), j)) if not j['error'] else stays(j): break
            if NOTHING in (j['error'] or ''): early += 1; continue   # the kill came before the brain was closed, or after the last step: there was nothing to bring back, and every save was read and is right
            if j['error']: break
            if any(c['asked_to_stop'] and not c['signal'] for c in j['commands']): late += 1
            elif any(waited(j)) and ((changed := after_the_copy(j)) is None or len(changed) == 2): break
        return j
    cases = {**{n: (lambda name, a=a: killed(name, *a)) for n, *a in KILLS[db]}, **{n: (lambda name: run_repeat(o, name)) for n in WAYS}}; only = set(o.only.split(',')) if o.only else set(cases)
    if only-set(cases): ap.error(f"no such case: {', '.join(sorted(only-set(cases)))}. There are {', '.join(cases)}")
    broken, telling = {}, threading.Lock()
    def one(name):
        file = o.out/f'{name}.json'
        was = json.loads(file.read_text()) if file.exists() else None; was = was if was and was['revision'] == o.subject else None
        if was and stays(was): return
        began = time.monotonic()
        try: j = cases[name](name)
        except Exception as e: broken[name] = f'{type(e).__name__}: {e}'[:400]; print(f'            {name}: {broken[name]}', file=sys.stderr, flush=True); return
        # What an earlier try ended with is kept beside the new one. When it broke off, a second one that is right doesn't make that undone.
        if was: j['earlier_tries'] = [*was.get('earlier_tries', []), {'error': was['error'], 'never_finished': broke_off(was)}]
        elif name in broken: j['earlier_tries'] = [{'error': broken[name], 'never_finished': not re.search('ended with -9|psql: ', broken[name])}]   # it left no recording: gbrain init failed. What the machine ended or the server of the test refused isn't gbrain's
        part = o.out/f'{name}.part'; part.write_text(json.dumps(j, indent=1, ensure_ascii=False)+'\n'); part.rename(file); print(f"            recorded {name}, {time.monotonic()-began:.0f} s{': '+j['error'] if j['error'] else ''}", file=sys.stderr, flush=True)
        if check:
            with telling: so_far.say(env['PROOF_STAGES'], Path(__file__).resolve(), '--revision', o.revision, '--engine-sha256', o.subject['engine_sha256'], '--judge', o.out, '--stages', env['PROOF_STAGES']+'.part')
    some = [n for n in cases if n in only]; done = lambda n: (o.out/f'{n}.json').exists() and stays(json.loads((o.out/f'{n}.json').read_text()))
    with ThreadPoolExecutor(o.at_once or (3 if o.postgres_env else 1)) as pool: list(pool.map(one, some))
    # A small machine kills one of several brains. What didn't get to its end goes once more, alone.
    for n in some:
        if not done(n): one(n)
    got = judge([o.out], (o.revision, o.subject['engine_sha256']), o.out/'stages.json', some, broken)
    if check and (o.out/'stages.json').exists(): shutil.copy(o.out/'stages.json', env['PROOF_STAGES'])
    return got
if __name__ == '__main__': sys.exit(main())
