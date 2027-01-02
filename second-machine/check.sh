#!/bin/sh
# Does this command say the right thing? Made-up pages only. One line for each case, and the last line is the answer.
#
#   sh check.sh                    what needs no build, in seconds
#   sh check.sh ~/gbrain           all cases. ~/gbrain is a Git checkout of GBrain and stays as it is
#   sh check.sh ~/gbrain HOST      the same, and what goes through ssh goes to HOST, a real second computer
#
# Exit codes: 0 all right, 1 something is wrong, 2 a wrong command, 3 right so far, but not every case ran.
LC_ALL=C; export LC_ALL
here=$(cd "$(dirname "$0")" && pwd) || exit 2
[ $# -le 2 ] && case ${1-} in -*) false ;; esac || { sed -n '4,8s/^# \{0,1\}//p' "$0" >&2; exit 2; }
W=$(mktemp -d "${TMPDIR:-/tmp}/second-machine-check.XXXXXX") || exit 2
W=$(cd "$W" && pwd); trap 'rm -rf "$W"' EXIT; trap 'exit 130' INT TERM
G=; if [ -n "${1-}" ]; then G=$(git -C "$1" rev-parse --show-toplevel 2> /dev/null) || { echo "$1 isn't a Git checkout" >&2; exit 2; }; fi
HOST=${2-} right=0 wrong=0 left=0 at=$(date +%s)
if command -v sha256sum > /dev/null; then sha() { sha256sum "$@"; }; else sha() { shasum -a 256 "$@"; }; fi
line() { now=$(date +%s); printf '%-6s %4d s  %s\n' "$1" $((now - at)) "$2"; at=$now; }
ok() { right=$((right + 1)); line ok "$1"; }
no() { wrong=$((wrong + 1)); line WRONG "$1"; }
out() { left=$((left + 1)); line "NOT RUN" "$1"; }
yes() { if [ "$2" = "$3" ]; then ok "$1"; else no "$1: wanted $2, got $3"; fi; }
# The exit code and the first words of the report.
is() {
  said=$(sed -n 1p "$W/out")
  case "$c $said" in "$2"*) ok "$1" ;; *) no "$1: wanted \"$2\", got \"$c $(echo "$said" | cut -c 1-200)\"" ;; esac
}
edit() { sed "$2" "$1" > "$W/edit" && cat "$W/edit" > "$1"; }

# ---- What needs no build: recorded runs, whole and spoiled.
count() { sh "$here/count.sh" "$1" > "$W/out" 2>&1; c=$?; }
yes "each file is the one that files.sha256.txt names" yes "$(cd "$here" && sha -c files.sha256.txt > /dev/null 2>&1 && echo yes || echo no)"
packed=$here/recorded/two-computers.txt.gz; count "$packed"; is "the recorded run on two computers" "0 NOTHING LOST on two computers: all "; total=$(sed -n '1s/.*: all \([0-9,]*\) acknowledged.*/\1/p' "$W/out" | tr -d ,)
unpack() { gzip -dc "$here/recorded/$1.txt.gz" > "$W/$1.txt" && mkdir "$2" "$2/lists" "$2/has" "$2/second" && awk -v to="$2" -f "$here/recorded/unpack.awk" "$W/$1.txt" && echo "run.sh of second-machine made this folder" > "$2/made-by.txt"; }
unpack two-computers "$W/whole"; unpack rule-1-taken-out "$W/lost"
yes "  its number, counted here from the lists" "$(cat "$W"/whole/lists/with_*.txt | sort -u | wc -l | tr -d ' ')" "$total"
yes "it was made with exactly these patches and this program" "$(cut -d ' ' -f 2 "$W/whole/source.txt")" "$(cat "$here/patches/1-second-folder.patch" "$here/patches/2-three-rules.patch" "$here/two_machines.rs" | git hash-object --stdin)"
count "$W/two-computers.txt"; is "the same run, not packed" "0 NOTHING LOST on two computers: all "
# Without its last 8 bytes every line of it is still there. Only the end is missing, which says that it's whole.
size=$(wc -c < "$packed"); for n in 8 1 $((size / 2)); do head -c $((size - n)) "$packed" > "$W/cut-off.txt.gz"; count "$W/cut-off.txt.gz"; is "the packed run is cut off, missing bytes: $n" "3 NOT PROVEN: $W/cut-off.txt.gz can't be read"; done
count "$here/recorded/rule-1-taken-out.txt.gz"; is "the recorded run with rule 1 taken out loses saves" "1 LOST OR WRONG on one computer"
# What the report names, looked up in the lists themselves. In how many of the two brains is it?
named() { sed -n 's/^- \(with_[^:]*\): .*/\1/p' "$W/out" | sed -n 1p; }
told() { cat "$1"/lists/with_*.txt | grep -c "^$2 "; }
brains() { n=0; for side in first second; do ! cat "$1"/has/with_*-$side.txt 2> /dev/null | grep -q "^$2 " || n=$((n + 1)); done; echo $n; }
missing() { id=$(named "$1"); if [ -n "$id" ] && [ "$(told "$2" "$id")" -ge 1 ] && [ "$(brains "$2" "$id")" -lt 2 ]; then ok "$1: $id"; else no "$1: \"$id\" isn't missing in $2"; fi; }
missing "it names a save, and that one was acknowledged and isn't on both" "$W/lost"
yes "  a recorded run points to no file that isn't there" 0 "$(grep -c "lost.txt\|second-machine[.]" "$W/out")"

# After a change that is made on purpose, with every checksum and every number in the receipts right. So it isn't one of them that is noticed.
fits() {
  for x in . second; do
    (cd "$1" && cut -c 67- $x/evidence.sha256 | while read -r f; do [ ! -e "$f" ] || sha "$f"; done > new && cat new > $x/evidence.sha256 && rm new) || return
    h=$(sha < "$1/$x/evidence.sha256" | cut -c 1-64); sum=$(awk -F '\t' -v i=$([ $x = . ] && echo 5 || echo 6) '{ n += $i } END { print n + 0 }' "$1/rounds.tsv")
    edit "$1/$x/receipt.json" "s/\"evidence\": \"[0-9a-f]*\"/\"evidence\": \"$h\"/; s/\"killed\": [0-9]*/\"killed\": $sum/; s/\"rounds\": [0-9]*/\"rounds\": $(grep -c '' "$1/rounds.tsv")/"
  done
}
# Two rounds of each case are enough, and faster.
small=$W/small; cp -R "$W/whole" "$small"; edit "$small/rounds.tsv" '/_0[3-9]	/d'; rm "$small"/lists/*_0[3-9]-* "$small"/has/*_0[3-9]-*; asked() { for x in . second; do edit "$1/$x/receipt.json" "s/\"asked\": [0-9]*/\"asked\": $2/"; done; }; asked "$small" 2; fits "$small"
d=$W/d; fresh() { rm -rf "$d"; cp -R "$small" "$d"; }
k=with_first-dies_02; save=$(sed -n 1p "$small/lists/$k-first.txt"); id=${save% *}
one() { yes "  it names exactly that save" "$id" "$(sed -n 's/^- \([^:]*\): .*/\1/p' "$W/out")"; }
names() { yes "  it names that" 1 "$(grep -c -e "$1" "$W/out" | sed 's/^[1-9][0-9]*$/1/')"; }
# For one line of rounds.tsv: a sed command, or what its number N becomes.
row() { edit "$d/rounds.tsv" "/^$1	/$2"; }
cell() { awk -F '\t' -v OFS='\t' -v k="$1" -v n="$2" -v to="$3" '$1 ~ "^" k "$" { $n = to } { print }' "$d/rounds.tsv" > "$W/edit" && cat "$W/edit" > "$d/rounds.tsv"; }
fresh; count "$d"; is "two rounds of each case of it" "0 NOTHING LOST on two computers: all "; yes "  that is ten rounds" 1 "$(sed -n 1p "$W/out" | grep -c ' of 10 rounds ')"
for n in second-dies-catching-up connection-cut connection-cut-and-takeover folder-gone; do
  fresh; told=$(sed -n 1p "$small/lists/with_${n}_02-first.txt"); edit "$d/has/with_${n}_02-second.txt" "/^$told\$/d"; fits "$d"; count "$d"; is "one save is missing in $n" "1 LOST OR WRONG on two computers: 1 acknowledged save isn't on both"
  yes "  it names exactly that save" "${told% *}" "$(sed -n 's/^- \([^:]*\): .*/\1/p' "$W/out")"
done
fresh; edit "$d/has/$k-first.txt" "/^$save\$/d"; edit "$d/has/$k-second.txt" "/^$save\$/d"; fits "$d"; count "$d"; is "one save is on neither of the two" "1 LOST OR WRONG on two computers: 1 acknowledged save isn't on both"; one
fresh; edit "$d/has/$k-second.txt" "/^$save\$/d"; fits "$d"; count "$d"; is "one save is missing on the second computer" "1 LOST OR WRONG on two computers: 1 acknowledged save isn't on both"; one
fresh; edit "$d/has/$k-first.txt" "/^$save\$/d"; fits "$d"; count "$d"; is "one save is missing on the first computer" "1 LOST OR WRONG on two computers: 1 acknowledged save isn't on both"; one
fresh; for s in first second; do edit "$d/has/$k-$s.txt" "s/^$id .*/$id 0123456789abcdef/"; done; fits "$d"; count "$d"; is "one save has another text on both" "1 LOST OR WRONG on two computers: 1 has another text"; one
fresh; for s in first second; do edit "$d/has/$k-$s.txt" "s/^$id .*/$id/"; done; fits "$d"; count "$d"; is "one save is there without its text" "1 LOST OR WRONG on two computers: 1 has another text"; one
# Saves are lost, and the round that would say so isn't there. Then it isn't NOTHING LOST.
last=with_folder-gone_02; lose() { edit "$d/has/$1-second.txt" "/^$(sed -n 1p "$d/lists/$1-first.txt")\$/d"; }
fresh; lose $last; row $last d; fits "$d"; count "$d"; is "the last round isn't in rounds.tsv, and it lost saves" "3 NOT PROVEN"; names "1 round of the 10 that were asked for isn't there: folder-gone, round 2"
fresh; lose $last; printf %s "$(cat "$d/rounds.tsv")" > "$W/edit"; cat "$W/edit" > "$d/rounds.tsv"; fits "$d"; count "$d"; is "the last round has no line feed, and it lost saves" "1 LOST OR WRONG on two computers"
fresh; lose $k; row $k d; fits "$d"; count "$d"; is "the same with a round in the middle" "3 NOT PROVEN"; names "asked for isn't there: first-dies, round 2"
fresh; asked "$d" 3; count "$d"; is "three rounds of each were asked for, and two are there" "3 NOT PROVEN"; names "5 rounds of the 15 that were asked for aren't there"
fresh; row $k d; row with_first-dies_01 p; fits "$d"; count "$d"; is "one round twice, in the place of another" "3 NOT PROVEN"
fresh; row $k 's/$/ and more/'; fits "$d"; count "$d"; is "a line of rounds.tsv that isn't one of a round" "3 NOT PROVEN"
fresh; row with_connection-cut_02 d; count "$d"; is "rounds.tsv was changed on the way" "3 NOT PROVEN"; names "but missing or changed: rounds.tsv"
fresh; rm "$d/rounds.tsv"; count "$d"; is "there is no rounds.tsv" "3 NOT PROVEN"
fresh; edit "$d/evidence.sha256" '/rounds.tsv/d'; h=$(sha < "$d/evidence.sha256" | cut -c 1-64); edit "$d/receipt.json" "s/\"evidence\": \"[0-9a-f]*\"/\"evidence\": \"$h\"/"; count "$d"; is "nothing says that rounds.tsv is unchanged" "3 NOT PROVEN"
fresh; echo "the 30 minutes were over" > "$d/finished"; count "$d"; is "the time was over" "3 NOT FINISHED"
# Nothing was killed, so nothing could get lost.
fresh; cell '.*' 5 0; cell '.*' 6 0; fits "$d"; count "$d"; is "no program was killed at all" "3 NOT PROVEN"
fresh; cell $k 6 0; fits "$d"; count "$d"; is "in one round nobody was killed on the second computer" "3 NOT PROVEN"; names "^- first-dies, round 2: no program was killed on the second computer"
fresh; cell without_folder-gone_01 5 0; fits "$d"; count "$d"; is "the same in the control, on the first one" "3 NOT PROVEN"; names "^- folder-gone, round 1 of the control: no program was killed on the first computer"
fresh; edit "$d/second/receipt.json" 's/"killed": [0-9]*/"killed": 0/'; count "$d"; is "a receipt has another number of killed programs" "3 NOT PROVEN"
# One of the two brains can't be read, and the other one has every save.
fresh; mv "$d/has/$k-first.txt" "$d/has/$k-first.gone"; edit "$d/evidence.sha256" "s#has/$k-first.txt#has/$k-first.gone#"; fits "$d"; count "$d"; is "the first computer has no copy any more" "3 NOT PROVEN"; names "^- first-dies, round 2: the first computer has no copy any more"
fresh; : > "$d/has/$k-second.incomplete"; (cd "$d" && sha "has/$k-second.incomplete" >> second/evidence.sha256); fits "$d"; count "$d"; is "every save is in a copy that doesn't open" "3 NOT PROVEN"; names "^- first-dies, round 2: the copy on the second computer isn't whole"
fresh; : > "$d/has/$k-second.txt"; : > "$d/has/$k-second.incomplete"; (cd "$d" && sha "has/$k-second.incomplete" >> second/evidence.sha256); fits "$d"; count "$d"; is "the second copy isn't whole" "3 NOT PROVEN"
mv "$d/has/$k-first.txt" "$d/has/$k-first.gone"; edit "$d/evidence.sha256" "s#has/$k-first.txt#has/$k-first.gone#"; fits "$d"; count "$d"; is "and the first one's folder is gone" "1 LOST OR WRONG on two computers"
fresh; edit "$d/rounds.tsv" "s/^\(${k}	\)0/\17/"; fits "$d"; count "$d"; is "the first acknowledged 7 saves alone" "1 LOST OR WRONG on two computers: 7 were acknowledged"
fresh; rm "$d/has/$k-second.txt"; count "$d"; is "the pages of one round never came" "3 NOT PROVEN"
fresh; edit "$d/has/$k-second.txt" "/^$save\$/d"; count "$d"; is "a list of pages was changed on the way" "3 NOT PROVEN"
fresh; edit "$d/lists/$k-second.txt" 1d; count "$d"; is "a list of saves was changed on the way" "3 NOT PROVEN"
fresh; edit "$d/rounds.tsv" 's/^\(with_connection-cut_[0-9]*	[0-9]*	\)yes/\1there was no connection to cut/'; fits "$d"; count "$d"; is "one of the five cases never happened" "3 NOT PROVEN"
fresh; edit "$d/rounds.tsv" 's/^\(with_connection-cut_02	[0-9]*	\)yes/\1there was no connection to cut/'; fits "$d"; count "$d"; is "in one round it didn't happen, and the other one of its kind was good" "3 NOT PROVEN"; names "^- connection-cut, round 2: there was no connection to cut"
# Such a round proves nothing, but what is lost or wrong in it is. And another text is wrong also if the other computer has the right one.
k2=with_connection-cut_02; save2=$(sed -n 1p "$small/lists/$k2-first.txt"); id2=${save2% *}; two() { yes "  it names exactly that save" "$id2" "$(sed -n 's/^- \(with_[^:]*\): .*/\1/p' "$W/out")"; }
other() { edit "$d/has/$k2-$1.txt" "s/^$id2 .*/$id2 0123456789abcdef/"; }; nocut() { cell $k2 3 "there was no connection to cut"; }; apart() { cell $k2 4 "they didn't come together again"; }
fresh; other second; fits "$d"; count "$d"; is "another text on the second computer only" "1 LOST OR WRONG on two computers: 1 has another text"; two
fresh; other first; fits "$d"; count "$d"; is "another text on the first computer only" "1 LOST OR WRONG on two computers: 1 has another text"; two
fresh; other second; nocut; fits "$d"; count "$d"; is "another text on the second only, and nothing was cut in that round" "1 LOST OR WRONG on two computers: 1 has another text"; two; names "^- connection-cut, round 2: there was no connection to cut"
fresh; other first; other second; nocut; fits "$d"; count "$d"; is "another text on both, and nothing was cut" "1 LOST OR WRONG on two computers: 1 has another text"; two
fresh; edit "$d/has/$k2-second.txt" "/^$save2\$/d"; nocut; fits "$d"; count "$d"; is "a save is missing on the second, and nothing was cut" "1 LOST OR WRONG on two computers: 1 acknowledged save isn't on both"; two
fresh; other second; apart; fits "$d"; count "$d"; is "another text on the second only, and the two never came together again" "1 LOST OR WRONG on two computers: 1 has another text"; two
fresh; edit "$d/has/$k2-second.txt" "/^$save2\$/d"; apart; fits "$d"; count "$d"; is "a save is missing on the second, and the two never came together again" "3 NOT PROVEN"; names "^- connection-cut, round 2: they didn't come together again"
fresh; cell without_connection-cut_01 3 "there was no connection to cut"; fits "$d"; count "$d"; is "in the control it didn't happen" "3 NOT PROVEN"; names "^- connection-cut, round 1 of the control: there was no connection to cut"
fresh; edit "$d/rounds.tsv" "s/^\(${k}	[0-9]*	yes	\)yes/\1they didn't come together again/"; fits "$d"; count "$d"; is "the two never came together again" "3 NOT PROVEN"
fresh; edit "$d/rounds.tsv" '/^without/d'; fits "$d"; count "$d"; is "there was no control" "3 NOT PROVEN"
fresh; row without_folder-gone_01 d; fits "$d"; count "$d"; is "one of the five has no control" "3 NOT PROVEN"
c1=without_connection-cut_01; fresh; cat "$d"/lists/$c1-*.txt | sort -u > "$d/has/$c1-first.txt"; : > "$d/has/$c1-second.incomplete"; (cd "$d" && sha "has/$c1-second.incomplete" >> second/evidence.sha256); fits "$d"; count "$d"
is "in the control nothing is lost for certain there, only unresolved" "3 NOT PROVEN"; names "lost nothing for certain in connection-cut,"
fresh; cat "$d/has/without_connection-cut_01-first.txt" > "$d/has/without_connection-cut_01-second.txt"; fits "$d"; count "$d"; is "in one of the five cases the control loses nothing" "3 NOT PROVEN"; yes "  the answer names that case" 1 "$(sed -n 1p "$W/out" | grep -c 'lost nothing for certain in connection-cut,')"
fresh; rm "$d/second/receipt.json"; count "$d"; is "the second computer's receipt is missing" "3 NOT PROVEN"
fresh; edit "$d/second/receipt.json" 's/"source": "./"source": "x/'; count "$d"; is "the two ran different commits" "3 NOT PROVEN"
fresh; rm "$d/finished"; count "$d"; is "it stopped before its end" "3 NOT FINISHED"
boot() { edit "$1" "s/\"boot\": \"[^\"]*\"/\"boot\": \"$2\"/"; }
fresh; boot "$d/second/receipt.json" "$(sed -n 's/.*"boot": "\([^"]*\)".*/\1/p' "$d/receipt.json")"; count "$d"; is "both receipts are of the same computer" "5 ONE COMPUTER ONLY"; yes "  it says how to go on with two" 1 "$(sed -n 2p "$W/out" | grep -c '^To test two, start it again with the name of the second computer')"
fresh; boot "$d/second/receipt.json" ""; count "$d"; is "nobody knows which computer the second was" "3 NOT PROVEN"
fresh; boot "$d/receipt.json" e3b0c44298fc1c14; count "$d"; is "the same, with the checksum of nothing" "3 NOT PROVEN"
# Two containers on one computer can each have a start ID of their own. They still have one kernel, and its counters give them away.
shared() { awk -v OFS='\t' 'BEGIN { for (i = 0; i < 20; i++) print 5000 + 9 * i, 70 + i, 5004 + 9 * i, 70 + i, 5008 + 9 * i, 71 + i }' > "$d/kernels.tsv"; }
fresh; shared; fits "$d"; count "$d"; is "two start IDs, but one kernel: two containers on one computer" "5 ONE COMPUTER ONLY"; names "^One computer: The two halves have different start IDs, but the counters of one kernel"
fresh; shared; awk -v OFS='\t' 'NR == 13 { $3 = $5 + 1 } { print }' "$d/kernels.tsv" > "$W/edit"; cat "$W/edit" > "$d/kernels.tsv"; fits "$d"; count "$d"; is "once in twenty times the other kernel counted something else, so it's another one" "0 NOTHING LOST on two computers"
fresh; for x in . second; do edit "$d/$x/receipt.json" 's/"through": "[a-z]*"/"through": "here"/'; done; count "$d"; is "two start IDs, but both halves were started here" "5 ONE COMPUTER ONLY"
fresh; rm "$d/kernels.tsv"; count "$d"; is "nobody compared the kernels" "3 NOT PROVEN"
fresh; sed 's/[0-9][0-9]*/0/g' "$small/kernels.tsv" > "$d/kernels.tsv"; fits "$d"; count "$d"; is "two Linux computers without counters" "3 NOT PROVEN"; names "^One computer or two? Nobody knows:"
for x in . second; do edit "$d/$x/receipt.json" 's/"system": "[^"]*"/"system": "Darwin 25.1.0 arm64"/'; done; count "$d"; is "two Macs, which have none" "0 NOTHING LOST on two computers"
# Only what run.sh has made is written to.
rm -rf "$d"; mkdir "$d" "$d/count"; echo mine > "$d/count/mine.txt"; echo mine > "$d/lost.txt"; count "$d"; yes "a folder of somebody else" 2 $c; yes "  everything in it is as it was" "count count/mine.txt lost.txt mine mine" "$(cd "$d" && echo $(find . -mindepth 1 | sed 's#^./##' | sort) $(cat count/mine.txt lost.txt))"
# No room to count: the lists of these rounds have up to some hundred lines, and here no file can have more than 1 or 4 KB.
fresh; for n in 2 8; do (ulimit -f $n; sh "$here/count.sh" "$d" > "$W/out" 2> /dev/null); c=$?; case $c in 0 | 1 | 5) no "a full disk while it counts ($n blocks): got $c $(sed -n 1p "$W/out")" ;; *) ok "a full disk while it counts ($n blocks) isn't taken for an answer" ;; esac; done 2> /dev/null
# Evidence that is there and can't be read. The checksum is right, and right after that a folder has the name of the file. Root can't read that either.
mkdir "$W/late"; printf '%s\n' '#!/bin/sh' 'PATH=${PATH#*:}' 'if command -v sha256sum > /dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi > "$LATE.sums"; c=$?; cat "$LATE.sums"' \
  'if [ ! -d "$LATE" ] && grep -Fxq "${LATE#./}: OK" "$LATE.sums"; then rm "$LATE"; mkdir "$LATE"; fi; rm "$LATE.sums"; exit $c' > "$W/late/sha256sum"
printf '%s\n' '#!/bin/sh' 'PATH=${PATH#*:}' 'for a in "$@"; do case $a in missing=* | lost_txt=*) [ "${a%%=*}" != "$LATE" ] || rm "${a#*=}" ;; esac; done; exec awk "$@"' > "$W/late/awk"; chmod +x "$W"/late/*
late() { (cd "$d" && LATE=$1 && PATH=$W/late:$PATH && export LATE PATH && sh "$here/count.sh" "$d") > "$W/out" 2> /dev/null; c=$?; }
fresh; lose $k; fits "$d"; late ./lists/$k-first.txt; is "the first one's list of saves can't be read, and one of them is lost" "3 NOT PROVEN: lists/$k-first.txt can't be read"
told=$(sed -n 1p "$small/lists/$k-second.txt"); fresh; edit "$d/has/$k-first.txt" "/^$told\$/d"; fits "$d"; late ./lists/$k-second.txt; is "the same with the second one's list" "3 NOT PROVEN: lists/$k-second.txt can't be read"
fresh; late ./has/$k-second.txt; is "a copy's list of pages can't be read" "3 NOT PROVEN: has/$k-second.txt can't be read"
for file in receipt.json second/receipt.json evidence.sha256 rounds.tsv kernels.tsv source.txt; do fresh; rm "$d/$file"; mkdir "$d/$file"; count "$d"; is "$file can't be read" "3 NOT PROVEN: $file can't be read"; done
fresh; : > "$d/has/$k-second.incomplete"; count "$d"; is "a copy isn't whole, and no checksum says so" "3 NOT PROVEN"; names "missing or changed: has/$k-second.incomplete"
fresh; lose $k; fits "$d"; echo "$(printf %064d 0)  has/$k-second.incomplete" >> "$d/second/evidence.sha256"; edit "$d/second/receipt.json" "s/\"evidence\": \"[0-9a-f]*\"/\"evidence\": \"$(sha < "$d/second/evidence.sha256" | cut -c 1-64)\"/"; count "$d"; is "the second computer couldn't read whether its copy is whole" "3 NOT PROVEN"; names "missing or changed: has/$k-second.incomplete"
fresh; rm "$d/kernels.tsv"; late missing; is "what is missing was written down here, and can't be read again" "3 NOT PROVEN"
fresh; lose $k; fits "$d"; late lost_txt; is "the same with the lost saves" "3 NOT PROVEN"
mkdir "$W/run.txt"; count "$W/run.txt"; is "a recorded run can't be read" "3 NOT PROVEN: $W/run.txt can't be read"
# The number of a program can belong to another one later.
eval "$(sed -n "/^same='/,/}'\$/p" "$here/run.sh")"; eval "$same"
sleep 60 & p=$!; ends_it "$p:$(born $$)x"; sleep 1; kill -0 $p 2> /dev/null && ok "a program that only has the number of an earlier one isn't ended" || no "a program that only has the number of an earlier one was ended"
ends_it "$p:$(born $p)"; wait $p 2> /dev/null; yes "  the one that was meant is" 143 $?
rm -rf "$d"; mkdir "$d"; echo "run.sh of second-machine made this folder" > "$d/made-by.txt"; count "$d"; is "nothing at all" "3 NOT FINISHED"
sh "$here/run.sh" > "$W/out" 2>&1; yes "run.sh without anything" 2 $?
sh "$here/run.sh" . --rounds 0 > "$W/out" 2>&1; yes "no rounds" 2 $?
for a in "--rounds 18446744073709551616" "--minutes 18446744073709551616" "--rounds 1e3" "--serve 127.0.0.1:65536" "--other 127.0.0.1" "--without-rule 4"; do sh "$here/run.sh" . $a > "$W/out" 2>&1; yes "a number that can't be: $a" 2 $?; done
sh "$here/run.sh" . --what > "$W/out" 2>&1; yes "an option that doesn't exist" 2 $?
sh "$here/run.sh" . --results "$small" > "$W/out" 2>&1; yes "a result folder that isn't empty" 2 $?
sh "$here/run.sh" "$W" --results "$W/r" > "$W/out" 2>&1; c=$?; is "no Git checkout" "4 NOT POSSIBLE HERE"

ends() {
  echo
  if [ $wrong -gt 0 ]; then echo "WRONG: $wrong of $((right + wrong)) cases"; exit 1; fi
  if [ -z "$G" ]; then echo "RIGHT SO FAR: $right cases. The ones that build GBrain's engine didn't run: sh check.sh ~/gbrain"; exit 3; fi
  if [ $left -gt 0 ]; then echo "RIGHT SO FAR: $right cases, and $left didn't run"; exit 3; fi
  echo "ALL RIGHT: $right cases${HOST:+, and the ones through ssh went to $HOST}"; exit 0
}
[ -n "$G" ] || ends

# ---- What builds and starts it, in a copy of this folder whose path has a space.
for p in git cargo rustc; do command -v $p > /dev/null || { echo "$p isn't installed" >&2; exit 2; }; done
K="$W/a copy"; mkdir "$K"; cp -R "$here"/* "$K/"; rm -rf "$K/programs"; SECOND_MACHINE_TARGET=$W/target; export SECOND_MACHINE_TARGET
state() { (cd "$G" && git rev-parse HEAD && git status --porcelain); }
before=$(state); r=$W/r
run() { rm -rf "$r"; sh "$K/run.sh" "$@" --results "$r" > "$W/out" 2> "$W/err"; c=$?; }
tell() { [ $wrong = "$1" ] || { tail -n 15 "$W/err"; [ ! -e "$r/build.log" ] || tail -n 15 "$r/build.log"; }; }
running() { sleep 2; pgrep -f "$W/a copy/programs|stand-in-ssh.py|second-machine[.][A-Za-z0-9]*/with" 2> /dev/null | wc -l | tr -d ' '; }
run "$G" nobody.invalid; is "a HOST that doesn't open is noticed before the build" "4 NOT POSSIBLE HERE: ssh nobody.invalid"; yes "  it says how to go on with one" 1 "$(grep -c 'leave nobody.invalid out' "$W/out")"
if command -v python3 > /dev/null; then
  rm -rf "$r"; python3 -I "$here/tests/stop.py" INT "$W/err" "Building the program" sh "$K/run.sh" "$G" --results "$r" > "$W/out"; c=$?; is "somebody stops it while it builds" "130 NOT FINISHED"; yes "  nothing half-built stays" 0 "$(ls "$K/programs" | wc -l | tr -d ' ')"
else out "somebody stops it while it builds: python3 isn't here"; fi
# What stands in programs/ already, and two that build at once. Cargo is a stand-in here that needs 3 seconds, and the program it makes does nothing.
mkdir "$W/fake"; cat > "$W/fake/program" << 'END'
#!/bin/sh
case $1 in
  second) echo 127.0.0.1:1 > "$2/address"; exec sleep 60 ;;
  free) echo 127.0.0.1:1 ;;
  first) [ -z "$OTHER" ] || for f in "$FAR_HOME"/second-machine.*/pid; do sed "s/^[0-9]*/$OTHER/" "$f" > "$f.new"; cp "$f" "$FAR_HOME/real"; mv "$f.new" "$f"; done ;;
esac
END
cat > "$W/fake/cargo" << 'END'
#!/bin/sh
sleep 3; while [ "$1" != --target ]; do shift; done; d=$CARGO_TARGET_DIR/$2/release/examples; mkdir -p "$d" && cp "${0%/*}/program" "$d/two_machines" && chmod +x "$d/two_machines"
END
chmod +x "$W/fake/cargo"
pretend() { rm -rf "$1"; (unset SECOND_MACHINE_TARGET; PATH=$W/fake:$PATH; export PATH; x=$1; shift; exec sh "$K/run.sh" "$G" "$@" --results "$x" --rounds 1) > "$1.out" 2> "$1.err"; echo $? > "$1.code"; }
pretend "$W/f1" & sleep 2; pretend "$W/f2"; wait
yes "two that build at once: each comes to its end, and the built programs are there once" "3 3 1 source.txt with without" "$(cat "$W/f1.code") $(cat "$W/f2.code") $(ls "$K/programs" | wc -l | tr -d ' ') $(echo $(ls "$K"/programs/*))"
F=$(ls -d "$K"/programs/* | sed -n 1p); rm -rf "$F"; mkdir "$F"; echo mine > "$F/mine.txt"; pretend "$W/f1"
yes "a folder of somebody else in programs/, with the name that a build gets" "3 mine.txt mine" "$(cat "$W/f1.code") $(ls "$F" | tr '\n' ' ')$(cat "$F/mine.txt" 2> /dev/null)"
if command -v python3 > /dev/null; then
  mkdir "$W/far0"; sleep 300 & OTHER=$!; export OTHER; (FAR_HOME=$W/far0 SSH="python3 -I $here/tests/stand-in-ssh.py"; export FAR_HOME SSH; pretend "$W/f1" HOST)
  kill -0 $OTHER 2> /dev/null && ok "on HOST: the number of the program belongs to another one by now, and that one goes on" || no "on HOST: a program that only has the number was ended"
  kill "$(sed 's/:.*//' "$W/far0/real")" $OTHER 2> /dev/null; unset OTHER
else out "another program with the same number on HOST: python3 isn't here"; fi
rm -rf "$K/programs"
was=$wrong
run "$G" --rounds 1; is "on one computer, with the build" "5 ONE COMPUTER ONLY: nothing is lost"; tell $was
P=$(ls -d "$K"/programs/* 2> /dev/null | sed -n 1p); [ -n "$P" ] || ends
yes "  it never says NOTHING LOST there" 0 "$(grep -c 'NOTHING LOST' "$W/out")"
for n in 1 2 3; do
  # Without rule 2 only about two of three rounds of first-dies lose something, so it gets all six. The others lose in each.
  [ $n = 2 ] && all=6 || all=1
  was=$wrong; run "$G" --rounds $all --without-rule $n; is "rule $n taken out" "1 LOST OR WRONG on one computer"; tell $was
  missing "  it names a save" "$r/first"
done
rm -rf "$SECOND_MACHINE_TARGET"/*/release
# Through ssh. Without a second computer something stands in for it, and then the answer has to say so.
want="0 NOTHING LOST on two computers"; on="a real second computer through ssh"; far=
if [ -z "$HOST" ]; then
  HOST_IS=HOST want="5 ONE COMPUTER ONLY"; on="a stand-in for the second computer"
  if command -v python3 > /dev/null; then mkdir "$W/far"; FAR_HOME=$W/far SSH="python3 -I $here/tests/stand-in-ssh.py"; export FAR_HOME SSH; far=yes; fi
else
  HOST_IS=$HOST far=yes; id='cat /proc/sys/kernel/random/boot_id 2> /dev/null || sysctl -n kern.bootsessionuuid'
  [ "$(${SSH:-ssh -o BatchMode=yes} "$HOST" "$id" 2> /dev/null)" != "$(sh -c "$id")" ] || { want="5 ONE COMPUTER ONLY"; on="real ssh to this same computer"; }
fi
if [ -n "$far" ]; then
  was=$wrong; run "$G" "$HOST_IS" --rounds 1; is "$on" "$want"; tell $was
  yes "  nothing stays on HOST" 0 "$(grep -c "folder is still on" "$W/out")"
  case $want in 5*) yes "  it says that $HOST_IS is this same computer" 1 "$(sed -n 2p "$W/out" | grep -c "^$HOST_IS is this same computer")" ;; esac
  was=$wrong; run "$G" "$HOST_IS" --rounds 1 --without-rule 1; is "$on, with rule 1 taken out" "1 LOST OR WRONG on"; tell $was
  missing "  it names a save" "$r/first"
  there=$(sed -n "s/^The second computer's folder is still on [^:]*: //p" "$W/out")
  case $there in
    */second-machine.??????) n=$(${SSH:-ssh -o BatchMode=yes} "$HOST_IS" "ls '$there/second/brains' | wc -l; rm -rf '$there'" | tr -d ' '); [ "${n:-0}" -gt 0 ] && ok "  the second computer's brains stay there as evidence: $n" || no "  there are no brains in $there" ;;
    *) no "  nothing says where the second computer's folder is" ;;
  esac
else out "a stand-in for the second computer: python3 isn't here"; fi
unset SSH
# The evidence can't be read on the computer that has it. Something stands before the program here: once it says a line that is no text, where a save could stand, it gives
# one brain that doesn't open, and it puts a folder where the second half looks whether a copy is whole.
mkdir "$W/odd"; cp "$P/source.txt" "$P/without" "$W/odd/"; cp "$P/with" "$W/odd/real"; cat > "$W/odd/with" << 'END'
#!/bin/sh
case "$1 $2" in
  "second "*) mkdir -p "$2/has/with_connection-cut_01-second.incomplete" ;;
  "lead "*/with_first-dies_01-first) [ -e "$0.said" ] || { : > "$0.said"; printf 'saved \377\n'; } ;;
  "names "*/with_folder-gone_01-first) "${0%/*}/real" "$@" | sed '1s/.*/it was there and could not be read/'; exit ;;
esac
exec "${0%/*}/real" "$@"
END
chmod +x "$W/odd/with"; was=$wrong; run --programs "$W/odd" --rounds 1; is "one computer can't read its own evidence" "3 NOT PROVEN"; tell $was
for x in "first-dies, round 1: missing or changed: lists/with_first-dies_01-first.txt" "connection-cut, round 1: missing or changed: has/with_connection-cut_01-second.incomplete" "folder-gone, round 1: missing or changed: has/with_folder-gone_01-first.txt"; do names "^- $x"; done
yes "  these three brains stay as evidence, and the others don't" "connection-cut first-dies folder-gone" "$(cd "$r/first/brains" && echo $(ls -d with_* | sed 's/^with_//; s/_01-first$//'))"
if command -v python3 > /dev/null; then
  # The program on HOST ends by itself also when nobody ever spoke to it: ssh starts it here, and then gives no connection.
  echo "case \" \$* \" in *' -N '*) exit 255 ;; esac; exec python3 -I '$here/tests/stand-in-ssh.py' \"\$@\"" > "$W/no-way.sh"; mkdir "$W/far3"
  (FAR_HOME=$W/far3 SSH="sh $W/no-way.sh"; export FAR_HOME SSH; exec sh "$K/run.sh" "$G" HOST --results "$W/s3" > "$W/out3" 2> "$W/err3") & m3=$!
  n=0; until [ -s "$(echo "$W"/far3/second-machine.*/pid)" ] || [ $n -ge 60 ]; do n=$((n + 1)); sleep 1; done; q3=$(sed 's/:.*//' "$W"/far3/second-machine.*/pid); b3=$(date +%s)
  (n=0; while kill -0 $q3 2> /dev/null && [ $n -lt 170 ]; do n=$((n + 1)); sleep 1; done; echo $(($(date +%s) - b3)) > "$W/after3") & w3=$!
  # The program on HOST ends by itself: once ssh is gone for good, and once run.sh was killed so that it couldn't say anything.
  for x in 1 2; do
    mkdir "$W/far$x"; (FAR_HOME=$W/far$x SSH_GONE=$W/gone$x SSH="python3 -I $here/tests/stand-in-ssh.py"; export FAR_HOME SSH_GONE SSH; exec sh "$K/run.sh" "$G" HOST --results "$W/s$x" > "$W/out$x" 2> "$W/err$x") & [ $x = 1 ] && m1=$! || m2=$!
  done
  n=0; until grep -q "saves acknowledged" "$W/err1" && grep -q "saves acknowledged" "$W/err2" || [ $n -ge 300 ]; do n=$((n + 1)); sleep 1; done
  q1=$(sed 's/:.*//' "$W"/far1/second-machine.*/pid); q2=$(sed 's/:.*//' "$W"/far2/second-machine.*/pid); kill -0 $q1 && kill -0 $q2 || no "the programs on HOST aren't there"
  : > "$W/gone1"; kill -9 $m2; b=$(date +%s); sleep 5; yes "run.sh was killed with kill -9: nothing of it goes on here" 0 "$(ps -A -o args= | grep -c "^[^ ]*with first $W/s2\|^python3.*stand-in-ssh.py.*-N.*$(sed 's/.*://' "$W"/far2/second-machine.*/second/address):\|^python3.*:$(sed 's/.*://' "$W"/far2/second-machine.*/second/address) ")"
  n=0; while { kill -0 $q1 || kill -0 $q2; } 2> /dev/null && [ $n -lt 150 ]; do n=$((n + 1)); sleep 1; done; n=$(($(date +%s) - b))
  for x in 1 2; do q=$([ $x = 1 ] && echo $q1 || echo $q2); what=$([ $x = 1 ] && echo "ssh is gone" || echo "run.sh is gone"); ! kill -0 $q 2> /dev/null && ok "$what: the program on HOST has ended by itself after $n seconds at most" || { no "$what: the program on HOST still runs after $n seconds"; kill $q; }; done
  wait $m1; c=$?; cp "$W/out1" "$W/out"; is "  and run.sh itself says that it isn't finished" "3 NOT FINISHED"; names "^The second computer's folder is still on HOST: "
  wait $w3; n=$(cat "$W/after3"); [ "$n" -ge 80 ] && [ "$n" -le 100 ] && ok "nobody ever spoke to the program on HOST: it has ended by itself after $n seconds" || no "nobody ever spoke to the program on HOST: it was there for $n seconds"
  kill -TERM $m3 $q3 2> /dev/null; wait $m3; yes "  and run.sh can be stopped there" 130 $?
  for s in INT TERM; do
    rm -rf "$r"; python3 -I "$here/tests/stop.py" $s "$W/err" "saves acknowledged" sh "$K/run.sh" "$G" --results "$r" > "$W/out"; c=$?; is "somebody stops it ($s)" "130 NOT FINISHED"; yes "  nothing goes on running" 0 "$(running)"
  done
else out "somebody stops it: python3 isn't here"; fi
rm -rf "$r"; sh "$K/run.sh" "$G" --rounds 1 --results "$r" > "$W/out" 2> "$W/err" & m=$!
n=0; until grep -q "saves acknowledged" "$W/err" || [ $n -ge 300 ]; do n=$((n + 1)); sleep 1; done; pkill -9 -f "with second $r"; wait $m; c=$?; is "the second half dies in the middle" "3 NOT FINISHED"
two() { rm -rf "$W/b"; { sh "$K/run.sh" --programs "$1" --results "$W/b" --serve 127.0.0.1:$2 > "$W/outb" 2>&1; echo "$? $(tail -n 2 "$W/outb" | sed -n 1p)" > "$W/codeb"; } & sleep 1; run --programs "$P" --other 127.0.0.1:$2 --rounds 1; wait; }
two "$P" 7455; is "started as two halves, without ssh" "5 ONE COMPUTER ONLY"; yes "  the second half doesn't end like a good result" "3 NOT PROVEN: this half" "$(cut -c 1-23 "$W/codeb")"
cp -R "$P" "$W/other"; echo other >> "$W/other/source.txt"; two "$W/other" 7456; is "the two halves are of different commits" "3 NOT PROVEN"
cp -R "$P" "$W/same"; cp "$P/with" "$W/same/without"; run --programs "$W/same" --rounds 1; is "a control that can't lose anything" "3 NOT PROVEN"
yes "the checkout is as it was" "$before" "$(state)"
# A commit that the patches don't fit, in a copy.
git init -q "$W/g"; (cd "$W/g" && git -C "$G" archive HEAD rust-next/stage1-integrated | tar -xf - && git add -A && git -c user.name=x -c user.email=x@x -c commit.gpgsign=false commit -qm old && git tag old && f=rust-next/stage1-integrated/crates/gbrain-records/src/lib.rs && sed 's/^pub mod /pub  mod /' $f > "$W/edit" && cat "$W/edit" > $f && git -c user.name=x -c user.email=x@x -c commit.gpgsign=false commit -qam new)
run "$W/g"; is "the patches don't fit this commit" "4 NOT POSSIBLE HERE: the patches fit neither"
# Patch 3, the test for GBrain's own suite: red without the three rules, green with them.
t=$W/suite; mkdir "$t"; git -C "$G" archive "$(cut -d ' ' -f 1 "$P/source.txt")" rust-next/stage1-integrated | tar -xf - -C "$t"; git init -q "$t"
suite() { (cd "$t/rust-next/stage1-integrated" && TMPDIR=$W CARGO_TARGET_DIR=$W/target cargo test --locked -p gbrain-records --test on_two_machines) > "$W/err" 2>&1; sed -n 's/^test result: [A-Za-z]*\. \([0-9]* passed; [0-9]* failed\).*/\1/p' "$W/err"; }
(cd "$t" && git apply --whitespace=nowarn "$here/patches/1-second-folder.patch" && git apply --whitespace=nowarn "$here/patches/3-test.patch"); was=$wrong
yes "the test for GBrain's own suite, without the three rules" "1 passed; 4 failed" "$(suite)"; [ $wrong = $was ] || tail -n 15 "$W/err"
(cd "$t" && git apply --whitespace=nowarn "$here/patches/2-three-rules.patch"); was=$wrong
yes "the same with them" "5 passed; 0 failed" "$(suite)"; [ $wrong = $was ] || tail -n 15 "$W/err"
ends
