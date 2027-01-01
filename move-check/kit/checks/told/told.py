#!/usr/bin/env python3
"""Dates, tags and replaced facts as gbrain itself tells them: before the move, on the Rust engine, after the way back and after the next `gbrain dream`.
For release-proof.ts --check "told=python3 -I checks/told/told.py". Alone: told.py --checkout GBRAIN --engine GBRAIN_ENGINE [--postgres-env NAME] --keep FILE
With --postgres-env the variable NAME has the address of a test server. PROOF_OLD_BRAIN says whether this run is about Postgres or PGLite; alone, NAME does.
checks/rows.sh holds the rows of both stores against each other. This asks `recall`, `list --tag` and `get`, as a person or an agent does, because a row can be right and the answer wrong.
The same steps run in two brains of its own: `trip` goes over and back, `stay` never leaves the old engine. What is wrong in both isn't the move's.
Writes what was said and told to FILE (TOLD_KEEP), and what judge.py makes of it to PROOF_STAGES. Sentences and pages are those of the made-up company in release-proof/fixture."""
import argparse, hashlib, json, os, re, shutil, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import unquote, urlsplit, urlunsplit
sys.path.insert(0, str(Path(__file__).resolve().parent)); from judge import STAGES, stages_of   # -I leaves this folder out
E = os.environ; ap = argparse.ArgumentParser(); ap.add_argument('--checkout', default=E.get('PROOF_CHECKOUT')); ap.add_argument('--engine', default=E.get('PROOF_ENGINE')); ap.add_argument('--postgres-env', default=E.get('DURING_POSTGRES')); ap.add_argument('--keep', default=E.get('TOLD_KEEP'))
o = ap.parse_args(); tree, engine, fix = Path(o.checkout).resolve(), str(Path(o.engine).resolve()), Path(__file__).resolve().parents[2]/'release-proof/fixture'; old, of = E.get('PROOF_OLD_BRAIN') or ('postgres' if o.postgres_env else 'pglite'), E.get('PROOF_REHEARSAL') or 'this-run'
# release-proof.ts names the old brain, and with --old-brain both it asks for each of the two in turn. An address that happens to be there doesn't make a PGLite run a Postgres one, and without an address a Postgres run is no PGLite one.
server = E.get(o.postgres_env or '') if old == 'postgres' else None; keep = Path(o.keep) if o.keep else None
if keep and (of.endswith(('-pglite', '-postgres')) or '-pglite-' in of or '-postgres-' in of): keep = keep.with_name(f'{keep.stem}-{old}{keep.suffix}')
def hand_in(stages, engine_sha256):
    if E.get('PROOF_STAGES'): Path(E['PROOF_STAGES']).write_text(json.dumps({'schema': 'gbrain-release-proof/1', 'subject': {'revision': E['PROOF_REVISION'], 'engine_sha256': engine_sha256}, 'stages': stages}, ensure_ascii=False))
    for s in stages: print(f"{s['status']:<9} {s['stage']}: {s['why']}", *[f"\n    {f['kind']}: {f['name']}: {f['what']}" for f in s.get('findings') or []])
def sentences():
    """Whole sentences of the guides. One that names a page could be linked to it, and then it wouldn't be about nobody."""
    seen = {}
    for p in sorted((fix/'before').rglob('*.md')):
        for line in re.sub(r'```.*?```', '', p.read_text(), flags=re.S).split('\n'):
            for s in [] if re.match(r'\s*([#|>\-*0-9]|---)', line) else re.split(r'(?<=[.])\s+', line.strip()):
                if 40 <= len(s) <= 130 and s[0].isupper() and s[-1] == '.' and not re.search(r'[|~<>*\[\]`"\\]', s): seen.setdefault(s.lower(), s)
    return list(seen.values())
TEXTS = sentences(); PAGES = [str(p.relative_to(fix/'before'))[:-3] for p in sorted((fix/'before').rglob('*.md')) if not p.read_text().startswith('---')]
if len(TEXTS) < 30 or len(PAGES) < 5: sys.exit(f'{len(TEXTS)} sentences and {len(PAGES)} pages, and 30 and 5 are needed')
def pg(text):
    u = urlsplit(server); env = {k: v for k, v in E.items() if not k.startswith('PG')} | {'PGDATABASE': unquote(u.path[1:]) or 'postgres'} | {k: unquote(str(v)) for k, v in (('PGHOST', u.hostname), ('PGPORT', u.port), ('PGUSER', u.username), ('PGPASSWORD', u.password)) if v}
    r = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', text], env=env, capture_output=True, text=True)
    if r.returncode: raise RuntimeError('psql: '+r.stderr[:300])

class Killed(RuntimeError): pass
class Side:
    def __init__(self, name):
        self.name, self.looks, self.facts, self.tags, self.back, self.broke = name, [], [], {}, None, None; self.home = Path(tempfile.mkdtemp(prefix=f'told-{name}-')); (self.home/'tmp').mkdir(); self.base = f"crashtest_{E.get('MOVE_CHECK_NUMBER', 'alone')}_told_{os.getpid()}_{name}_test"; self.next = iter(TEXTS)
        self.env = {'PATH': E['PATH'], 'HOME': str(self.home), 'GBRAIN_HOME': str(self.home), 'TMPDIR': str(self.home/'tmp'), 'TZ': 'UTC', 'NO_COLOR': '1', 'GBRAIN_SEARCH_ARMS': 'keyword', 'GBRAIN_RUST_NEXT_BIN': engine, 'GIT_CONFIG_GLOBAL': '/dev/null', **({'BUN_RUNTIME_TRANSPILER_CACHE_PATH': C} if (C := E.get('BUN_RUNTIME_TRANSPILER_CACHE_PATH')) else {})}
    def hide(self, t): return t.replace(server or '\0', 'DATABASE').replace(str(self.home), 'HOME').replace(engine, 'GBRAIN_ENGINE')
    def run(self, *a, text=''):
        p = subprocess.run(['bun', '--no-env-file', 'src/cli.ts', *a], cwd=tree, env=self.env, input=text, capture_output=True, text=True)
        if p.returncode == -9: raise Killed(f"{' '.join(a)[:120]} was killed from outside (signal 9), as a machine does that has no memory left")
        if p.returncode: raise RuntimeError(self.hide(f"{' '.join(a)[:120]} ended with {p.returncode}: {(p.stdout+p.stderr).strip()[-500:]}"))
        for m in re.finditer(r'(?m)^[\[{]', p.stdout):
            try: return json.JSONDecoder().raw_decode(p.stdout[m.start():])[0]
            except ValueError: pass
        return {}
    def say(self, theme, case, private=False, page=0, more=(), replaces=None, ends=None, **note):
        """One fact. `ends`: seconds from now, for one that is meant to run out during the run."""
        text = next(self.next); began = time.time(); d = self.run('remember', text, '--entity', PAGES[page], '--provenance', 'the pattern book', '--json', '--source', 'default', *(['--visibility', 'private'] if private else []), *(['--replaces', str(self.id(replaces))] if replaces else []), *more)
        self.facts.append({'theme': theme, 'case': case, 'text': text, 'id': d.get('id'), 'said': len(self.looks), 'until': d.get('valid_until'), 'since': more[more.index('--valid-from')+1] if '--valid-from' in more else None, 'ends': began+ends if ends else None, **note}); return self.facts[-1]
    def id(self, fact):
        """As an agent has it: from the answer, and from a new `recall` once the brain has moved, because the other engine counts anew."""
        return fact['id'] if fact['said'] == len(self.looks) else next(f['id'] for f in self.run('recall', '--json', '--limit', '100')['facts'] if f['fact'] == fact['text'])
    def replaced(self, case, old, **k):
        new = self.say('replaced', case, replaces=old, **k); old |= {'case': case, 'by': new['text'], 'replaced': len(self.looks)}
    def put(self, page, tags): self.run('put', PAGES[page], '--force', '--json', text=(f"---\ntags: [{', '.join(tags)}]\n---\n" if tags else '')+(fix/'before'/(PAGES[page]+'.md')).read_text()); self.tags[PAGES[page]] = sorted(tags)
    def look(self, phase):
        keep = ('id', 'fact', 'valid_from', 'valid_until', 'expired_at', 'superseded_by', 'visibility'); at = time.time(); facts = lambda *a: [{k: f.get(k) for k in keep} for f in self.run('recall', '--json', '--limit', '100', *a)['facts']]
        self.looks.append({'phase': phase, 'at': at, 'told': facts(), 'all': facts('--include-expired'), 'want': dict(self.tags), 'list': {t: sorted(p['slug'] for p in self.run('list', '--tag', t, '--json')) for t in ('team', 'late')}, 'get': {p: sorted(self.run('get', p, '--json').get('tags') or []) for p, tags in self.tags.items() if tags}})
    def work(self, where):
        at = lambda **k: (datetime.now(timezone.utc)+timedelta(**k)).strftime('%Y-%m-%dT%H:%M:%SZ')
        self.say('dates', f'--ttl 12h, said {where}', more=['--ttl', '12h']); self.say('dates', f'private, --ttl 30d, said {where}', private=True, more=['--ttl', '30d'])
        self.say('dates', f'--ttl with a day and a time, said {where}', more=['--ttl', at(days=20, hours=5)]); self.say('dates', f'--valid-from with a time, said {where}', more=['--valid-from', '2026-11-03T14:25:40Z'])
        for private, n in ((False, 1), (True, 2)): kind = 'private' if private else 'open'; self.replaced(f'{kind}, both said {where}', self.say('replaced', '', private=private, page=n), private=private, page=n)
        self.guess = lambda w: self.say('replaced', f"a guess that names what the user said, {w}", replaces=self.say('replaced', f"what the user said, before a guess {w}", page=3, more=['--content-origin', 'user_said']), page=3, more=['--content-origin', 'inferred']); self.guess(where)
    def start(self):
        """Its brain, and nothing in it yet. What stops this is said by `go`."""
        try:
            if server: pg(f'CREATE DATABASE "{self.base}"')
            self.run('init', *(['--url', urlunsplit(urlsplit(server)._replace(path='/'+self.base))] if server else ['--pglite']), '--no-embedding', '--non-interactive')
        except Exception as x: self.broke = x
        return self
    def all(self):
        self.put(0, ['team']); [self.put(n, []) for n in (1, 2, 3)]; self.run('tag', PAGES[1], 'team'); self.tags[PAGES[1]] = ['team']; self.work('before')
        # Said before and put right on the Rust engine: one for everybody, a private one, and a private one on a page where an open one is put right too.
        across = [(case, private, n, self.say('replaced', '', private=private, page=n)) for case, private, n in (('open, said before and replaced on Rust', False, 1), ('private, said before and replaced on Rust', True, 2), ('private beside an open one, said before and replaced on Rust', True, 1))]
        for case, *_ , f in across: f['case'] = case
        self.say('dates', 'a limit that runs out on Rust', more=['--ttl', '75s'], ends=75); over = time.time()+76; self.look('before the move')
        if self.name == 'trip': self.run('engine', 'move', '--to', str(self.home/'rust'), '--json', '--leave-out', 'proposals')
        self.look('on Rust, right after the move'); self.work('on Rust'); [self.replaced(case, f, private=private, page=n) for case, private, n, f in across]
        self.put(0, ['late', 'team']); self.put(4, ['late', 'team'])   # A tag taken out of that line stays on the old engine, moved or not. So nobody takes one out here.
        time.sleep(max(0, over-time.time())); self.look('on Rust, after some work')
        if self.name == 'trip': self.back = {'held': [f"{h.get('name')}: {h.get('how')}" for h in (self.run('engine', 'back', '--json').get('brought_back') or {}).get('held') or []]}
        self.look('after the way back'); self.run('dream', '--phase', 'extract_facts', '--json'); self.look('after gbrain dream')
    def go(self):
        why, killed = None, False
        try:
            if self.broke: raise self.broke
            self.all()
        except Exception as x: why, killed = self.hide(f'{type(x).__name__}: {x}')[:900], isinstance(x, Killed)
        finally:
            try: subprocess.run([engine, 'stop', str(self.home/'rust')], capture_output=True)
            except OSError as x: why = why or f'the engine program can\'t be started: {x.strerror}'
            shutil.rmtree(self.home, ignore_errors=True)
            try: server and pg(f'DROP DATABASE IF EXISTS "{self.base}" WITH (FORCE)')
            except RuntimeError as x: why = why or self.hide(f'the database {self.base} is still there: {x}')
        return {'stopped_by': why, 'killed': killed, 'back': self.back, 'facts': self.facts, 'looks': self.looks}
if __name__ == '__main__':
    began, its_sha256 = time.time(), hashlib.sha256(Path(engine).read_bytes()).hexdigest()
    if old == 'postgres' and not server: hand_in([{'stage': name, 'status': 'blocked', 'why': 'the old brain is Postgres, and no address of a server was given (--postgres-env)'} for name in STAGES.values()], its_sha256); sys.exit(0)
    # With --still each check is asked for again, after the same brain went without a save. These brains are its own, so a second time would show the same and take minutes.
    if of.endswith('-still') and keep and keep.is_file():
        said = json.loads(keep.read_text())
        if (said['engine_sha256'], said['revision'], said['old_brain']) == (its_sha256, E.get('PROOF_REVISION'), old): hand_in([{**s, 'evidence': {**s['evidence'], 'judged_again': 'the recording of this run, made for the way before'}} for s in stages_of(said)], its_sha256); sys.exit(0)
    # `init --pglite` takes 1.3 GB for a moment, everything after it less than 0.5. So both brains are made first, one after the other: at the same time, one was killed where a machine has 5.
    both = [Side(n).start() for n in ('stay', 'trip')]
    with ThreadPoolExecutor(2) as two: sides = dict(zip(('stay', 'trip'), two.map(Side.go, both)))
    # Where one was killed all the same, or stopped before it was asked anything, both go once more, one after the other. The first try stays in the recording whole, and is judged too.
    first_try = {n: s['stopped_by'] for n, s in sides.items() if s['killed'] or (s['stopped_by'] and not s['looks'])}
    before = sides
    if first_try: sides = {n: Side(n).start().go() for n in ('stay', 'trip')}
    said = {'format': 'gbrain-told/1', 'revision': E.get('PROOF_REVISION'), 'engine_sha256': its_sha256, 'old_brain': 'postgres' if server else 'pglite', 'began': datetime.fromtimestamp(began, timezone.utc).isoformat(timespec='seconds'), 'seconds': round(time.time()-began, 1), **({'first_try_stopped_by': first_try, 'first_try': {'stopped_by': first_try, 'sides': before}} if first_try else {}), 'sides': sides}
    if keep: keep.write_text(json.dumps(said, indent=1, ensure_ascii=False)+'\n')
    hand_in(stages_of(said), its_sha256)
