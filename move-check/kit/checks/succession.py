#!/usr/bin/env python3
"""Does a fact that was put right still name the one that took its place, once the brain is back? Asked of Postgres itself, with psql: not of gbrain, and not of parity_check.py.

For release-proof.ts --postgres-env NAME --corrections --check "succession=python3 -I checks/succession.py". It reads the table `facts` and the text of the pages in two copies of one
database, right before `gbrain engine move` and right after `gbrain engine back` (PROOF_POSTGRES_BEFORE, PROOF_POSTGRES_RETURNED), and the corrections that were made (PROOF_CORRECTIONS).
When nobody saved on the Rust engine (PROOF_REHEARSAL is this-run-still), every column of every fact has to be as it was. It writes PROOF_STAGES. Needs psql and Python 3.11.
"""
import hashlib, json, os, re, subprocess, sys
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

def ask(where, sql):
    """Rows as JSON. The address goes into the environment, so nobody sees it on the command line."""
    u = urlsplit(where); env = {k: v for k, v in os.environ.items() if not k.startswith('PG')} | {'PGTZ': 'UTC', 'PGOPTIONS': '-c default_transaction_read_only=on', 'PGDATABASE': unquote(u.path[1:])}
    for name, value in (('PGHOST', parse_qs(u.query).get('host', [u.hostname])[0]), ('PGPORT', u.port), ('PGUSER', u.username), ('PGPASSWORD', u.password)):
        if value: env[name] = unquote(str(value))
    ran = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', sql], env=env, capture_output=True, text=True)
    if ran.returncode: sys.exit('psql: '+ran.stderr.strip()[:300])
    return [json.loads(line) for line in ran.stdout.splitlines()]

def facts(where): return {f['id']: f for f in ask(where, 'SELECT to_jsonb(f) FROM facts f ORDER BY id')}
def struck(where, page, claim):
    """What the table in the page's own text says about a claim that was replaced: the number of the row that took its place there."""
    text = ask(where, "SELECT to_jsonb(p.compiled_truth) FROM pages p WHERE slug = '%s' AND deleted_at IS NULL" % page.replace("'", "''"))
    for line in (text[0] if text else '').splitlines():
        if line.startswith('|') and claim in line.replace('\\|', '|') and (found := re.search(r'superseded by #(\d+)', line)): return int(found[1])
    return None

def one(rows, page, text):
    found = [f for f in rows.values() if f['source_markdown_slug'] == page and f['fact'] == text]
    return found[0] if len(found) == 1 else None

def main():
    before, returned = (os.environ.get(f'PROOF_POSTGRES_{n}') for n in ('BEFORE', 'RETURNED')); still = os.environ.get('PROOF_REHEARSAL', '').endswith('-still')
    subject = {'revision': os.environ['PROOF_REVISION'], 'engine_sha256': hashlib.sha256(Path(os.environ['PROOF_ENGINE']).read_bytes()).hexdigest()}; stages = []
    end = lambda: Path(os.environ['PROOF_STAGES']).write_text(json.dumps({'schema': 'gbrain-release-proof/1', 'subject': subject, 'stages': stages}))
    if not before or not returned: stages.append({'stage': 'links', 'status': 'not_run', 'why': 'this check asks Postgres, and the old brain is none. checks/rows.sh looks at the same thing on both'}); return end()
    if not os.environ.get('PROOF_CORRECTIONS'): stages.append({'stage': 'links', 'status': 'not_run', 'why': 'nothing was put right: start release-proof.ts with --corrections'}); return end()
    a, b = facts(before), facts(returned); made = json.loads(Path(os.environ['PROOF_CORRECTIONS']).read_text())['facts']
    def links(name, rows, where, pairs):
        findings, seen = [], []
        for c in pairs:
            was, now = one(rows, c['page'], c['was']), one(rows, c['page'], c['is']); said = struck(where, c['page'], c['was'])
            row = {'page': c['page'], 'told': c['told'], 'corrected': c['corrected'], 'was': was and was['id'], 'is': now and now['id'], 'superseded_by': was and was['superseded_by'], 'ended': bool(was and was['expired_at']), 'page_says_row': said, 'row_of_the_new_one': now and now['row_num']}; seen.append(row)
            if not was or not now: findings.append({'kind': 'missing', 'name': c['page'], 'what': f"{'the replaced' if not was else 'the new'} fact isn't there once: {json.dumps(c['was' if not was else 'is'])}"}); continue
            if was['superseded_by'] == now['id'] and was['expired_at']: continue
            if not was['expired_at']: findings.append({'kind': 'still_valid', 'name': c['page'], 'what': f"facts {was['id']} was replaced by {now['id']} and hasn't ended"}); continue
            findings.append({'kind': 'link_lost' if was['superseded_by'] is None else 'link_wrong', 'name': c['page'], 'what': f"facts {was['id']} was replaced by facts {now['id']}, ended, and superseded_by is {json.dumps(was['superseded_by'])}. "
                + (f"The page's own text says \"superseded by #{said}\", and row {said} is facts {now['id']}" if said is not None and said == now['row_num'] else f"The page's own text says row {said}, and the new fact is row {now['row_num']}")})
        stages.append({'stage': name, 'status': 'failed' if findings else 'verified' if pairs else 'not_run', 'why': f'{len(pairs) - len(findings)} of {len(pairs)} replaced facts name what took their place', 'findings': findings, 'evidence': {'facts': seen}})
    old, new = ([c for c in made if c['corrected'] == side] for side in ('before', 'on_rust'))
    links('put right before the move: the link before it', a, before, old); links('put right before the move: the link after the way back', b, returned, old)
    if still:
        differ = [{'kind': 'missing' if i not in b else 'extra' if i not in a else 'differs', 'name': f'facts {i}', 'what': ', '.join(sorted(k for k in set(a.get(i, {})) | set(b.get(i, {})) if a.get(i, {}).get(k) != b.get(i, {}).get(k)))} for i in sorted(a.keys() | b.keys()) if a.get(i) != b.get(i)]
        stages.append({'stage': 'nobody saved: every column of every fact is as before', 'status': 'failed' if differ else 'verified', 'findings': differ, 'evidence': {'facts': len(a), 'columns': len(next(iter(a.values()), {}))}})
    else: links('put right on the Rust engine: the link after the way back', b, returned, new)
    end()
main()
