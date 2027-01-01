"""Writes manifest.json for a folder of snapshots: manifest.py <folder> <gbrain-engine program>. Revision and name come from the snapshots."""
import hashlib, json, pathlib, sys
folder, program = map(pathlib.Path, sys.argv[1:])
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
states, seen = {}, set()
for state in ('before', 'moved', 'before_return', 'returned'):
    path = folder/f'{state}.jsonl'
    if path.exists():
        with path.open(encoding='utf-8') as f: header = json.loads(f.readline())['header']
        seen.add((header['revision'], header['rehearsal'])); states[state] = {'file': path.name, 'sha256': sha(path)}
if len(seen) != 1: sys.exit(f'these snapshots are not of one rehearsal: {sorted(seen)}')
(revision, name), = seen
(folder/'manifest.json').write_text(json.dumps({'format': 'gbrain-parity/1', 'rehearsal': name, 'revision': revision, 'engine_sha256': sha(program), 'states': states}, indent=1)+'\n')
