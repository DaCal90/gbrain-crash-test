#!/usr/bin/env python3
"""Does a fact that was replaced on the Rust engine still say what replaced it: after the way back, and after the next `gbrain dream`? Real commands, read as a user reads it, with `gbrain recall --supersessions`.
    python3 -I nightly.py --kit KIT --side NAME=TREE,ENGINE ... [--postgres-env DATABASE_URL]
The sentences are the kit's corrections: what a page of the made-up company said, and what it says instead. Three ways to have the old fact, each on a page of its own, and a fourth, private-beside-open, on the page of the first:
  holds-again  replaced before the move, and on the Rust engine somebody turns the page's table round: the first one holds again. It isn't listed as replaced then, and the other one names it. `named` means that
  open       said with `gbrain remember`, for everybody        private     the same, private        private-row   a private row in the facts table of the page's own text"""
import argparse, json, os, re, shutil, subprocess, sys, tempfile, time
from pathlib import Path
from urllib.parse import unquote, urlsplit, urlunsplit
ap = argparse.ArgumentParser(); ap.add_argument('--kit', required=True); ap.add_argument('--side', action='append', required=True); ap.add_argument('--postgres-env'); o = ap.parse_args(); server = os.environ[o.postgres_env] if o.postgres_env else None
fix = Path(o.kit)/'release-proof/fixture'; d = json.loads((fix/'corrections.json').read_text()); every = d if isinstance(d, list) else next(v for v in d.values() if isinstance(v, list)); one = {}
for c in every:
    if (fix/'before'/(c['page']+'.md')).is_file() and '|' not in c['was']+c['is']: one.setdefault(c['page'], c)
KINDS = ('open', 'private', 'private-row'); cases = list(zip(one.values(), KINDS))
# And a private one beside the open one, on the same page: that page's text changes on the Rust engine too.
cases += [(c, 'private-beside-open') for c in every if c['page'] == cases[0][0]['page'] and c is not cases[0][0] and '|' not in c['was']+c['is']][:1]
if len(cases) < 3: sys.exit(f'{len(cases)} pages with a correction, and 3 are needed')
TURNED = next((c for p, c in one.items() if all(p != d['page'] for d, _ in cases)), None)
ROW = '\n\n## Facts\n\n<!--- gbrain:facts:begin -->\n| # | claim | kind | confidence | visibility | notability | valid_from | valid_until | source | context |\n|---|-------|------|------------|------------|------------|------------|-------------|--------|---------|\n| 1 | {} | fact | 1.0 | private | medium | 2026-12-01 |  | the pattern book |  |\n<!--- gbrain:facts:end -->\n'
def pg(text):
    u = urlsplit(server); env = {k: v for k, v in os.environ.items() if not k.startswith('PG')} | {'PGDATABASE': unquote(u.path[1:]) or 'postgres'} | {k: unquote(str(v)) for k, v in (('PGHOST', u.hostname), ('PGPORT', u.port), ('PGUSER', u.username), ('PGPASSWORD', u.password)) if v}; r = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', text], env=env, capture_output=True, text=True)
    if r.returncode: raise RuntimeError('psql: '+r.stderr[:300])
for side in o.side:
    turned = TURNED; name, rest = side.split('=', 1); tree, engine = rest.split(','); engine = str(Path(engine).resolve()); base = f"crashtest_{os.environ.get('MOVE_CHECK_NUMBER', 'alone')}_night_{os.getpid()}_{name}_test"; home = Path(tempfile.mkdtemp(prefix='night-')); (home/'tmp').mkdir()
    env = {'PATH': os.environ['PATH'], 'HOME': str(home), 'GBRAIN_HOME': str(home), 'TMPDIR': str(home/'tmp'), 'TZ': 'UTC', 'NO_COLOR': '1', 'GBRAIN_SEARCH_ARMS': 'keyword', 'GBRAIN_RUST_NEXT_BIN': engine, **({'BUN_RUNTIME_TRANSPILER_CACHE_PATH': C} if (C := os.environ.get('BUN_RUNTIME_TRANSPILER_CACHE_PATH')) else {})}; hide = lambda t: t.replace(server or '\0', 'DATABASE').replace(str(home), 'HOME')
    def gbrain(*args, text=None, ok=True):
        p = subprocess.run(['bun', '--no-env-file', 'src/cli.ts', *args], cwd=tree, env=env, input=text, capture_output=True, text=True)
        if ok and p.returncode: raise RuntimeError(' '.join(args)[:90]+': '+(p.stderr+p.stdout)[-600:])
        return p
    tell = lambda p: json.loads(p.stdout[p.stdout.index('{'):p.stdout.rindex('}')+1])
    try:
        if server: pg(f'CREATE DATABASE "{base}"')
        gbrain('init', *(['--url', urlunsplit(urlsplit(server)._replace(path='/'+base))] if server else ['--pglite']), '--no-embedding', '--non-interactive')
        for c, k in cases:
            text = (fix/'before'/(c['page']+'.md')).read_text(); k == 'private-beside-open' or gbrain('put', c['page'], '--force', '--json', text=text+ROW.format(c['was']) if k == 'private-row' else text)
            if k != 'private-row': gbrain('remember', c['was'], '--entity', c['page'], '--provenance', 'the pattern book', '--visibility', 'world' if k == 'open' else 'private')
        if turned:
            gbrain('put', turned['page'], '--force', '--json', text=(fix/'before'/(turned['page']+'.md')).read_text()); say = lambda fact, *more: gbrain('remember', fact, '--entity', turned['page'], '--provenance', 'the pattern book', '--visibility', 'world', *more)
            say(turned['was']); say(turned['is'], '--replaces', str(next(f for f in tell(gbrain('recall', '--entity', turned['page'], '--json'))['facts'] if f['fact'] == turned['was'])['id']))
        gbrain('engine', 'move', '--to', str(home/'rust'), '--leave-out', 'proposals')
        for c, k in cases:
            old = next(f for f in tell(gbrain('recall', '--entity', c['page'], '--json'))['facts'] if c['was'][:40] in f['fact']); gbrain('remember', c['is'], '--entity', c['page'], '--provenance', 'the pattern book', '--visibility', 'world' if k == 'open' else 'private', '--replaces', str(old['id']))
        def table():
            page = gbrain('get', turned['page']); text = page.stdout[max(0, page.stdout.find('---\n')):].split('\n'); hit, seen = 0, []
            for i, line in enumerate(text):
                cells = [c.strip() for c in re.split(r'(?<!\\)\|', line)]
                if len(cells) < 12: continue
                seen.append(line)
                if cells[2] == f"~~{turned['was']}~~": cells[2], cells[8], cells[10] = turned['was'], '', ''; first = cells[1]; hit += 1
                elif cells[2] == turned['is'] and hit: cells[2], cells[10] = f"~~{turned['is']}~~", f'superseded by #{first}'; hit += 1
                else: continue
                text[i] = ' | '.join(cells).strip()
            return hit == 2, seen, '\n'.join(text), re.search(r'revision (\S+?):', page.stderr)
        if turned:
            whole, seen, text, revision = table()
            if whole: gbrain('put', turned['page'], '--expected-revision', revision[1], text=text)
            else:
                # It happens now and then, before the way back, and nobody knows why. The table is printed as it was then. Looking again only says whether the row comes later: the case counts as not asked.
                told, later, after = [f['fact'] for f in tell(gbrain('recall', '--entity', turned['page'], '--json'))['facts']], None, seen
                for s in range(1, 16):
                    time.sleep(1); now, after, _, _ = table()
                    if now: later = s; break
                print('MISSING ROW', json.dumps({'database': 'postgres' if server else 'pglite', 'side': name, 'page': turned['page'], 'table': seen, 'recall': told, 'whole_after_seconds': later, 'table_then': after})[:6000], flush=True); turned = None
        def look():
            log = tell(gbrain('recall', '--supersessions', '--json', '--limit', '100'))['facts']; out = []
            for c, k in cases:
                now = [f for f in tell(gbrain('recall', '--entity', c['page'], '--json'))['facts'] if c['is'][:60] in f['fact']]; was = [f for f in log if c['was'][:60] in f['fact']]; out.append('named' if was and now and str(was[0]['superseded_by']) == str(now[0]['id']) else 'another one named' if was and was[0].get('superseded_by') else 'not in the history' if not was else 'without a successor')
            if turned:
                was, now = ([f for f in some if f['fact'] == turned[k]] for some, k in ((log, 'is'), (tell(gbrain('recall', '--entity', turned['page'], '--json'))['facts'], 'was')))
                out.append('what holds is not found' if not now else 'listed as replaced, and it holds' if any(f['fact'] == turned['was'] for f in log) else 'not in the history' if not was else 'named' if str(was[0]['superseded_by']) == str(now[0]['id']) else 'another one named')
            return out
        b = gbrain('engine', 'back'); a = [look()]; ran = []
        for _ in range(2): d = gbrain('dream', '--phase', 'extract_facts', '--json', ok=False); ran.append([d.returncode, *(re.findall(r'"status": *"([a-z_]+)"', d.stdout)[:2]), *(re.findall(r'"(?:summary|warning|code|reason)": *"([^"]{0,160})', d.stdout)[:3])]); a.append(look())
        shown = [*cases, *([(turned, 'holds-again')] if turned else [])]
        texts = {k: re.findall(r'(?m)^\|.*'+re.escape(c['was'][:30])+r'.*\|$', gbrain('get', c['page'], '--json').stdout.replace('\\n', '\n'))[:1] for c, k in shown}
        for i, (c, k) in enumerate(shown): print('NIGHT', json.dumps({'database': 'postgres' if server else 'pglite', 'side': name, 'old_fact': k, 'page': c['page'], 'after_the_return': a[0][i], 'after_dream': a[1][i], 'after_dream_again': a[2][i], 'row': (texts[k] or ['-'])[0][-90:]}), flush=True)
        print('DREAM', name, ran, flush=True)
        if any(result[0] != 0 for result in ran):print('DREAM ERROR', name, [result[0] for result in ran], flush=True)
    except Exception as x: print('NOTHING', name, hide(f'{type(x).__name__}: {x}')[:900], flush=True)
    finally:
        subprocess.run([engine, 'stop', str(home/'rust')], capture_output=True); shutil.rmtree(home, ignore_errors=True); server and pg(f'DROP DATABASE IF EXISTS "{base}" WITH (FORCE)')
