#!/usr/bin/env python3
"""Is what exporters/export-old.ts wrote what is in the database? Every table is read once more with psql, and every row is compared: not through gbrain, and not by counting alone.

    python3 -I export_check.py SNAPSHOT.jsonl NAME      NAME: the environment variable with the address of the database. Exit code 0: the same, 1: not.
"""
import collections, hashlib, json, os, subprocess, sys
from urllib.parse import parse_qs, unquote, urlsplit
md5 = lambda text: hashlib.md5(text.encode(), usedforsecurity=False).hexdigest()
load = lambda text: json.loads(text, parse_float=str, parse_int=str); canon = lambda value: json.dumps(value, sort_keys=True, ensure_ascii=False)

def psql(where, sql):
    u = urlsplit(where); env = {k: v for k, v in os.environ.items() if not k.startswith('PG')} | {'PGTZ': 'UTC', 'PGOPTIONS': '-c default_transaction_read_only=on -c extra_float_digits=1', 'PGDATABASE': unquote(u.path[1:])}
    for name, value in (('PGHOST', parse_qs(u.query).get('host', [u.hostname])[0]), ('PGPORT', u.port), ('PGUSER', u.username), ('PGPASSWORD', u.password)):
        if value: env[name] = unquote(str(value))
    ran = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', sql], env=env, capture_output=True, text=True)
    if ran.returncode: sys.exit('psql: '+ran.stderr.strip()[:300])
    return ran.stdout.split('\n')[:-1]

def main():
    path, name = sys.argv[1:]; where = os.environ[name]; said, wrote, ends = None, collections.defaultdict(list), None
    with open(path, encoding='utf-8') as lines:
        for line in lines:
            one = load(line)
            if 'header' in one: said = one['header']['tables']
            elif 'end' in one: ends = int(one['end']['rows'])
            else: wrote[one['table']].append(one['row'])
    tables = psql(where, "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition ORDER BY 1"); wrong, rows, whole = [], 0, 0
    if sorted(said) != sorted(tables): wrong.append(f'the tables differ: {sorted(set(said) ^ set(tables))[:10]}')
    for table in tables:
        there = psql(where, 'SELECT to_jsonb(t)::text FROM "%s" t' % table.replace('"', '""')); mine = wrote.get(table, []); rows += len(there)
        if len(there) != len(mine) or int(said.get(table, -1)) != len(there): wrong.append(f'{table}: {len(there)} rows with psql, {len(mine)} in the snapshot, {said.get(table)} in its header'); continue
        if not there: continue
        if '$md5' in mine[0]: same = collections.Counter(map(md5, there)) == collections.Counter(row['$md5'] for row in mine)
        else:   # embeddings and search vectors are prints in the snapshot
            whole += len(there); printed = {k for row in mine for k, v in row.items() if isinstance(v, dict) and set(v) == {'$md5'}}
            same = collections.Counter(canon({k: {'$md5': md5(v)} if k in printed and v is not None else v for k, v in load(line).items()}) for line in there) == collections.Counter(map(canon, mine))
        if not same: wrong.append(f'{table}: the rows say something else')
    if ends != rows: wrong.append(f'the end mark says {ends}, and there are {rows} rows')
    print(json.dumps({'snapshot': os.path.basename(path), 'tables': len(tables), 'rows': rows, 'compared_column_by_column': whole, 'compared_by_print': rows - whole, 'wrong': wrong})); sys.exit(bool(wrong))
main()
