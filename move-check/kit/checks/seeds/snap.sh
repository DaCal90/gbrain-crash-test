#!/usr/bin/env bash
# One snapshot of the case there-and-back while release-proof.ts --history runs it: bash snap.sh <state> <GBRAIN_HOME>. The case calls it at four moments, through PARITY_SNAP.
# The old brain is a PGLite or a Postgres one, and each seed gets a folder of its own below PARITY_OUT. The seeds run one after the other.
# Needs PARITY_CHECKOUT, PARITY_ROWS (engine-rows), PARITY_ENGINE (gbrain-engine), PARITY_REVISION, PARITY_OUT.
set -eu; P="$(cd "$(dirname "${BASH_SOURCE[0]}")/../parity" && pwd)"; state="$1"; home="$2"; mkdir -p "$PARITY_OUT"
n="$(find "$PARITY_OUT" -maxdepth 1 -type d -name 'case-*' | wc -l)"; n=$((n+0)); [ "$state" != before ] || { n=$((n+1)); mkdir "$PARITY_OUT/case-$n"; printf '%s' "$home" > "$PARITY_OUT/case-$n.home"; }
[ "$(cat "$PARITY_OUT/case-$n.home")" = "$home" ] || { echo "$state: this is another brain than the one before" >&2; exit 1; }
out="$PARITY_OUT/case-$n"; name="there-and-back-$n"; config="$(find "$home" -maxdepth 2 -name config.json | head -1)"
get() { python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1])).get(sys.argv[2]) or "")' "$config" "$1"; }; kind="$(get engine)"
old() { bun "$P/exporters/export-old.ts" --checkout "$PARITY_CHECKOUT" "$@" --state "$state" --revision "$PARITY_REVISION" --rehearsal "$name" --out "$out/$state.jsonl"; }
case "$state:$kind" in
  before:pglite|returned:pglite) old --pglite "$(get database_path)" ;;
  before:postgres|returned:postgres) SNAP_DATABASE="$(get database_url)" old --postgres-env SNAP_DATABASE ;;
  moved:rust-next|before_return:rust-next)
    path="$(get database_path)"; "$PARITY_ENGINE" stop "$path" >/dev/null 2>&1 || true   # nobody writes while the folder is copied; the next command starts it again
    copy="$(mktemp -d "${TMPDIR:-/tmp}/rows.XXXX")"; cp -a "$path" "$copy/r"; "$PARITY_ROWS" "$copy/r" "$state" "$PARITY_REVISION" "$name" "$out/$state.jsonl"; rm -rf "$copy" ;;
  *) echo "$state: the brain is on $kind, and that isn't the side this state is on" >&2; exit 1 ;;
esac
echo "snapshot $name $state: $(wc -l < "$out/$state.jsonl") lines" >&2
