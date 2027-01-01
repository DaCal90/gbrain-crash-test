#!/usr/bin/env bash
# For release-proof.ts --check "rows=bash checks/rows.sh ENGINE_ROWS": every row of the old brain and of the Rust store, at four moments of the same run, held against each other.
# ENGINE_ROWS is checks/parity/exporters/engine-rows, built against the crates of the revision that is checked.
set -u; here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; rows="${1:?the program engine-rows}"; out="$(mktemp -d)"; trap 'rm -rf "$out"' EXIT
python3 -I "$here/parity/audit.py" --states "$PROOF_STATES" --checkout "$PROOF_CHECKOUT" --engine "$PROOF_ENGINE" --rows "$rows" --revision "$PROOF_REVISION" --name "${PROOF_REHEARSAL:-this-run}" --out "$out/audit" --show-text ${PROOF_POSTGRES_BEFORE:+--before-env PROOF_POSTGRES_BEFORE --returned-env PROOF_POSTGRES_RETURNED}; got=$?
[ ! -f "$out/audit/stages.json" ] || cp "$out/audit/stages.json" "$PROOF_STAGES"; [ -z "${KEEP_EVIDENCE:-}" ] || { mkdir -p "$KEEP_EVIDENCE" && cp -r "$out/audit" "$KEEP_EVIDENCE/${PROOF_REHEARSAL:-this-run}"; }; [ -z "${KEEP_AUDIT:-}" ] || cp "$out/audit/report.json" "$KEEP_AUDIT"; exit $got
