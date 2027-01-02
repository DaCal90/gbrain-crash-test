#!/bin/sh
# Counts what run.sh has written down, with sort, comm and awk only, and says what it means. A recorded run is unpacked with gzip.
#   sh count.sh FOLDER                          the folder `first` of the results. What the second computer wrote has come there, with its checksums
#   sh count.sh recorded/two-computers.txt.gz   the same for a run that was put into one file, packed or not
#
# A save is lost if it was acknowledged and isn't on both computers at the end, and wrong if one of them has it with another text. Both need all lists of that
# round unchanged. One that only one of them has is lost once both had come together again. A round without its fault proves nothing, but a loss in it is a loss.
# NOTHING LOST needs more than that no loss was found. Each round that was asked for has to be there once, with its fault, a program killed on either side and two
# brains that open. And the control has to have lost saves, counted in the same way, in each of the five. Whatever is missing makes it NOT PROVEN.
# A list, a receipt or a copy that is there and can't be read makes it NOT PROVEN too. It's never taken for an empty one.
# It writes lost.txt and result.json into FOLDER, and only into one that run.sh made.
LC_ALL=C; export LC_ALL
MARK="run.sh of second-machine made this folder"
t=$(mktemp -d "${TMPDIR:-/tmp}/second-machine.XXXXXX") && t=$(cd "$t" && pwd) || exit 2
trap 'rm -rf "$t"' EXIT; trap 'exit 130' INT TERM
# A list that was cut off here would say that less is lost, or more. So nothing is said at all. With a name it's that file that can't be read.
full() {
  if [ -n "${1-}" ]; then echo "NOT PROVEN: $1 can't be read, so nothing was counted"; cat "$t/why"; else echo "NOT PROVEN: this computer couldn't count it to its end. Is ${TMPDIR:-/tmp} full?"; fi
  exit 3
}
# Each file is read here, once, and counted from $t.
take() { cat "$1" > "$t/$2" 2> "$t/why" || full "$1"; }
case ${1-} in
  *.txt | *.gz)
    [ -e "$1" ] || { echo "there is no $1" >&2; exit 2; }
    take "$1" recorded
    # Whether a packed one is whole, gzip knows only at its end. So nothing is counted before that.
    case $1 in *.gz) mv "$t/recorded" "$t/recorded.gz" && gzip -dc "$t/recorded.gz" > "$t/recorded" 2> "$t/why" || full "$1" ;; esac
    d=$t/run; mkdir "$d" "$d/lists" "$d/has" "$d/second" && awk -v to="$d" -f "$(dirname "$0")/recorded/unpack.awk" "$t/recorded" && echo "$MARK" > "$d/made-by.txt" || full "$1"
    sh "$0" "$d" > "$t/report"; code=$?
    sed "s#^Everything it wrote: .*#Counted again from a run that was recorded earlier: $1#; s#^The first 10 of them, and the others are in .*#The first 10 of them:#" "$t/report" || code=3; exit $code ;;
esac
[ -n "${1-}" ] && cd "$1" || { echo "sh count.sh FOLDER" >&2; exit 2; }
[ "$(head -n 1 made-by.txt 2> /dev/null)" = "$MARK" ] || { echo "run.sh didn't make $1, so nothing in it was counted or changed" >&2; exit 2; }
if command -v sha256sum > /dev/null; then sha() { sha256sum "$@"; }; else sha() { shasum -a 256 "$@"; }; fi
tab=$(printf '\t')
: > "$t/all.tsv"; : > "$t/good"; : > "$t/named"; : > "$t/missing"; : > "$t/lost.txt"
lacks() { echo "$1" >> "$t/missing" || full; }
# One that is missing stays empty in $t, and a check further down says so.
once() { : > "$t/$2" || full; [ ! -e "$1" ] || take "$1" "$2"; }
for file in source.txt rounds.tsv kernels.tsv; do once $file $file; done
for d in first second; do
  from=; [ $d = first ] || from=second/; sums=${from}evidence.sha256
  once ${from}receipt.json $d.json; once $sums $d.sums
  [ -s "$t/$d.sums" ] || { lacks "there is no $sums"; continue; }
  cut -c 67- "$t/$d.sums" >> "$t/named" || full
  sha -c "$t/$d.sums" 2> /dev/null > "$t/sums"; sed -n 's/: OK$//p' "$t/sums" >> "$t/good" || full
  [ "$(grep -c ': OK$' "$t/sums")" = "$(grep -c '' "$t/$d.sums")" ] || lacks "missing or changed: $(grep -v ': OK$' "$t/sums" | sed 's/: FAILED.*//' | head -n 3 | tr '\n' ' ')of $sums"
done
in_() { grep -Fxq "$2" "$t/$1"; case $? in 0) ;; 1) return 1 ;; *) full ;; esac; }
good() { in_ good "$1"; }
# It's there, or a checksum names it, and it isn't the one that the checksum is of.
bad() { { [ -e "$1" ] || in_ named "$1"; } && ! good "$1"; }
of() { sed -n "s/^ *\"$2\": \"\\{0,1\\}\\([^\",]*\\)\"\\{0,1\\},\\{0,1\\}\$/\\1/p" "$t/$1.json"; }
many() { lines=$(wc -l < "$1") && echo $((lines)); }
# The first word of each line, each once.
ids() { cut -d ' ' -f 1 "$1" > "$t/cut" && sort -u "$t/cut"; }
# Each save of a list, by its name: who acknowledged it, and what is wrong with it.
name() {
  ids "$1" > "$t/these" || full
  for side in first second; do
    ids "$t/$side" > "$t/x" && comm -12 "$t/x" "$t/these" > "$t/cut" && awk -v c="$case" -v r="$round" -v s="$side" -v w="$2" '{ printf "%s\t%s\tacknowledged by the %s in %s, round %d\n", $0, w, s, c, r }' "$t/cut" >> "$t/lost.txt" || full
  done
}
# One line for each round: its name, how many saves the first one acknowledged alone, whether the fault happened, whether the two came together again, and how
# many programs were killed on the first and on the second computer.
good rounds.tsv || lacks "missing or changed: rounds.tsv"
five="first-dies|second-dies-catching-up|connection-cut|connection-cut-and-takeover|folder-gone"
row="^(with|without)_($five)_[0-9][0-9]+$tab[0-9]+$tab[^$tab]+$tab[^$tab]+$tab[0-9]+$tab[0-9]+\$"
awk -v row="$row" '$0 ~ row' "$t/rounds.tsv" > "$t/rows" || full
[ "$(grep -c '' "$t/rounds.tsv")" = "$(many "$t/rows")" ] || lacks "rounds.tsv has a line that isn't one of a round"
while IFS=$tab read -r key alone fault together k1 k2; do
  rules=${key%%_*}; rest=${key#*_}; case=${rest%_*}; round=${rest##*_}; no= shape=
  for side in first second; do
    good "lists/$key-$side.txt" || no="$no lists/$key-$side.txt"
    # A folder that was deleted for good and never came back has no pages, and one that isn't whole doesn't open.
    if good "has/$key-$side.gone"; then shape="$shape${shape:+, }the $side computer has no copy any more"
    elif good "has/$key-$side.incomplete"; then shape="$shape${shape:+, }the copy on the $side computer isn't whole and doesn't open"; fi
    good "has/$key-$side.txt" || good "has/$key-$side.gone" || no="$no has/$key-$side.txt"
    for file in "has/$key-$side.gone" "has/$key-$side.incomplete"; do ! bad "$file" || no="$no $file"; done
  done
  if [ -n "$no" ]; then
    printf '%s\t%s\t%s\t0\t0\t0\t0\t0\t0\t0\t0\t%s\t\n' "$rules" "$case" "$round" "missing or changed:$no" >> "$t/all.tsv" || full
    continue
  fi
  for side in first second; do take "lists/$key-$side.txt" $side; done
  sort -u "$t/first" "$t/second" > "$t/told" || full
  # `sure`: in every copy that is a whole brain. `both`: in every copy there is. `any`: in at least one whole brain.
  cp "$t/told" "$t/sure" && cp "$t/told" "$t/both" || full
  : > "$t/any"; : > "$t/wrong"; whole=0
  for side in first second; do
    : > "$t/has-$side"; good "has/$key-$side.txt" || { [ "$rules" = without ] || : > "$t/both"; continue; }
    take "has/$key-$side.txt" x; sort -u "$t/x" > "$t/has-$side" && comm -12 "$t/both" "$t/has-$side" > "$t/x" && mv "$t/x" "$t/both" || full
    good "has/$key-$side.incomplete" && continue
    # This one has it with another text. Nothing excuses that, also if the other one is right.
    comm -23 "$t/told" "$t/has-$side" > "$t/x" && awk 'FILENAME == ARGV[1] { has[$1]; next } $1 in has' "$t/has-$side" "$t/x" > "$t/cut" && sort -u "$t/wrong" "$t/cut" > "$t/x" && mv "$t/x" "$t/wrong" || full
    whole=$((whole + 1)); comm -12 "$t/sure" "$t/has-$side" > "$t/x" && mv "$t/x" "$t/sure" && sort -u "$t/any" "$t/has-$side" > "$t/x" && mv "$t/x" "$t/any" || full
  done
  comm -23 "$t/told" "$t/sure" > "$t/lacks" && comm -23 "$t/sure" "$t/both" > "$t/unresolved" &&
    comm -23 "$t/lacks" "$t/wrong" > "$t/x" && comm -12 "$t/x" "$t/any" > "$t/one" && comm -23 "$t/x" "$t/any" > "$t/none" || full
  # Counted in another way, and the parts have to add up to it.
  n=$(awk '!was[$0]++ { n++ } END { print n + 0 }' "$t/first" "$t/second") && told=$(many "$t/told") && both=$(many "$t/both") && lacks=$(many "$t/lacks") &&
    unresolved=$(many "$t/unresolved") && one=$(many "$t/one") && none=$(many "$t/none") && wrong=$(many "$t/wrong") || full
  [ "$n" = "$told" ] && [ "$n" = $((both + lacks + unresolved)) ] && [ "$lacks" = $((one + none + wrong)) ] || full
  # No whole brain is left at all, so nobody can read them.
  shut=0; [ $whole -gt 0 ] || shut=$unresolved
  why=; [ "$fault" = yes ] || why=$fault
  [ "$k1" -gt 0 ] && [ "$k2" -gt 0 ] || why="${why:+$why, }no program was killed on the $([ "$k1" -gt 0 ] && echo second || echo first) computer"
  [ "$n" -gt 0 ] || why="${why:+$why, }no save was acknowledged"
  [ "$together" = yes ] && apart= || apart=$together
  if [ "$rules" = with ]; then
    [ -z "$shape" ] || apart="${apart:+$apart, }$shape"; why="$why${why:+${apart:+, }}$apart"
    name "$t/none" "on neither of the two"; name "$t/wrong" "there, but with another text"
    if [ -z "$apart" ]; then
      comm -12 "$t/has-first" "$t/one" > "$t/left" || full
      name "$t/left" "only on the first"; comm -23 "$t/one" "$t/left" > "$t/right" || full
      name "$t/right" "only on the second"
    fi
    [ $shut = 0 ] || name "$t/unresolved" "can't be read, because the only copy left isn't whole"
  fi
  printf '%s\t%s\t%s\t%d\t%d\t%d\t%d\t%d\t%d\t%d\t%d\t%s\t%s\n' "$rules" "$case" "$round" "$told" "$both" "$one" "$none" "$wrong" "$alone" "$unresolved" $shut "$why" "$apart" >> "$t/all.tsv" || full
done < "$t/rows"
# One receipt of each computer, and each of them is about exactly these checksums.
for d in first second; do [ "$(of $d evidence)" = "$(sha < "$t/$d.sums" | cut -c 1-64)" ] || lacks "the receipt of the $d computer is missing or doesn't fit"; done
[ -n "$(of first source)" ] && [ "$(of first source)" = "$(of second source)" ] || lacks "the two didn't run the same commit and patches"
[ "$(of first source)" = "$(sha < "$t/source.txt" | cut -c 1-64)" ] || lacks "missing or changed: source.txt, so nobody knows which commit it was"
asked=$(of first asked)
case $asked in '' | *[!0-9]* | 0*) asked=0; lacks "nobody knows how many rounds were asked for" ;; esac
# What each of the two counted for itself has to be what rounds.tsv has.
set -- $(awk -F '\t' '{ a += $5; b += $6 } END { print NR, a + 0, b + 0 }' "$t/rows")
[ "$asked $1 $2" = "$(of second asked) $(of first rounds) $(of first killed)" ] && [ "$1 $3" = "$(of second rounds) $(of second killed)" ] ||
  lacks "rounds.tsv has other numbers of rounds or killed programs than the two receipts"
# One computer or two? Each start of a system has an ID of its own, but two containers on one computer can each be given another one. They still share the
# kernel, and its counters. What the other half read then always lies between what was read here right before and right after. One time that it doesn't is the
# proof of two kernels. A Mac has no such counters, and no containers of its own either.
a=$(of first boot); b=$(of second boot); through=$(of first through)
kernels=unknown; ! good kernels.tsv || kernels=$(awk -F '\t' '
  { for (i = 1; i <= 6; i++) if ($i !~ /^[0-9]+$/) odd = 1; else if ($i + 0 == 0) zero++ }
  $1 + 0 > $3 + 0 || $3 + 0 > $5 + 0 || $2 + 0 > $4 + 0 || $4 + 0 > $6 + 0 { if (!apart) { apart = 1; here = $1; there = $3 } }
  $5 + 0 > $1 + 0 { moves++ }
  END { print odd || NR < 20 || (zero && zero < NR * 6) ? "unknown" : zero ? "none" : apart ? "two " here " " there : moves == NR ? "one" : "unknown" }' "$t/kernels.tsv")
case "$kernels $(of first system) $(of second system)" in "none Darwin "*" Darwin "*) kernels="mac" ;; esac
case " $a $b " in
  *"  "* | *" e3b0c44298fc1c14 "*) machines=unknown; saw="at least one of them has no start ID" ;;
  *) case "$through $kernels" in
    here*) machines=one; saw="Both halves were started on it" ;;
    ssh* | other*)
      if [ "$a" = "$b" ]; then machines=one; saw="Both halves have the same start ID"
      else case $kernels in
        one) machines=one; saw="The two halves have different start IDs, but the counters of one kernel. That's how two containers on one computer look" ;;
        two*) machines=two; saw="The two have different start IDs, and each kernel counts for itself" ;;
        mac) machines=two; saw="The two have different start IDs" ;;
        *) machines=unknown; saw="the start IDs are different, but two containers on one computer can have that too, and the counters of the kernels can't be compared" ;;
      esac; fi ;;
    *) machines=unknown; saw="nothing says how the two halves were started" ;;
  esac ;;
esac
virtual=$(of first virtual); virtual2=$(of second virtual)
[ -e finished ] && finished=$(cat finished) || finished="it stopped before its end"
source=$(sed -n 1p "$t/source.txt") || full; set -- $source
awk -F '\t' -v machines="$machines" -v saw="$saw" -v kernels="$kernels" -v virtual="${virtual:-unknown}" -v virtual2="${virtual2:-unknown}" -v asked="$asked" -v finished="$finished" -v missing="$t/missing" -v lost_txt="$t/lost.txt" -v json_file="$t/result.json" \
  -v commit="$(echo "${1-}" | cut -c 1-12)" -v note="$(echo "${3-}" | tr - ' ')" -v minutes="$(of first minutes)" -v k1="$(of first killed)" -v k2="$(of second killed)" -v folder="$(pwd)" -v named_host="${SECOND_NAMED-}" '
  function c(n,  a, b) { a = sprintf("%.0f", n); while (length(a) > 3) { b = "," substr(a, length(a) - 2) b; a = substr(a, 1, length(a) - 3) } return a b }
  function s(n, one, more) { return c(n) " " (n == 1 ? one : more) }
  function open_(what) { open[++opens] = what }
  BEGIN { m = split("first-dies second-dies-catching-up connection-cut connection-cut-and-takeover folder-gone", order, " ") }
  { k = $2; where = $2 ", round " ($3 + 0); there[$1, k, $3 + 0]++ }
  # 4 acknowledged, 5 in every copy, 6 in one whole brain only, 7 in none, 8 there with another text, 9 acknowledged when it mustn\047t, 10 unresolved, 11 no whole brain is left,
  # 12 why it shows nothing, 13 why the two aren\047t the same again. That is how the control may end.
  # In the control a save counts as lost when the same would be called lost with the rules. The others that aren\047t on both are unresolved.
  $1 == "without" { if ($12 != "") { blind_why[k] = where " of the control: " $12; next } gone = $7 + $8 + $11 + ($13 == "" ? $6 : 0)
    cr[k]++; cc[k] += $4; cl[k] += $4 - $5; cg[k] += gone; cu[k] += $4 - $5 - gone; next }
  { all_rounds++
    # Gone from both, or there with another text: no reason excuses that. On one only: that is how it may be until they have come together. Whether the
    # fault happened has nothing to do with it.
    only = $13 == "" ? $6 : 0; bad = $7 + $8 + $9 + $11 + only
    if ($9) also = also "- " where ": " s($9, "save was", "saves were") " acknowledged by the first while it was cut off or replaced\n"
    if (bad) { lost += $7 + only; wrong += $8; alone += $9; shut += $11 }
    reason = $12; if ($10 > $11) reason = reason (reason == "" ? "" : ", ") s($10, "save is", "saves are") " unresolved: only a copy that isn\047t whole lacks " ($10 == 1 ? "it" : "them")
    if (reason != "") { open_(where ": " reason); if (!bad) next }
    r[k]++; n[k] += $4; f[k] += $5; l[k] += $4 - $5; rounds++; told += $4 }
  END {
    on_both = machines == "one" ? "in both folders" : "on both"
    while ((got = (getline row < missing)) > 0) { if (row != "") { if (first_missing == "") first_missing = row; list = list "- " row "\n" } }
    if (got < 0) exit 2
    for (i = 1; i <= m; i++) for (j = 1; j <= asked; j++) if (!there["with", order[i], j]) { gaps++; if (gap == "") gap = order[i] ", round " j }
    for (x in there) { split(x, w, SUBSEP); if (there[x] > 1 || w[3] < 1 || w[3] > (w[1] == "with" ? asked : 1)) stray = w[2] ", round " w[3] }
    if (gaps) gap = s(gaps, "round", "rounds") " of the " c(m * asked) " that were asked for " (gaps == 1 ? "isn\047t" : "aren\047t") " there: " gap (gaps > 1 ? " and " (gaps - 1) " more" : "")
    for (i = 1; i <= m; i++) { k = order[i]; if (blind_why[k] == "" && !cg[k]) { blind = blind (blind == "" ? "" : ", ") k; blinds++ } if (why_blind == "") why_blind = blind_why[k] }
    if (blinds == m) blind = "the same test without the three rules lost nothing either, so nobody knows whether it would notice"
    else if (blinds) blind = "the same test without the three rules lost nothing for certain in " blind ", so nobody knows whether it would notice a loss there"
    if (stray != "") stray = "rounds.tsv has a round twice, or one that nobody asked for: " stray
    if (note != "") taken = note " on purpose, and these rounds lost nothing. So they say nothing about the three rules"
    if (machines == "unknown") unknown = "nobody knows whether these were two computers: " saw
    if (gap != "") list = list "- " gap "\n"; if (stray != "") list = list "- " stray "\n"; for (i = 1; i <= m; i++) if (blind_why[order[i]] != "") list = list "- " blind_why[order[i]] "\n"; if (blind != "") list = list "- " blind "\n"; if (unknown != "") list = list "- " unknown "\n"
    if (lost + wrong + alone + shut) {
      code = 1; word = "LOST OR WRONG"; on = machines == "one" ? " on one computer" : machines == "two" ? " on two computers" : ""
      if (lost) what = s(lost, "acknowledged save isn\047t", "acknowledged saves aren\047t") " " on_both
      if (shut) what = what (what == "" ? "" : ", ") s(shut, "can\047t", "can\047t") " be read any more, because the only copy left isn\047t whole"
      if (wrong) what = what (what == "" ? "" : ", ") s(wrong, "has", "have") " another text"
      if (alone) what = what (what == "" ? "" : ", ") s(alone, "was", "were") " acknowledged by a first computer that was cut off or replaced"
      what = what ", of " c(told)
    } else {
      why = finished != "" ? finished : first_missing != "" ? first_missing : stray != "" ? stray : gap != "" ? gap : opens ? open[1] : why_blind != "" ? why_blind : blind != "" ? blind : taken != "" ? taken : unknown
      if (why == "" && rounds != m * asked) why = "only " c(rounds + 0) " of " c(m * asked) " rounds count"
      if (why != "" || !told) { code = 3; word = finished != "" ? "NOT FINISHED" : "NOT PROVEN"
        what = !told ? "nothing was looked at" (why == "" ? "" : ". " toupper(substr(why, 1, 1)) substr(why, 2)) : "nothing is lost in what was looked at, " s(told, "acknowledged save", "acknowledged saves") ", but " why }
      else if (machines == "one") { code = 5; word = "ONE COMPUTER ONLY"; what = "nothing is lost between two folders on it, " c(told) " acknowledged saves of " rounds " rounds. Two computers weren\047t tested" }
      else if (machines == "two") { code = 0; word = "NOTHING LOST"; on = " on two computers"; what = "all " c(told) " acknowledged saves of " rounds " rounds are on both, each with its text" }
      else { code = 3; word = "NOT PROVEN"; what = "nobody knows whether these were two computers" }
    }
    line = word on ": " what (code == 3 && machines == "one" ? ". One computer only" : "")
    print line
    if (code == 5) print named_host == "" ? "To test two, start it again with the name of the second computer at the end, as you give it to ssh." : named_host " is this same computer. To test two, put the name of another one in its place."
    if (code == 1) {
      while ((got = (getline row < lost_txt)) > 0) { split(row, w, "\t"); if (++named <= 10) saves[named] = "- " w[1] ": " w[2] ", " w[3] }
      if (got < 0) exit 2
      if (named) print "\n" (named > 10 ? "The first 10 of them, and the others are in " folder "/lost.txt:" : "Which:")
      for (i = 1; i <= named && i <= 10; i++) print saves[i]
      print (named || also == "" ? "" : "\n") also
    }
    printf "GBrain %s with patches 1 and 2%s. The whole run, control included: %s, %s killed with SIGKILL.\n", commit == "" ? "(nobody knows which commit)" : commit, note == "" ? "" : ", but " note " on purpose", minutes == "" ? "nobody knows how long" : minutes " minutes", s(k1 + k2, "program", "programs")
    if (machines == "two") { split(kernels, w, " "); printf "Two computers: %s%s. %s\n", saw, w[1] == "two" ? ": " c(w[2]) " task switches here, and " c(w[3]) " there at the same moment" : "", virtual == "none" && virtual2 == "none" ? "Neither is a virtual machine." : "Virtual machine? This one says \"" virtual "\", the other one \"" virtual2 "\". Two of them on the same hardware would look the same here." }
    else if (machines == "one") print "One computer: " saw "."
    else print "One computer or two? Nobody knows: " saw "."
    printf "\n%-28s | %-33s | %s\n", "", note == "" ? "with the three rules" : note, "the control: only patch 1"
    printf "%-28s | %6s %13s %12s | %6s %13s %12s %11s\n", "", "rounds", "acknowledged", "not on both", "rounds", "acknowledged", "not on both", "unresolved"
    json = ""
    for (i = 1; i <= m; i++) { k = order[i]
      printf "%-28s | %6d %13s %12s | %6d %13s %12s %11s\n", k, r[k], c(n[k]), r[k] ? c(l[k]) : "-", cr[k], c(cc[k]), cr[k] ? c(cl[k]) : "-", cr[k] ? c(cu[k]) : "-"
      json = json (i > 1 ? "," : "") "\n  {\"case\": \"" k "\", \"rounds\": " r[k] + 0 ", \"acknowledged\": " n[k] + 0 ", \"on_both\": " f[k] + 0 ", \"control\": {\"rounds\": " cr[k] + 0 ", \"acknowledged\": " cc[k] + 0 ", \"on_both\": " cc[k] - cl[k] ", \"lost\": " cg[k] + 0 ", \"unresolved\": " cu[k] + 0 "}}" }
    print "\nUnresolved saves are among those not on both, but nobody can call them lost for certain: only a copy that doesn\047t open lacks them, or the two hadn\047t come\ntogether again."
    if (opens) { printf "\nThese rounds don\047t count, or not as a whole:\n"; for (i = 1; i <= opens; i++) print "- " open[i] }
    if (list != "") printf "\nWhat is missing until it proves something:\n%s", list
    if (machines == "one") print "\nBoth halves ran on this one computer, so this is no result for two."
    print "\nIt didn\047t look at: a power cut, a slow or bad line, a big brain, Git repositories, embeddings, what readers see, saving while the second one is away,\nand who decides the takeover. Here the test does."
    print "Everything it wrote: " folder
    gsub(/"/, "\\\"", line)
    print "{\n \"answer\": \"" line "\",\n \"exit\": " code + 0 ",\n \"commit\": \"" commit "\",\n \"computers\": \"" machines "\",\n \"rounds_asked_for\": " m * asked ",\n \"rounds\": " rounds + 0 ",\n \"rounds_that_dont_count\": " all_rounds - rounds ",\n \"acknowledged\": " told + 0 ",\n \"killed\": " k1 + k2 ",\n \"cases\": [" json "\n ]\n}" > json_file
    close(json_file)
    exit code
  }' "$t/all.tsv" > "$t/report"
code=$?
# Nothing but the words themselves ends as a good result.
case $code in
  0) sed -n 1p "$t/report" | grep -q '^NOTHING LOST on two computers: all ' || code=3 ;;
  1 | 3 | 5) ;;
  *) full ;;
esac
cat "$t/report" || code=3
if [ -s "$t/lost.txt" ]; then mv "$t/lost.txt" lost.txt; else rm -f lost.txt; fi
mv "$t/result.json" result.json
exit $code
