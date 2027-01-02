#!/usr/bin/env python3
"""Facts, dates, links, tags and replacements, before and after `gbrain engine move` and `gbrain engine back`, as gbrain itself answers.
For release-proof.ts: --check "compare=python3 -I -B checks/compare/compare.py". Alone: compare.py --checkout GBRAIN --engine GBRAIN_ENGINE [--postgres-env NAME] --keep FILE
Two new brains take the same steps. `trip` moves to the Rust engine and comes back, `stay` never leaves the old one: what is wrong in both isn't the move's.
Both are asked the same at five moments, only with commands that both engines have. The recording goes to FILE, and judge.py says of each difference whether something is lost.
It asks what checks/told doesn't: links, timeline dates, how a page arrived, which pages are marked private and what is said on them, tags that look like something else, and tags, links and facts that somebody took away or named by mistake. One page is saved by an agent over MCP, because gbrain keeps its links apart from those of `gbrain put`. Everything in these brains is made up."""
import argparse, contextlib, hashlib, json, os, re, shutil, subprocess, sys, tempfile, threading, time, unicodedata, uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote, urlsplit, urlunsplit
sys.path.insert(0, str(Path(__file__).resolve().parent)); from judge import FORMAT, PHASES, stages_of   # -I leaves this folder out
E = os.environ

# What gbrain's own guide on the move says that it doesn't bring along yet. Without the sentence it is no named limit any more.
GUIDE = {'save_dates': "When it was changed on the Rust engine isn't brought along yet"}

QUICK = bool(E.get('COMPARE_QUICK'))   # the release check of move-check.ts
ACCENT, ACCENT_SAYS, GONE = 'people/zoë-brandt', 'Zoë Brandt paints the tails.', 'companies/south-mill-old'
PATIENCE = 300   # seconds for one save that gbrain has accepted: longer than any that was seen, and the run still ends

# A page with links to two people who have no page yet. One gets hers before the move, the other after it. An old brain connects such a link at its next `gbrain dream`. On the Rust engine nobody looks for it again.
WAITING, LATE = 'products/storm-kite', {'to a page that was made later, before the move': ('people/rae-dunn', 'Rae Dunn'), 'to a page that was made later, after the move': ('people/lou-ferris', 'Lou Ferris')}

# Who marked a page private. `access: confidential` is an older label: the old engine closes only that page with it and shows what was made from it, the Rust engine marks it private and closes both. Nobody touches these on the Rust engine, so each has to come back as it was.
MARKS = {
    'products/dye-recipe': ('access: confidential', 'The recipe has three parts of madder.'),
    'notes/dye-day': ('derived_from: [products/dye-recipe]', 'We dyed forty tails with [[people/wren-oakley]] in one day.'),
    'notes/bank-letter': ('visibility: private', 'The bank wants to see the books in May.'),
    'notes/bank-day': ('derived_from: [notes/bank-letter]', 'We went to the bank in the morning.'),
}

# The same with a link, as an editor writes it: gbrain reads `derived_from` so since 229221c24fda, and each engine has a program of its own for it. The owner sees no mark on such a page, so an agent is asked whether it can read it. An older gbrain doesn't read these links, and its two engines agree on that.
LINKED = {
    'a page made from a private one, which it names with a wikilink': ('notes/bank-visit', 'derived_from: "[[notes/bank-letter|The letter]]"', 'We asked the bank for another year.'),
    'a page made from a private one, which it names with a Markdown link': ('notes/bank-call', 'derived_from: "[The letter](bank-letter.md)"', 'The bank called before noon.'),
}
LINKED_LATER = 'a page made on Rust from a private one, which it names with a wikilink', ('notes/bank-plan', 'derived_from: [[notes/bank-letter]]', 'We pay the bank back by autumn.')

# What is said on the page that is closed on the Rust engine and open again at home. Nobody touches it there, so everything on it has to be as it was, and the open fact open.
CLOSED, CLOSED_HAS = 'notes/dye-day', (['colour'], [('2025-06-07', 'forty tails were dyed')]); ON_CLOSED = {'open': 'Forty tails need two pots of dye.', 'private': 'The copper pots belong to the dye house.'}; CLOSED_PAIR = ['Silk costs nine crowns.', 'Silk costs ten crowns.']
# Tags that YAML or a command line could read as something else.
ODD, ODD_TAGS = 'products/label-kite', ['2026', '007', 'true', 'été', 'C++', 'red, blue', "it's"]
# An agent replaces a fact and gives the number of one about something else. docs/protocol/MEMORY_VERBS_v1.md refuses that, so the fact goes on.
# Since 0.60.898.0 the Rust engine ends it all the same, and its answer says which fact and about which page (docs/reference/engines-internals.md, `replaced_fact_of_another`). Said so, it is gbrain's own rule and nobody loses it unawares. Without that word it is a fault.
NAMED = 'named by mistake, for a fact about something else'
PACKING, MISTAKEN, MISTAKE = 'notes/packing', 'Orders are packed on Monday.', 'The barrel is oiled on Tuesday.'
# A fact whose row somebody struck out by hand, and that is saved again later. The old row says nothing of what took its place, so the move may take it for a private one. The valid one has the same words and is still everybody's, also once its page is saved again.
AGAIN, SAID_AGAIN = 'notes/pier', 'The pier is closed on Sundays.'

class Cannot(Exception):
    """gbrain says by name that this engine doesn't have the command."""

def named_in(answer, beside, slug):
    """The pages that gbrain names where it says that it doesn't have `slug`: in its answer, or in the lines `Error` and `Fix` beside it. Its guides and its source files are no pages."""
    def words(v): return ' '.join(words(i) for k, i in v.items() if not k.startswith('docs')) if isinstance(v, dict) else ' '.join(map(words, v)) if isinstance(v, list) else str(v)
    same = lambda t: unicodedata.normalize('NFC', t); text = re.sub(r'\w+://\S+', ' ', same(' '.join([words(answer), *re.findall(r'(?m)^(?:Error|Fix)\b.*$', beside)])))
    return [n for n in dict.fromkeys(m.rstrip('.-').removesuffix('.md') for m in re.findall(r'(?<![\w/.~-])[\w.-]+(?:/[\w.-]+)+', text)) if n.casefold() != same(slug).casefold()]

def page(title, kind, text, tags=(), days=(), date=None):
    head = [f'title: {title}', f'type: {kind}', *([f'date: {date}'] if date else []), *([f"tags: [{', '.join(tags)}]"] if tags else [])]
    return '---\n' + '\n'.join(head) + f'\n---\n{text}\n' + ('\n## Timeline\n\n' + ''.join(f'- **{d}** | Workshop diary - {t}\n' for d, t in days) if days else '')

PEOPLE = {f'people/{s}': page(t, 'person', f'{t} works with the kite workshop.') for s, t in (
    ('orla-finch', 'Orla Finch'), ('tam-rowe', 'Tam Rowe'), ('ivo-marsh', 'Ivo Marsh'), ('nell-ashby', 'Nell Ashby'), ('sol-verrin', 'Sol Verrin'), ('wren-oakley', 'Wren Oakley'), ('pia-lund', 'Pia Lund'), ('mara-quill', 'Mara Quill'), ('ben-tarn', 'Ben Tarn'))}
PLACES = {f'companies/{s}': page(t, 'company', f'{t} is on the quay.') for s, t in (('north-mill', 'North Mill'), ('south-mill', 'South Mill'), ('dye-house', 'Dye House'), ('cord-works', 'Cord Works'))}
KITES = {
    'products/harbour-kite': page('Harbour Kite', 'product', 'The first pattern was drawn by [[people/orla-finch]] in one evening.', ['spring'], [('1987-02-03', 'the first Harbour Kite flew'), ('2026-03-04', 'the pattern was drawn again')], '2024-05-06'),
    'products/meadow-kite': page('Meadow Kite', 'product', 'The tail was the idea of [[people/tam-rowe]] and nobody else.', ['spring', 'long tail'], [('2025-07-08', 'the tail was made longer')], '2024-06-07'),
    'products/gull-kite': page('Gull Kite', 'product', 'The wings are cut by [[people/nell-ashby]] by hand.', ['spring', 'autumn'], [('2025-01-15', 'the wings were cut'), ('2025-02-16', 'the wings were cut once more')]),
    'products/pocket-kite': page('Pocket Kite', 'product', 'It folds into a pocket.'),
    'products/cliff-kite': page('Cliff Kite', 'product', 'The frame was tried by [[people/bea-holm]] on the cliff.'),
    'products/lantern-kite': page('Lantern Kite', 'product', 'The lamp was fitted by [[people/pia-lund]] in winter.', [], [('2025-11-12', 'the lamp was fitted')]),
}
AGENTS = 'products/box-kite'; AGENTS_LINKS = ('people/mara-quill', 'people/ben-tarn')
AGENTS_PAGE = page('Box Kite', 'product', 'The box was glued by [[people/mara-quill]] twice.\n\nThe string was wound by [[people/ben-tarn]] once.')
WORDS = {  # the sentences of the facts, by what the case is
    'open, nobody touches it': 'The Harbour Kite needs a wind of at least eight knots.', 'private, nobody touches it': 'The buyer in the old town pays after sixty days.',
    'with a bar, quotes and a number': 'The label reads "3 | 4 mm" and costs 1.250,75 crowns.', 'not in English': 'Il filo dell’aquilone è più corto di così, città di Żółć 風.',
    'said on Rust': 'The Meadow Kite is sold with a spare tail.', 'private, said on Rust': 'The dye house raises its prices in March.',
    'forgotten before the move': 'The Gull Kite has a wooden frame.', 'forgotten on Rust': 'The Pocket Kite comes in nine colours.',
}
CHAIN = ['The workshop opens at seven.', 'The workshop opens at eight.', 'The workshop opens at nine.']; CHAIN_RUST = ['The shop closes at five.', 'The shop closes at six.', 'The shop closes at half past six.']; OLD_PAIR = ['Reels hold sixty metres.', 'Reels hold eighty metres.']

def ended(said, fact, page, new_page):
    """Whether gbrain says itself, in its answer to a save, that exactly this fact of exactly this page has ended. It names both in the sentence of its notice, or in fields of their own. The new fact and its page may be named too. A word about any other fact or page says nothing about this one."""
    for n in said.get('notices') or []:
        if not isinstance(n, dict) or n.get('code') != 'replaced_fact_of_another': continue
        why = str(n.get('why') or ''); field = lambda *names: [str(n[k]) for k in names if isinstance(n.get(k), (str, int))]
        # On the Rust engine the number of a fact looks like 0ffed94f-2a9b82. A word after "fact" without a digit is none, unless it is the very one.
        facts = {v for v in (*re.findall(r'(?i)\bfact #?([\w-]+)', why), *field('fact', 'fact_id', 'id', 'replaced'), str(said.get('replaced'))) if v == fact or re.fullmatch(r'(?=.*\d)[\w-]+', v)}
        pages = {p.rstrip('.').removesuffix('.md') for p in (*re.findall(r'[\w.-]+(?:/[\w.-]+)+', why), *field('page', 'slug', 'entity', 'about'))}
        if facts-({str(said.get('id'))}-{fact}) == {fact} and pages-{new_page} == {page}: return True
    return False

class Side:
    def __init__(self, name, tree, engine, server):
        self.name, self.tree, self.engine, self.server = name, tree, engine, server
        self.home = Path(tempfile.mkdtemp(prefix=f'compare-{name}-')); (self.home/'tmp').mkdir(); self.base = f"crashtest_{E.get('MOVE_CHECK_NUMBER', 'alone')}_compare_{os.getpid()}_{name}_test"
        self.cases, self.looks, self.back, self.broke, self.notes, self.told = {}, [], None, None, [], set()
        self.env = {'PATH': E['PATH'], 'HOME': str(self.home), 'GBRAIN_HOME': str(self.home), 'TMPDIR': str(self.home/'tmp'), 'TZ': 'UTC', 'NO_COLOR': '1', 'GBRAIN_SEARCH_ARMS': 'keyword', 'GBRAIN_RUST_NEXT_BIN': engine, 'GIT_CONFIG_GLOBAL': '/dev/null', **({'BUN_RUNTIME_TRANSPILER_CACHE_PATH': C} if (C := E.get('BUN_RUNTIME_TRANSPILER_CACHE_PATH')) else {})}
    def hide(self, t): return t.replace(self.server or '\0', 'DATABASE').replace(str(self.home), 'HOME').replace(self.engine, 'GBRAIN_ENGINE')
    def run(self, *a, text='', until=None):
        p = subprocess.run(['bun', '--no-env-file', 'src/cli.ts', *a], cwd=self.tree, env=self.env, input=text, capture_output=True, text=True); found = None
        # On a slow machine a save can be accepted and not done yet. gbrain says to send the same again under the same number, which saves it once.
        pending = p.returncode == 10 and 'write_pending' in p.stdout+p.stderr and re.search(r'request_id"?:? "?([0-9a-f-]{36})', p.stdout+p.stderr); until = until or time.time()+PATIENCE
        if pending and time.time() < until: time.sleep(2); return self.run(*(a if '--request-id' in a else (*a, '--request-id', pending[1])), text=text, until=until)
        for m in re.finditer(r'(?m)^[\[{]', p.stdout):
            try: found = json.JSONDecoder().raw_decode(p.stdout[m.start():])[0]; break
            except ValueError: pass
        if isinstance(found, dict) and found.get('code') == 'engine_capability_missing': raise Cannot(a[0])
        if p.returncode: x = RuntimeError(self.hide(f"{' '.join(a)[:120]} ended with {p.returncode}: {(p.stdout+p.stderr).strip()[-500:]}")); x.answer, x.beside, x.whole = found, p.stderr, p.stdout+p.stderr; raise x
        return found if found is not None else {}
    # Saves
    def put(self, slug, text): self.run('put', slug, '--force', '--json', text=text)
    def change(self, slug, old, new):
        """As an agent changes a page: read the whole file, change that part, send it back."""
        got = self.run('get', slug, '--include-content', '--json')
        if got['content'].count(old) != 1: raise RuntimeError(f'{slug}: {old!r} is there {got["content"].count(old)} times')
        self.run('put', slug, '--expected-revision', got['revision'], '--json', text=got['content'].replace(old, new))
    @contextlib.contextmanager
    def connected(self):
        """An agent, connected over MCP: call(tool, ...) says whether it worked, and the text. What gbrain writes beside its answers is in self.heard."""
        self.heard = self.home/'serve.txt'
        with open(self.heard, 'w') as heard: p = subprocess.Popen(['bun', '--no-env-file', 'src/cli.ts', 'serve'], cwd=self.tree, env=self.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=heard, text=True)
        late = threading.Timer(2*PATIENCE, p.kill); late.start(); n = 0
        def send(**what): p.stdin.write(json.dumps({'jsonrpc': '2.0', **what})+'\n'); p.stdin.flush()
        def ask(method, **params):
            nonlocal n; n += 1; send(id=n, method=method, params=params)
            for l in p.stdout:
                try: d = json.loads(l)
                except ValueError: continue
                if d.get('id') == n: return d.get('result') or {'isError': True, 'content': [{'text': json.dumps(d.get('error'))}]}
            raise RuntimeError('gbrain serve ended before it answered')
        def call(tool, **a): r = ask('tools/call', name=tool, arguments=a); return not r.get('isError'), '\n'.join(c.get('text') or '' for c in r['content'])
        try: ask('initialize', protocolVersion='2025-06-18', capabilities={}, clientInfo={'name': 'an agent', 'version': '1'}); send(method='notifications/initialized'); yield call
        finally:
            late.cancel(); p.stdin.close()
            try: p.wait(30)
            except subprocess.TimeoutExpired: p.kill(); p.wait()
    def agent(self, slug, text, linked):
        """As an agent saves a page: over MCP, and it stays connected until gbrain has worked out the links of the page. `linked`: whether the page is to link to each of these then."""
        with self.connected() as call:
            there, now = call('get_page', slug=slug); until = time.time()+PATIENCE
            a = {'slug': slug, 'content': text, 'request_id': str(uuid.uuid4()), **({'expected_revision': re.search(r'"revision": ?"([^"]+)"', now)[1]} if there else {})}
            while True:
                ok, said = call('put_page', **a); pending = 'write_pending' in said or re.search(r'"(?:state|status)": ?"pending"', said)
                if ok and not pending: break
                if not pending or time.time() > until: raise RuntimeError(self.hide(f'an agent saves {slug}: {said[-500:]}'))
                time.sleep(2)
            while (waits := any((f'"{slug}"' in call('get_backlinks', slug=to)[1]) != want for to, want in linked.items())) and time.time() < until: time.sleep(1)
            # gbrain works the links out after the save, and may put a page off. It says so only beside its answers.
            if waits: said = [l.strip()[:300] for l in self.heard.read_text(errors='replace').splitlines() if slug in l]; self.notes.append(self.hide(f"{PATIENCE} seconds after an agent saved {slug}, its links weren't those of its text. gbrain wrote of it: {' / '.join(said[-2:]) or 'nothing'}"))
    def reads(self, *slugs):
        """Which of these pages an agent can read. One that is closed to it is `not found`, and anything else is an error and no answer."""
        out = {}
        with self.connected() as call:
            for slug in slugs: ok, said = call('get_page', slug=slug); out[slug] = 'an agent can read it' if ok else 'closed to an agent' if 'not_found' in said else self.hide(said[-200:])
        return out
    def remember(self, text, *more, entity='products/harbour-kite'): return self.run('remember', text, '--entity', entity, '--provenance', 'the workshop diary', '--source', 'default', '--json', *more)
    def id(self, text): return str(next(f['id'] for f in self.run('recall', '--json', '--limit', '100')['facts'] if f['fact'] == text))
    # What is expected from now on. `want` None: whatever the brain that stayed answers.
    def case(self, subject, name, ask, want): self.cases[subject, name] = (ask, want)
    def links(self, name, to, *want): self.case('links', name, ['backlinks', to], [list(w) for w in want])
    def days(self, name, slug, *want): self.case('dates', name, ['days', slug], sorted([d, t] for d, t in want))
    def tags(self, name, slug, *want): self.case('tags', name, ['tags', slug], sorted(want))
    def fact(self, name, text, there): self.case('facts', name, ['fact', text], 1 if there else 0)
    def replaced(self, name, *chain): self.case('replacements', name, ['chain', *chain], [*[[t, n] for t, n in zip(chain, chain[1:])], [chain[-1], None]])
    def first_saved_there(self): self.case('pages', f'{ACCENT}, first saved on the Rust engine', ['name', ACCENT, ACCENT_SAYS], 'it opens')
    # Questions, with commands that both engines have
    def answers(self):
        seen, agents = {}, {}
        def once(*a):
            if a not in seen: seen[a] = self.run(*a, '--json')
            return seen[a]
        def every(*more): return once('recall', '--limit', '100', *more)['facts']
        def ask(kind, *arg):
            if kind == 'backlinks': return sorted([r['from_slug'], r.get('link_type') or '', r.get('valid_from') or None, r.get('valid_until') or None] for r in once('backlinks', arg[0]))
            if kind == 'from': return sorted({r['from_slug'] for r in once('backlinks', arg[0])})
            if kind == 'words': said = ' '.join(' '.join((r.get('context') or '').split()) for r in once('backlinks', arg[0])); return arg[1] if arg[1] in said else said[:160]
            if kind == 'edges': return sorted([e['slug'], e['type'], e.get('since'), e.get('until')] for e in once('entity', arg[0])['card']['edges'] if e['direction'] == 'out')
            if kind == 'days': return sorted([e['event_ts'][:10], e['text']] for e in once('entity-timeline', arg[0])['events'] if e['kind'] == 'timeline')
            if kind == 'date': return str(once('get', arg[0])['frontmatter'].get('date') or '')[:10]
            if kind == 'mark': return 'marked private' if once('get', arg[0])['frontmatter'].get('visibility') == 'private' else 'no mark'
            if kind == 'agent':
                if not agents: agents.update(self.reads(*[q[1] for q, _ in self.cases.values() if q[0] == 'agent']))
                if 'agent' not in agents[arg[0]]: raise RuntimeError(agents[arg[0]])
                return agents[arg[0]]
            if kind == 'arrival': head = once('get', arg[0])['frontmatter']; return [*(f'{k}: {head[k]}' for k in ('source_kind', 'ingested_via') if head.get(k)), *(['ingested_at'] if head.get('ingested_at') else [])]
            if kind == 'opens':
                try: return 'it opens' if arg[1] in str(once('get', arg[0], '--include-content')['content']) else 'it has another text'
                except RuntimeError as x:
                    if 'page_not_found' in str(x): return "it isn't there"
                    raise
            if kind == 'name':
                # Two things are right: the page opens by the name that it was saved with, or gbrain names another page, which opens and has the text that was saved. What can't be read is an error here, and then nobody knows.
                def at(slug):
                    try: got = self.run('get', slug, '--include-content', '--json')
                    except RuntimeError as x:
                        said = getattr(x, 'answer', None)
                        if isinstance(said, dict) and 'page_not_found' in (said.get('code'), said.get('error')): return None, named_in(said, x.beside, slug)
                        raise
                    if not isinstance(got, dict) or not isinstance(got.get('content'), str): raise RuntimeError(f"gbrain's answer to `get {slug}` can't be read")
                    return 'it opens' if re.sub(r'\A---\n.*?\n---\n', '', got['content'], count=1, flags=re.S).strip() == arg[1] else 'it has another text', []
                own, names = at(arg[0]); others, unread = [], None
                if own: return own
                for other in names:
                    try: there = at(other)[0]
                    except Exception as x: unread = x; continue
                    if there == 'it opens': return there
                    others.append(f'{other}, which gbrain names, '+('has another text' if there else "isn't there either"))
                if unread: raise unread
                return ', and '.join(["it isn't there", *others])
            if kind == 'tags': return sorted(once('get', arg[0]).get('tags') or [])
            if kind == 'tagged': return sorted(p['slug'] for p in once('list', '--tag', arg[0]))
            if kind == 'fact': return sum(f['fact'] == arg[0] for f in every())
            if kind == 'who': return ' and '.join(f['visibility'] for f in every() if f['fact'] == arg[0]) or 'it is not there'
            if kind == 'about': return sorted(f['fact'] for f in once('recall', arg[0], '--limit', '100')['facts'])
            if kind == 'chain':
                all_ = {f['id']: f for f in every('--include-expired')}; out = []
                for t in arg: by = [all_[i].get('superseded_by') for i in all_ if all_[i]['fact'] == t]; out.append([t, (all_[by[0]]['fact'] if by[0] in all_ else f'fact {by[0]}, which is not there') if len(by) == 1 and by[0] is not None else None if len(by) == 1 else f'it is there {len(by)} times'])
                return out
            raise KeyError(kind)
        out = []
        for (subject, name), (question, want) in self.cases.items():
            one = {'subject': subject, 'case': name, 'ask': question, 'want': want, **({'told': 'replaced_fact_of_another'} if (subject, name) in self.told else {})}
            try: one['got'] = ask(*question)
            except Cannot as x: one['cannot'] = str(x)
            except Exception as x: one['error'] = self.hide(f'{type(x).__name__}: {x}')[:300]
            out.append(one)
        if QUICK: return out
        # Reading commands of the old engine. Where the Rust engine says that it doesn't have one, that is a limit and no loss.
        for name in ('links', 'timeline', 'tags', 'history'):
            try: self.run(name, 'products/harbour-kite', '--json')
            except Cannot: out.append({'subject': 'commands', 'case': f'gbrain {name}', 'cannot': name})
            except Exception as x: out.append({'subject': 'commands', 'case': f'gbrain {name}', 'error': self.hide(str(x))[:300]})
            else: out.append({'subject': 'commands', 'case': f'gbrain {name}', 'want': 'an answer', 'got': 'an answer'})
        return out
    def nightly(self):
        """The whole nightly run, on the engine that has the brain now. The old engine connects a link to a page that came later in it. None, or what gbrain says where it can't."""
        try: self.run('dream', '--json')
        except Cannot: return 'the engine says that it doesn\'t have it'
        except Exception: return 'it ends with an error'
    def late(self, moment, night=None):
        """Whether the links that waited for their page are there, and the answer goes to the look of that moment. It may take gbrain a while, so it has ten seconds."""
        for name in LATE:
            one = {'subject': 'late links', 'case': name, 'ask': ['from', LATE[name][0]], 'want': [WAITING], **({'nightly': night} if night else {})}; until = time.time()+10
            try:
                while (got := sorted({r['from_slug'] for r in self.run('backlinks', LATE[name][0], '--json')})) != one['want'] and time.time() < until: time.sleep(1)
                one['got'] = got
            except Cannot as x: one['cannot'] = str(x)
            except Exception as x: one['error'] = self.hide(f'{type(x).__name__}: {x}')[:300]
            self.looks[PHASES.index(moment)]['answers'].append(one)
    def look(self): self.looks.append({'phase': PHASES[len(self.looks)], 'at': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'answers': self.answers()})
    def before(self):
        for slug, text in {**PEOPLE, **PLACES, **KITES}.items(): self.put(slug, text)
        self.run('link-add', 'people/ivo-marsh', 'companies/north-mill', '--link-type', 'works_at', '--valid-from', '2019-04-01', '--json'); self.run('link-add', 'people/sol-verrin', 'companies/south-mill', '--link-type', 'works_at', '--valid-from', '2015-01-01', '--valid-until', '2021-06-30', '--json')
        self.agent(AGENTS, AGENTS_PAGE, {to: True for to in AGENTS_LINKS})
        # gbrain writes into the header of a page how it arrived. Nobody else does, so whatever the brain that stayed says is right.
        self.case('arrivals', 'of a page that an agent saved and changes on Rust', ['arrival', AGENTS], None); self.case('arrivals', 'of a page that nobody changes on Rust', ['arrival', 'companies/north-mill'], None)
        (first, name), (second, _) = LATE.values(); self.put(WAITING, page('Storm Kite', 'product', f'The bridle was tied by [[{first}]] and the tail by [[{second}]].')); self.put(first, page(name, 'person', f'{name} ties the bridles.'))
        for slug, (line, text) in MARKS.items(): self.put(slug, page(slug.split('/')[1].replace('-', ' ').capitalize(), 'note', text, *(CLOSED_HAS if slug == CLOSED else ())).replace('type: note\n', f'type: note\n{line}\n'))
        # On the Rust engine the page with the older label has a mark itself, and the guide says so. That is no question here.
        for name, slug, want in (('a page made from one with an older label', 'notes/dye-day', 'no mark'), ('a page that its owner marked', 'notes/bank-letter', 'marked private'), ('a page made from one that its owner marked', 'notes/bank-day', 'no mark')): self.case('private marks', name, ['mark', slug], want)
        for name, one in LINKED.items(): self.made_from(name, *one)
        for who, text in ON_CLOSED.items(): self.remember(text, *(['--visibility', 'private'] if who == 'private' else []), entity=CLOSED); self.case('facts', f'{who}, on a page that is closed on Rust only', ['who', text], 'private' if who == 'private' else 'world')
        self.remember(CLOSED_PAIR[0], entity=CLOSED); self.remember(CLOSED_PAIR[1], '--replaces', self.id(CLOSED_PAIR[0]), entity=CLOSED); self.replaced('on a page that is closed on Rust only', *CLOSED_PAIR)
        self.days('timeline of a page that is closed on Rust only', CLOSED, ('2025-06-07', 'forty tails were dyed')); self.tags('of a page that is closed on Rust only', CLOSED, 'colour'); self.case('links', 'from a page that is closed on Rust only', ['from', 'people/wren-oakley'], [CLOSED])
        self.put(ODD, page('Label Kite', 'product', 'It has many labels.', [json.dumps(t, ensure_ascii=False) for t in ODD_TAGS])); self.tags('that look like something else', ODD, *ODD_TAGS)
        for t in ODD_TAGS: self.case('tags', f'list --tag "{t}"', ['tagged', t], [ODD])
        self.put(PACKING, page('Packing', 'note', 'How orders leave the workshop.')); self.remember(MISTAKEN, entity=PACKING); self.fact(NAMED, MISTAKEN, True)
        self.put(AGAIN, page('Pier', 'note', 'Where the kites are tried.')); self.remember(SAID_AGAIN, entity=AGAIN); self.change(AGAIN, f'| {SAID_AGAIN} |', f'| ~~{SAID_AGAIN}~~ |'); self.remember(SAID_AGAIN, entity=AGAIN); self.case('facts', 'struck out by hand once and saved again', ['who', SAID_AGAIN], 'world')
        self.run('timeline-add', 'people/wren-oakley', '2026-06-07', 'Wren taught the first class', '--json')
        for t in ('festival', 'festival-extra'): self.run('tag', 'products/lantern-kite', t)
        self.run('untag', 'products/lantern-kite', 'festival-extra')
        M = 'mentions'
        self.links('in the text, nobody touches the page', 'people/orla-finch', ('products/harbour-kite', M, None, None)); self.links('in the text, another line changes on Rust', 'people/tam-rowe', ('products/meadow-kite', M, None, None))
        self.links('in the text, taken out on Rust', 'people/nell-ashby', ('products/gull-kite', M, None, None)); self.links('put into the text on Rust', 'companies/cord-works')
        self.links('on a page that is deleted on Rust and restored', 'people/pia-lund', ('products/lantern-kite', M, None, None))
        self.case('links', 'made by hand, with a first day, nobody touches the page', ['edges', 'people/ivo-marsh'], [['companies/north-mill', 'works_at', '2019-04-01', None]])
        self.case('links', 'made by hand, already over, the page changes on Rust', ['edges', 'people/sol-verrin'], None)
        for name, to in zip(('taken out on Rust', 'another line changes on Rust'), AGENTS_LINKS): self.case('links', f'on a page that an agent saved, {name}', ['from', to], [AGENTS])
        for who, kite, name in (('people/orla-finch', 'products/harbour-kite', 'nobody touches the page'), ('people/tam-rowe', 'products/meadow-kite', 'another line changes on Rust'), ('people/pia-lund', 'products/lantern-kite', 'the page is deleted on Rust and restored')):
            sentence = next(l for l in KITES[kite].split('\n') if who in l); self.case('links', f'the words around it, {name}', ['words', who, sentence], sentence)
        self.days('timeline, nobody touches the page', 'products/harbour-kite', ('1987-02-03', 'the first Harbour Kite flew'), ('2026-03-04', 'the pattern was drawn again')); self.days('timeline, a line comes on Rust', 'products/meadow-kite', ('2025-07-08', 'the tail was made longer'))
        self.days('timeline, a line goes and one gets another day on Rust', 'products/gull-kite', ('2025-01-15', 'the wings were cut'), ('2025-02-16', 'the wings were cut once more')); self.days('timeline, line added by command', 'people/wren-oakley', ('2026-06-07', 'Wren taught the first class'))
        self.days('timeline, the first line comes on Rust', 'products/pocket-kite'); self.days('timeline of a page that is deleted on Rust and restored', 'products/lantern-kite', ('2025-11-12', 'the lamp was fitted'))
        self.case('dates', "the page's own date, nobody touches it", ['date', 'products/harbour-kite'], '2024-05-06'); self.case('dates', "the page's own date, changed on Rust", ['date', 'products/meadow-kite'], '2024-06-07')
        self.tags('from the header, nobody touches the page', 'products/harbour-kite', 'spring'); self.tags('from the header, another line changes on Rust', 'products/meadow-kite', 'spring', 'long tail'); self.tags('one is taken out on Rust', 'products/gull-kite', 'spring', 'autumn')
        self.tags('added by command, and one taken away by command before the move', 'products/lantern-kite', 'festival'); self.tags('the first one comes on Rust', 'products/pocket-kite')
        self.case('tags', 'list --tag spring', ['tagged', 'spring'], ['products/gull-kite', 'products/harbour-kite', 'products/meadow-kite']); self.case('tags', 'list --tag "long tail"', ['tagged', 'long tail'], ['products/meadow-kite'])
        for name, text in WORDS.items():
            if 'said on Rust' in name: continue
            self.remember(text, *(['--visibility', 'private'] if name.startswith('private') else [])); self.fact(name, text, True)
        self.run('forget', self.id(WORDS['forgotten before the move']), '--json'); self.fact('forgotten before the move', WORDS['forgotten before the move'], False)
        for text in (OLD_PAIR[0], CHAIN[0]): self.remember(text, entity='companies/dye-house')
        for old, new in (OLD_PAIR, CHAIN[:2]): self.remember(new, '--replaces', self.id(old), entity='companies/dye-house')
        self.replaced('before the move, nobody touches it', *OLD_PAIR); self.replaced('one before the move and one on Rust', *CHAIN[:2])
    def work(self):
        self.change('products/meadow-kite', 'and nobody else.', 'and nobody else.\n\nIt is sold in a paper sleeve.'); self.change('products/meadow-kite', '2024-06-07', '2024-06-09'); self.case('dates', "the page's own date, changed on Rust", ['date', 'products/meadow-kite'], '2024-06-09')
        self.run('timeline-add', 'products/meadow-kite', '2026-08-09', 'the paper sleeve came', '--json'); self.days('timeline, a line comes on Rust', 'products/meadow-kite', ('2025-07-08', 'the tail was made longer'), ('2026-08-09', 'the paper sleeve came'))
        self.change('products/gull-kite', 'by [[people/nell-ashby]] by hand', 'by hand'); self.links('in the text, taken out on Rust', 'people/nell-ashby')
        self.agent(AGENTS, AGENTS_PAGE.replace('by [[people/mara-quill]] twice', 'twice'), dict(zip(AGENTS_LINKS, (False, True)))); self.case('links', 'on a page that an agent saved, taken out on Rust', ['from', AGENTS_LINKS[0]], [])
        self.change('products/gull-kite', '- **2025-01-15** | Workshop diary - the wings were cut\n', ''); self.change('products/gull-kite', '2025-02-16', '2025-02-18'); self.days('timeline, a line goes and one gets another day on Rust', 'products/gull-kite', ('2025-02-18', 'the wings were cut once more'))
        self.change('products/pocket-kite', 'It folds into a pocket.', 'It folds into a pocket. The cord comes from [[companies/cord-works]] in Brindle.'); self.links('put into the text on Rust', 'companies/cord-works', ('products/pocket-kite', 'mentions', None, None))
        self.run('timeline-add', 'products/pocket-kite', '2026-09-10', 'the first Pocket Kite was sold', '--json'); self.days('timeline, the first line comes on Rust', 'products/pocket-kite', ('2026-09-10', 'the first Pocket Kite was sold'))
        self.put('people/bea-holm', page('Bea Holm', 'person', 'Bea Holm tries new frames.')); self.case('links', 'to a page that is only made on Rust', ['backlinks', 'people/bea-holm'], None); self.case('arrivals', 'of a page that is only made on Rust', ['arrival', 'people/bea-holm'], None)
        late, name = list(LATE.values())[1]; self.put(late, page(name, 'person', f'{name} sews the tails.'))
        gone = self.run('delete', 'products/lantern-kite', '--expected-revision', self.run('get', 'products/lantern-kite', '--json')['revision'], '--json')
        # The old engine wants to know which state is brought back. The Rust engine doesn't ask, and refuses the option.
        self.run('restore', 'products/lantern-kite', '--json', *(['--expected-revision', gone['revision']] if self.name == 'stay' else []))
        self.change('people/sol-verrin', 'works with the kite workshop.', 'worked with the kite workshop for years.')
        for name in ('said on Rust', 'private, said on Rust'): self.remember(WORDS[name], *(['--visibility', 'private'] if name.startswith('private') else [])); self.fact(name, WORDS[name], True)
        self.run('forget', self.id(WORDS['forgotten on Rust']), '--json'); self.fact('forgotten on Rust', WORDS['forgotten on Rust'], False)
        self.remember(CHAIN[2], '--replaces', self.id(CHAIN[1]), entity='companies/dye-house'); self.replaced('one before the move and one on Rust', *CHAIN)
        self.remember(CHAIN_RUST[0], entity='companies/cord-works')
        for old, new in zip(CHAIN_RUST, CHAIN_RUST[1:]): self.remember(new, '--replaces', self.id(old), entity='companies/cord-works')
        self.replaced('both on Rust', *CHAIN_RUST)
        try:
            number = self.id(MISTAKEN); said = self.remember(MISTAKE, '--replaces', number, entity='products/pocket-kite')
            if ended(said, number, PACKING, 'products/pocket-kite'): self.told.add(('facts', NAMED))
        except RuntimeError as x:
            if not re.search('replaces_entity_mismatch|replaces_cross_page', getattr(x, 'whole', str(x))): raise
        self.change(AGAIN, 'Where the kites are tried.', 'Where the kites are tried in spring.')
        name, one = LINKED_LATER; self.made_from(name, *one)
        # The Rust engine takes a tag away that goes from the header, as somebody asked. The old one keeps it, moved or not, and `gbrain engine back` names that page.
        self.retag('products/gull-kite', ['spring']); self.tags('one is taken out on Rust', 'products/gull-kite', 'spring'); self.case('tags', 'list --tag spring', ['tagged', 'spring'], ['products/gull-kite', 'products/harbour-kite', 'products/meadow-kite'])
        self.retag('products/pocket-kite', ['small']); self.tags('the first one comes on Rust', 'products/pocket-kite', 'small')
    def made_from(self, name, slug, line, text):
        self.put(slug, page(slug.split('/')[1].replace('-', ' ').capitalize(), 'note', text).replace('type: note\n', f'type: note\n{line}\n')); self.case('private marks', name, ['agent', slug], None)
    def retag(self, slug, tags):
        got = self.run('get', slug, '--include-content', '--json'); _, head, body = got['content'].split('---\n', 2); lines, out, skip = head.split('\n'), [], False
        for l in lines:
            if l.startswith('tags:'): skip = True; continue
            if skip and re.match(r'\s*-\s', l): continue
            skip = False; out.append(l)
        self.run('put', slug, '--expected-revision', got['revision'], '--json', text='---\n'+'\n'.join([f"tags: [{', '.join(tags)}]", *out])+'---\n'+body)
    def start(self):
        """Its brain, and nothing in it yet. What stops this is said by `go`."""
        try:
            if self.server: self.pg(f'CREATE DATABASE "{self.base}"')
            self.run('init', *(['--url', urlunsplit(urlsplit(self.server)._replace(path='/'+self.base))] if self.server else ['--pglite']), '--no-embedding', '--non-interactive')
        except Exception as x: self.broke = x
        return self
    def all(self):
        self.before(); self.look()
        if self.name == 'trip': self.run('engine', 'move', '--to', str(self.home/'rust'), '--json', '--leave-out', 'proposals')
        self.look(); moved = self.name == 'trip'
        self.work(); self.look()
        if moved: self.late(PHASES[2], self.nightly())   # the other one is asked after its nightly run too, below
        if self.name == 'trip': b = self.run('engine', 'back', '--json'); self.back = {'held': [f"{h.get('name')}: {h.get('how')}" for h in (b.get('brought_back') or {}).get('held') or []]}
        self.look(); self.run('dream', '--phase', 'extract_facts', '--json'); self.look()
        # A whole dream comes last, so that it changes no other answer. The brain that stayed has the links from then on, and that is what the one on the Rust engine should have told.
        self.run('dream', '--json')
        if not moved: self.late(PHASES[2])
        self.late(PHASES[4])
    def quick(self):
        """For the release check: the same brains and the same work, and asked only once the brain is back, then once more after the part of `gbrain dream` that reads the facts again. What is wrong both times stays wrong."""
        self.before(); self.put(GONE, page('South Mill, the old one', 'company', 'The old South Mill is on the quay.'))
        # An agent asks for what its owner marked private.
        self.case('private marks', 'a page that its owner marked private, asked for by an agent', ['agent', 'notes/bank-letter'], 'closed to an agent')
        if self.name == 'trip': self.run('engine', 'move', '--to', str(self.home/'rust'), '--json', '--leave-out', 'proposals')
        self.work(); self.put(ACCENT, page('Zoë Brandt', 'person', ACCENT_SAYS)); self.first_saved_there()
        self.case('pages', 'a page that was deleted on Rust and restored', ['opens', 'products/lantern-kite', 'The lamp was fitted by'], 'it opens'); self.run('delete', GONE, '--expected-revision', self.run('get', GONE, '--json')['revision'], '--json'); self.case('pages', f'{GONE}, deleted on Rust', ['opens', GONE, 'is on the quay'], "it isn't there")
        if self.name == 'trip': b = self.run('engine', 'back', '--json'); self.back = {'held': [f"{h.get('name')}: {h.get('how')}" for h in (b.get('brought_back') or {}).get('held') or []]}
        self.cases = {k: v for k, v in self.cases.items() if k[0] in ('pages', 'facts', 'dates', 'tags', 'replacements', 'private marks') or v[0][0] == 'edges'}   # and the links that somebody made by hand, which stand in no text. The rest is for --full
        # An agent that connects makes gbrain read its facts again, and that puts a missing successor back. So what an agent can see is asked last.
        self.cases = dict(sorted(self.cases.items(), key=lambda one: one[1][0][0] == 'agent'))
        now = lambda: datetime.now(timezone.utc).isoformat(timespec='seconds'); self.looks.append({'phase': PHASES[3], 'at': now(), 'answers': (first := self.answers())})
        if self.name == 'stay': return
        self.cases = {(a['subject'], a['case']): self.cases[a['subject'], a['case']] for a in first if a.get('got') != a['want'] or 'got' not in a}; self.run('dream', '--phase', 'extract_facts', '--json'); self.looks.append({'phase': PHASES[4], 'at': now(), 'answers': self.answers()})
    def pg(self, text):
        u = urlsplit(self.server); env = {k: v for k, v in E.items() if not k.startswith('PG')} | {'PGDATABASE': unquote(u.path[1:]) or 'postgres'} | {k: unquote(str(v)) for k, v in (('PGHOST', u.hostname), ('PGPORT', u.port), ('PGUSER', u.username), ('PGPASSWORD', u.password)) if v}
        r = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', text], env=env, capture_output=True, text=True)
        if r.returncode: raise RuntimeError('psql: '+r.stderr[:300])
    def go(self):
        why = None
        try:
            if self.broke: raise self.broke
            (self.quick if QUICK else self.all)()
        except Exception as x: why = self.hide(f'{type(x).__name__}: {x}')[:900]
        finally:
            subprocess.run([self.engine, 'stop', str(self.home/'rust')], capture_output=True); shutil.rmtree(self.home, ignore_errors=True)
            if self.server: self.pg(f'DROP DATABASE IF EXISTS "{self.base}" WITH (FORCE)')
        return {'stopped_by': why, 'back': self.back, **({'notes': self.notes} if self.notes else {}), 'looks': self.looks}

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--checkout', default=E.get('PROOF_CHECKOUT')); ap.add_argument('--engine', default=E.get('PROOF_ENGINE')); ap.add_argument('--postgres-env', default=E.get('DURING_POSTGRES')); ap.add_argument('--keep', default=E.get('COMPARE_KEEP')); o = ap.parse_args()
    if not o.checkout or not o.engine: ap.error('--checkout and --engine are needed')
    tree, engine, server = Path(o.checkout).resolve(), str(Path(o.engine).resolve()), E.get(o.postgres_env or ''); began = time.time()
    # release-proof.ts names the old brain. An address that happens to be there doesn't make a PGLite run a Postgres one, and without an address a Postgres run is no PGLite one.
    old = E.get('PROOF_OLD_BRAIN') or ('postgres' if o.postgres_env else 'pglite'); server = server if old == 'postgres' else None
    if old == 'postgres' and not server: sys.exit('the old brain is Postgres, and no address of a server was given (--postgres-env)')
    # `init --pglite` takes 1.3 GB for a moment, everything after it less than 0.5. So both brains are made first, one after the other: at the same time, one was killed where a machine has 5.
    both = [Side(n, tree, engine, server).start() for n in ('stay', 'trip')]
    with ThreadPoolExecutor(2) as two: sides = dict(zip(('stay', 'trip'), two.map(Side.go, both)))
    # Where one was killed all the same, or stopped before it was asked anything, both go once more, one after the other. The first try stays in the recording whole, and is judged too.
    first_try = {n: s['stopped_by'] for n, s in sides.items() if s['stopped_by'] and (not s['looks'] or ' ended with -9' in s['stopped_by'])}
    before = sides
    if first_try: sides = {n: Side(n, tree, engine, server).start().go() for n in ('stay', 'trip')}
    said = {'format': FORMAT, 'revision': E.get('PROOF_REVISION'), 'engine_sha256': hashlib.sha256(Path(engine).read_bytes()).hexdigest(), 'old_brain': 'postgres' if server else 'pglite', 'began': datetime.fromtimestamp(began, timezone.utc).isoformat(timespec='seconds'), 'seconds': round(time.time()-began, 1),  **({'first_try_stopped_by': first_try, 'first_try': {'stopped_by': first_try, 'sides': before}} if first_try else {}), 'sides': sides}
    guide = tree/'docs/guides/move-to-rust-engine.md'; guide = ' '.join(guide.read_text().split()) if guide.is_file() else ''
    said['guide_names'] = {name: text in guide for name, text in GUIDE.items()}
    if o.keep: Path(o.keep).write_text(json.dumps(said, indent=1, ensure_ascii=False)+'\n')
    stages = stages_of(said)
    if E.get('PROOF_STAGES'): Path(E['PROOF_STAGES']).write_text(json.dumps({'schema': 'gbrain-release-proof/1', 'subject': {'revision': E['PROOF_REVISION'], 'engine_sha256': said['engine_sha256']}, 'stages': stages}, ensure_ascii=False))
    for s in stages: print(f"{s['status']:<11} {s['stage']}: {s['why']}", *[f"\n    {f['kind']}: {f['name']}: {f['what']}" for f in s.get('findings', [])])
if __name__ == '__main__': main()
