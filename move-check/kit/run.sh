#!/usr/bin/env bash
# Everything about one database in one run: bash run.sh pglite|postgres OUT --checkout GBRAIN --engine GBRAIN_ENGINE --rows ENGINE_ROWS --files LIST [--check NAME=COMMAND ...]
# postgres: DATABASE_URL is a test server where databases may be made. They are dropped at the end. Exit code as release-proof.ts: 0 verified, 1 failed, 3 blocked, 4 unsupported.
# TMPDIR has to allow programs to run.
# --not-shown: these pages have no members and no embeddings, and not_checked says so. Without it no run could ever end with 0, however right gbrain is.
set -u; K="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; wrong() { echo "$1. See the first lines of run.sh" >&2; exit 2; }; db="${1:-}"; O="${2:-}"; case "$db" in pglite|postgres) ;; *) wrong "pglite or postgres, not '$db'";; esac; [ -n "$O" ] || wrong "a new folder for the result is missing"; shift 2; T= E= R= F=; mine=()
while [ $# -gt 0 ]; do [ $# -ge 2 ] || wrong "$1 has no value"; case "$1" in --check) mine+=(--check "$2");; --checkout) T="$2";; --engine) E="$2";; --rows) R="$2";; --files) F="$2";; *) echo "what is $1?"; exit 2;; esac; shift 2; done
for one in checkout:"$T" engine:"$E" rows:"$R" files:"$F"; do [ -e "${one#*:}" ] || wrong "--${one%%:*} is missing, or isn't there: ${one#*:}"; done; [ "$db" != postgres ] || [ -n "${DATABASE_URL:-}" ] || wrong "DATABASE_URL is empty"
[ ! -e "$O" ] || { echo "$O is there already"; exit 2; }; mkdir -p "$O"; O="$(cd "$O" && pwd)"; unset PGDATABASE; export TZ=UTC NO_COLOR=1 GIT_CONFIG_GLOBAL=/dev/null
export PARITY_SNAP="$K/checks/seeds/snap.sh" PARITY_CHECKOUT="$T" PARITY_ROWS="$R" PARITY_ENGINE="$E" PARITY_REVISION="$(head -1 "$F" | sed 's/^# revision //')" PARITY_OUT="$O/seeds" PARITY_SEEDS=2 KEEP_EVIDENCE="$O/rows" DURING_KEEP="$O/saves-during-back.json" DURING_TIMES="${DURING_TIMES:-4}" TOLD_KEEP="$O/told.json" COMPARE_KEEP="$O/compare.json"
more=(); [ "$db" != postgres ] || { export CRASHTEST_PG="$DATABASE_URL" DURING_POSTGRES=DATABASE_URL; more=(--postgres-env DATABASE_URL --others-save "${OTHERS_SAVE:-3}" --check "succession=python3 -I $K/checks/succession.py" --check "export=bash $K/checks/export.sh"); }
[ "$db" = postgres ] || unset CRASHTEST_PG
date -u +%FT%TZ > "$O/started"; cd "$K/release-proof"
bun release-proof.ts --checkout "$T" --gbrain-engine "$E" --files "$F" --leave-out proposals --not-shown access_members.rows,content_chunks.embeddings --corrections --stops --history 1-2 \
  --check "rows=bash $K/checks/rows.sh $R" --check "facts=python3 -I $K/checks/seeds/seeds.py" --check "saves=python3 -I $K/checks/recovery/during.py" --check "told=python3 -I -B $K/checks/told/told.py" --check "compare=python3 -I -B $K/checks/compare/compare.py" --check "again=python3 -I -B $K/checks/again/again.py" ${mine[@]+"${mine[@]}"} ${more[@]+"${more[@]}"} --report "$O/result.json" > /dev/null 2> "$O/result.txt"; got=$?
echo "$got" > "$O/exit"; date -u +%FT%TZ > "$O/ended"; tail -1 "$O/result.txt"; exit "$got"
