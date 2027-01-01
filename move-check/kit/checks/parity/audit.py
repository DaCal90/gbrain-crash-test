#!/usr/bin/env python3
"""From the brain folders that `release-proof.ts --states FOLDER` keeps to one report: copies each brain, reads every row, compares.

    python3 -I audit.py --states FOLDER --checkout GBRAIN --engine PROGRAM --rows PROGRAM --revision HEX --name REHEARSAL --out NEW_FOLDER [--show-text]

The old brain on Postgres: `--before-env NAME --returned-env NAME`, two environment variables with the address of its database as it was then, one copy each.
`--engine` is gbrain-engine, for its sha256 alone: it isn't started. `--rows` is exporters/engine-rows, built against the crates of the same revision.
It writes the snapshots, manifest.json, report.json and stages.json (for release-proof.ts --evidence) into the new folder. The brain folders are only read. Exit code as parity_check.py.
"""
import argparse, os, shutil, subprocess, sys, tempfile
from pathlib import Path
HERE = Path(__file__).resolve().parent

def only(state, folder, name):
    found = sorted(p.parent for p in folder.rglob(name) if p.is_file() and not any(q.name == 'base' for q in p.parents))
    if len(found) != 1: sys.exit(f'{state}: {len(found)} folders with {name} below {folder}, and there has to be one')
    return found[0]

p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
for name in ('states', 'checkout', 'engine', 'rows', 'out'): p.add_argument(f'--{name}', type=Path, required=True)
p.add_argument('--revision', required=True); p.add_argument('--name', required=True); p.add_argument('--show-text', action='store_true')
for name in ('before-env', 'returned-env'): p.add_argument(f'--{name}')
o = p.parse_args()
if bool(o.before_env) != bool(o.returned_env): p.error('--before-env and --returned-env go together')
o.out.mkdir(mode=0o700)
for state in ('before', 'moved', 'before_return', 'returned'):
    home, out = o.states/state, o.out/f'{state}.jsonl'
    if not home.is_dir(): print(f'{state}: not there', file=sys.stderr); continue
    if state in ('before', 'returned'): cmd = ['bun', HERE/'exporters/export-old.ts', '--checkout', o.checkout.resolve(), *(['--postgres-env', getattr(o, f'{state}_env')] if o.before_env else ['--pglite', only(state, home/'.gbrain', 'PG_VERSION')]), '--state', state, '--revision', o.revision, '--rehearsal', o.name, '--out', out]; subprocess.run(list(map(str, cmd)), check=True)
    else:
        with tempfile.TemporaryDirectory(prefix='rows-') as tmp:   # opening a store writes, so it opens a copy
            copy = Path(tmp)/'r'; shutil.copytree(only(state, home, 'records.redb'), copy, symlinks=True, ignore=lambda d, names: [n for n in names if (Path(d)/n).is_socket()]); subprocess.run([str(o.rows), str(copy), state, o.revision, o.name, str(out)], check=True)
also = o.states/'also-without-a-move.json'   # what release-proof.ts tried in a brain that never moved
subprocess.run([sys.executable, '-I', str(HERE/'rehearsal/manifest.py'), str(o.out), str(o.engine)], check=True)
sys.exit(subprocess.run([sys.executable, '-I', str(HERE/'parity_check.py'), str(o.out), '--out', str(o.out/'report.json'), '--stages', str(o.out/'stages.json'), *(['--show-text'] if o.show_text else []), *(['--also-without-a-move', str(also)] if also.is_file() else [])]).returncode)
