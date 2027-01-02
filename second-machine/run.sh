#!/bin/sh
# Does a brain on two computers keep every save that somebody was told is safe? Made-up pages only. The first line of the report is the answer.
#
#   sh run.sh ~/gbrain HOST       the second half on HOST, which has to open with `ssh HOST` without a question
#   sh run.sh ~/gbrain            both halves on this computer. That can never end with NOTHING LOST
#
#   --rounds 6          how often each of the five cases runs
#   --minutes 30        no new case begins after that
#   --without-rule 1    takes rule 1, 2 or 3 out first, to see that a loss is noticed
#   --results DIR       a new folder for what it writes. Otherwise one in the temporary folder
#
# ~/gbrain is a Git checkout of GBrain. It stays as it is. The commit that is checked out gets tested, or c51262b0a15c if the patches don't fit it.
# Exit codes: 0 nothing lost on two computers, and nothing that was asked for is missing. 5 the same, but on one only, 1 lost or wrong, 2 a wrong command,
# 3 not proven or not finished, 4 not possible here, 130 stopped. README.md has the rest.
MADE_FOR=c51262b0a15c
usage() { sed -n '4,14s/^# \{0,1\}//p' "$0" >&2; exit 2; }
# The first line, one that explains it, and the exit code.
ends() { echo "$1"; [ -z "$2" ] || echo "$2"; exit "$3"; }
say() { echo "$*" >&2; }
# When only the second computer is in the way.
no_host() { ends "NOT POSSIBLE HERE: $1" "${2:+$2
}To try it on this computer alone, leave $host out of the command." 4; }
here=$(cd "$(dirname "$0")" && pwd) || exit 2
checkout= host= mode=here at=127.0.0.1:0 rounds=6 minutes=30 results= programs= rule= first_arg=yes
while [ $# -gt 0 ]; do
  case $1 in
    --rounds | --minutes | --results | --programs | --serve | --other | --without-rule)
      [ $# -ge 2 ] && [ -n "$2" ] || usage
      case $1 in
        --rounds) rounds=$2 ;;
        --minutes) minutes=$2 ;;
        --results) results=$2 ;;
        --programs) programs=$2 ;;
        --without-rule) rule=$2 ;;
        --serve) mode=serve at=$2 ;;
        --other) mode=other at=$2 ;;
      esac
      shift 2 ;;
    -* | '') usage ;;
    *) if [ $first_arg ]; then checkout=$1 first_arg=; elif [ -z "$host" ]; then host=$1; else usage; fi; shift ;;
  esac
done
# A number is digits, and no bigger than what the rest can count with. Everything else is a wrong command, and never another number.
number() { case $1 in '' | *[!0-9]* | 0* | ??????*) false ;; *) [ "$1" -le "$2" ] ;; esac || { say "$3 isn't a number from 1 to $2"; usage; }; }
number "$rounds" 9999 "--rounds $rounds"; number "$minutes" 9999 "--minutes $minutes"
case $mode in serve | other) case $at in ?*:*) number "${at##*:}" 65535 "the port of --$mode $at" ;; *) say "--$mode $at has no port"; usage ;; esac ;; esac
case $rule in '' | 1 | 2 | 3) ;; *) usage ;; esac
[ -n "$checkout$programs" ] || usage
[ -z "$host" ] || { [ $mode = here ] && mode=ssh || usage; }
if [ -z "$results" ]; then results=$(mktemp -d "${TMPDIR:-/tmp}/second-machine.XXXXXX") || exit 2; fi
mkdir -p "$results" && results=$(cd "$results" && pwd) || exit 2
[ -z "$(ls -A "$results")" ] || { say "$results isn't empty"; exit 2; }
# Another one can be named here, with its options: SSH="ssh -F other-config" sh run.sh ...
SSH=${SSH:-ssh -o BatchMode=yes -o ConnectTimeout=15}
# Before the build, which takes minutes.
if [ $mode = ssh ]; then
  kind=$($SSH "$host" uname -sm 2> "$results/ssh.txt") || no_host "ssh $host doesn't open" "$(head -n 1 "$results/ssh.txt")"
  [ "$kind" = "$(uname -sm)" ] || no_host "$host is $kind, and this computer is $(uname -sm)"
fi

first=$results/first running= there= building= named=
# The number of a program can belong to another one later. So the time it was started stands beside it, NUMBER:TIME, and only the same one is ended. HOST gets
# these lines too.
same='born() { if [ -r "/proc/$1/stat" ]; then sed "s/.*) //" "/proc/$1/stat" | cut -d " " -f 20; else ps -o lstart= -p "$1" | tr -s " " _; fi 2> /dev/null; }
is_same() { [ -n "${1#*:}" ] && [ "$(born "${1%%:*}")" = "${1#*:}" ]; }
ends_it() { if is_same "$1"; then kill "${1%%:*}"; fi; }'
eval "$same"
me=$$:$(born $$)
started() { running="$running $1:$(born "$1")"; }
# What this has started is gone afterwards, here and there. If HOST can't be reached any more, the program there ends by itself after 90 seconds.
tidy() {
  trap '' INT TERM
  for p in $running; do ends_it "$p" 2> /dev/null; done; running=
  [ -z "$there" ] || $SSH "$host" "$same
ends_it \"\$(cat '$there/pid')\"; ${1:-:}" > /dev/null 2>&1
}
# Only what this run has made itself.
drop() { for d in "$building" "$named"; do [ -z "$d" ] || rm -rf "$d"; done; }
trap drop EXIT
stopped() { tidy; ends "NOT FINISHED: somebody stopped it" "What there is so far: $results${there:+
$kept}" 130; }
trap stopped INT TERM

# Builds two programs in `programs/` beside this script: `without` has patch 1 only, and `with` both.
build() {
  for c in git cargo rustc tar; do command -v $c > /dev/null || ends "NOT POSSIBLE HERE: $c isn't installed" "" 4; done
  top=$(git -C "$checkout" rev-parse --show-toplevel 2> /dev/null) && commit=$(git -C "$top" rev-parse -q --verify HEAD) || ends "NOT POSSIBLE HERE: $checkout isn't a Git checkout" "" 4
  ours=$(cat "$here/patches/1-second-folder.patch" "$here/patches/2-three-rules.patch" "$here/two_machines.rs" | git hash-object --stdin)
  for id in "$commit" "$(git -C "$top" rev-parse -q --verify "$MADE_FOR^{commit}")"; do
    [ -n "$id" ] || continue
    whole=$here/programs/$(echo "$id" | cut -c 1-12)-$(echo "$ours" | cut -c 1-8) made="$id $ours"
    programs=$whole${rule:+-without-rule-$rule}; [ -z "$rule" ] || made="$made rule-$rule-was-taken-out"
    [ "$(cat "$programs/source.txt" 2> /dev/null)" != "$made" ] || return 0
    # Each run builds in a folder of its own, and only what is finished gets the name that others look for.
    mkdir -p "$here/programs" && building=$(mktemp -d "$here/programs/build.XXXXXX") && mkdir "$building/from" && log=$results/build.log || exit 2
    git -C "$top" archive "$id" rust-next/stage1-integrated 2> "$log" | tar -xf - -C "$building/from" 2>> "$log"
    git init -q "$building/from"
    why=$(cd "$building/from" && for p in 1-second-folder 2-three-rules; do git apply --whitespace=nowarn "$here/patches/$p.patch" 2>&1 || break; done | grep -m 1 '^error')
    [ -n "$why" ] || break
    say "The patches don't fit $id. $why"; rm -rf "$building"; id= building=
  done
  [ -n "$id" ] || ends "NOT POSSIBLE HERE: the patches fit neither $commit nor $MADE_FOR, or this checkout doesn't have that one" "git -C $checkout fetch origin may bring it. $why" 4
  [ "$id" = "$commit" ] || say "So this tests $id"
  # Both are applied by now. The control gets the second one taken back.
  rust=$building/from/rust-next/stage1-integrated flags=${RUSTFLAGS-}
  system=$(cd "$rust" && rustc -vV 2>> "$log" | sed -n 's/^host: //p')
  # Without a library from outside, so that it also runs on the other computer.
  case $system in *linux-gnu) flags="$flags -C target-feature=+crt-static" ;; esac
  mkdir -p "$rust/crates/gbrain-records/examples" && cp "$here/two_machines.rs" "$rust/crates/gbrain-records/examples/" || exit 2
  for one in with without; do
    if [ $one = without ] && [ -n "$rule" ] && [ "$(cat "$whole/source.txt" 2> /dev/null)" = "$id $ours" ]; then cp "$whole/without" "$building/without" || exit 2; continue; fi
    (cd "$building/from" && case $one in
      with) [ -z "$rule" ] || git apply --whitespace=nowarn "$here/patches/without-rule-$rule.patch" ;;
      without) { [ -z "$rule" ] || git apply -R --whitespace=nowarn "$here/patches/without-rule-$rule.patch"; } && git apply -R --whitespace=nowarn "$here/patches/2-three-rules.patch" ;;
    esac) 2>> "$log" || ends "NOT POSSIBLE HERE: the patches can't be taken apart on $id" "All of it: $log" 4
    say "Building the program $one the three rules$([ $one = without ] || echo "${rule:+, but rule $rule taken out}"). It can take some minutes"
    (cd "$rust" && RUSTFLAGS=$flags CARGO_TARGET_DIR=${SECOND_MACHINE_TARGET:-$building/from/target} cargo build --release --locked --target "$system" -p gbrain-records --example two_machines) >> "$log" 2>&1 ||
      ends "NOT POSSIBLE HERE: it doesn't build on $id" "$(grep -m 1 '^error' "$log"). All of it: $log" 4
    cp "${SECOND_MACHINE_TARGET:-$building/from/target}/$system/release/examples/two_machines" "$building/$one" || exit 2
  done
  rm -rf "$building/from"; echo "$made" > "$building/source.txt" || exit 2
  if mkdir "$programs" 2> /dev/null; then
    # source.txt comes last, because it says that the others are complete.
    named=$programs; mv "$building/with" "$building/without" "$programs/" && mv "$building/source.txt" "$programs/" || exit 2
    named=; rm -rf "$building"
  elif [ "$(cat "$programs/source.txt" 2> /dev/null)" = "$made" ]; then rm -rf "$building" # Another run has built the same meanwhile.
  else
    # Then this run uses its own, and takes it away at the end.
    say "$programs isn't from a build that was finished, so it stays as it is"; programs=$building; return 0
  fi
  building=
}
if [ -n "$programs" ]; then
  programs=$(cd "$programs" 2> /dev/null && pwd) && [ -x "$programs/with" ] && [ -x "$programs/without" ] && [ -s "$programs/source.txt" ] || { say "the programs aren't there"; exit 2; }
else build; fi

# count.sh writes only into a folder that has this line.
mark() { mkdir "$first" && echo "run.sh of second-machine made this folder" > "$first/made-by.txt" || exit 2; }
half() { "$programs/with" first "$first" "$1" "rounds=$rounds" "minutes=$minutes" "through=$mode" & started $!; wait $!; }
# Until the second half says where it listens.
listens() { n=0; until address=$("$@" 2> /dev/null) && [ -n "$address" ]; do n=$((n + 1)); [ $n -le 60 ] || return 1; sleep 0.5; done; }
case $mode in
  serve)
    # Somebody starts the other half by hand, and it may have to build first. So this one waits ten minutes for the first word.
    "$programs/with" second "$results" "$at" 600 & started $!
    wait $! || ends "NOT FINISHED: the first computer hasn't said that it's done" "What this one wrote down: $results" 3
    # It knows nothing of the answer, so it doesn't end as if it were a good one.
    ends "NOT PROVEN: this half only does what the first computer tells it, and the answer is there" "What this one wrote down: $results" 3 ;;
  other) mark; half "$at" ;;
  here)
    mark; mkdir "$results/second"
    "$programs/with" second "$results/second" "$at" 2> "$results/second.txt" & started $!
    listens cat "$results/second/address" || { tidy; ends "NOT POSSIBLE HERE: the second half didn't start" "$(head -n 3 "$results/second.txt")" 4; }
    half "$address"; tidy ;;
  ssh)
    mark
    there=$($SSH "$host" 'mktemp -d "$HOME/second-machine.XXXXXX"'); case $there in /*/second-machine.??????) ;; *) there=; no_host "$host gives no folder" ;; esac
    kept="The second computer's folder is still on $host: $there"
    tar -cf - -C "$programs" with without source.txt | $SSH "$host" "tar -xf - -C '$there'" || { tidy "rm -rf '$there'"; no_host "the programs didn't get to $host"; }
    # It isn't bound to this connection, so that one that breaks for a moment ends nothing. But it ends by itself when it hears nothing from here any more.
    $SSH "$host" "$same
cd '$there' && mkdir second && { (trap '' HUP; exec ./with second second 127.0.0.1:0) > second.txt 2>&1 < /dev/null & p=\$!; echo \"\$p:\$(born \$p)\" > pid; }"
    listens $SSH "$host" "cat '$there/second/address'" || { why=$($SSH "$host" "head -n 3 '$there/second.txt'"); tidy "rm -rf '$there'"; no_host "the second half didn't start on $host" "$why"; }
    at=$("$programs/with" free .)
    # The connection goes through ssh, and is made again when it breaks. It ends with this script, also when that is killed.
    (s=; trap 'ends_it "$s"; exit 0' TERM
    while is_same "$me"; do
      $SSH -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=5 -L "$at:$address" "$host" & s=$!:$(born $!)
      while is_same "$s" && is_same "$me"; do sleep 1; done
      ends_it "$s"
    done) 2>> "$results/ssh.txt" & started $!
    half "$at"; tidy ;;
esac
trap stopped INT TERM
cp "$programs/source.txt" "$first/source.txt"
SECOND_NAMED=$host sh "$here/count.sh" "$first"; code=$?
# It has the second computer's brain of each round that went wrong, so it's only deleted when nothing was lost.
if [ -n "$there" ]; then
  case $code in 0 | 5) $SSH "$host" "rm -rf '$there'" ;; *) false ;; esac || echo "$kept"
fi
exit $code
