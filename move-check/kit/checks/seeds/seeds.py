#!/usr/bin/env python3
"""For release-proof.ts --history 1-2 --check "facts=python3 -I checks/seeds/seeds.py": the rows of the brains that `--history` made in this very run, at four moments each (snap.sh).
Each brain is compared with itself alone. A brain without all four snapshots is `blocked`. Needs PARITY_OUT; writes PROOF_STAGES."""
import hashlib, json, os, subprocess, sys
from pathlib import Path
here = Path(__file__).resolve().parent.parent/'parity'; out = Path(os.environ['PARITY_OUT']); want = int(os.environ.get('PARITY_SEEDS', '2')); stages = []
subject = {'revision': os.environ['PROOF_REVISION'], 'engine_sha256': hashlib.sha256(Path(os.environ['PROOF_ENGINE']).read_bytes()).hexdigest()}
for n in range(1, want+1):
    at = out/f'case-{n}'; lack = [s for s in ('before', 'moved', 'before_return', 'returned') if not (at/f'{s}.jsonl').is_file()]
    if lack: stages.append({'stage': f'seed {n}: rows', 'status': 'blocked', 'why': f"no snapshot of {', '.join(lack)}"}); continue
    made = subprocess.run([sys.executable, '-I', str(here/'rehearsal/manifest.py'), str(at), os.environ['PROOF_ENGINE']], capture_output=True, text=True)
    ran = subprocess.run([sys.executable, '-I', str(here/'parity_check.py'), str(at), '--out', str(at/'report.json'), '--stages', str(at/'stages.json'), '--show-text'], capture_output=True, text=True) if not made.returncode else made
    if not (at/'stages.json').is_file(): stages.append({'stage': f'seed {n}: rows', 'status': 'blocked', 'why': (ran.stderr or ran.stdout)[-400:]}); continue
    got = json.loads((at/'stages.json').read_text())
    if got['subject'] != subject: stages.append({'stage': f'seed {n}: rows', 'status': 'blocked', 'why': f"the snapshots are of {got['subject']}"}); continue
    stages += [{**one, 'stage': f"seed {n}: {one['stage']}"} for one in got['stages']]
Path(os.environ['PROOF_STAGES']).write_text(json.dumps({'schema': 'gbrain-release-proof/1', 'subject': subject, 'stages': stages}))
