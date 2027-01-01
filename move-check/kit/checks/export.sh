#!/usr/bin/env bash
# For release-proof.ts --postgres-env NAME, after --check rows with KEEP_EVIDENCE: are the snapshots `before` and `returned` that rows.sh compared what psql finds in the two copies of the database?
set -u; here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; of="${KEEP_EVIDENCE:?}/$PROOF_REHEARSAL"; said="$(mktemp)"; trap 'rm -f "$said"' EXIT
for one in "before PROOF_POSTGRES_BEFORE" "returned PROOF_POSTGRES_RETURNED"; do read -r state name <<< "$one"; python3 -I "$here/parity/export_check.py" "$of/$state.jsonl" "$name" >> "$said" || [ -s "$said" ] || echo "{\"snapshot\": \"$state\", \"wrong\": [\"it wasn't compared\"]}" >> "$said"; done
python3 -I - "$said" <<'P'
import hashlib, json, os, sys
all_ = [json.loads(l) for l in open(sys.argv[1])]; wrong = [{'kind': 'export', 'name': a['snapshot'], 'what': w} for a in all_ for w in a['wrong']]
if len(all_) != 2: wrong.append({'kind': 'export', 'name': 'snapshots', 'what': f'{len(all_)} of 2 were compared'})
json.dump({'schema': 'gbrain-release-proof/1', 'subject': {'revision': os.environ['PROOF_REVISION'], 'engine_sha256': hashlib.sha256(open(os.environ['PROOF_ENGINE'], 'rb').read()).hexdigest()},
  'stages': [{'stage': 'the snapshots are what psql finds', 'status': 'failed' if wrong else 'verified', 'findings': wrong, 'evidence': {'snapshots': all_}}]}, open(os.environ['PROOF_STAGES'], 'w'))
P
