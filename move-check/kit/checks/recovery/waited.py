"""Whether a recorded return had the moment that matters: an engine that somebody's save had started before `gbrain engine back` ended, and that had its answer only afterwards.

Times are seconds since the way back first wrote down that the brain has moved. An engine that begins after that is refused at once, so its life says how long a start takes on that machine.
One that was refused with `moved_back` and began longer before that moment than any start takes had passed the first look, waited, and was stopped by a second one.
Since 34f679fc76d7 the way back keeps the brain for two more seconds after that moment (`kept`), so that whoever had passed the first look gives up before the brain is free. Such an engine ends with `brain_in_use`.
When the brain was still kept then, that is a refusal after the wait too, whatever it's called. Where nobody keeps it, `brain_in_use` shows nothing: a moment later the brain was free."""
import re
IN_USE, NO_REFUSAL = 75, (74, 76)   # the engine's exit codes when another process has the brain, and when the disk is full or a later release wrote the brain
ENOUGH = 3   # returns with such an engine and without a loss, before "nothing is lost" is an answer
def server_of(env):
    """The name of the variable with the server's address, or None for PGLite. With --old-brain both the address is there for both halves, so PROOF_OLD_BRAIN decides."""
    name, old = env.get('DURING_POSTGRES'), env.get('PROOF_OLD_BRAIN')
    if old == 'postgres' and not name: raise LookupError('the old brain is on Postgres, and DURING_POSTGRES names no address')
    return name if name and old != 'pglite' else None
def said_of(ok, words): return 'unknown' if re.search(r"isn't known whether|\"(?:status|code)\": ?\"(?:write_)?pending\"", words) else 'acknowledged' if ok else 'refused'   # a save that gbrain confirmed, refused, or left open
HEADER = re.compile(r'\A---\n.*?\n---\n', re.S)
def same_text(want, has):
    """Whether the page says what was saved: True, False, or None where that can't be told, and then nobody may call it right.
    gbrain keeps a header apart and gives the text without it, and an older one gave it with. Nothing is taken from what gbrain gives: a text may itself begin with two rules, and without a `name: value` after the first one they are no header. A timeline it keeps apart too and writes in its own words."""
    if not isinstance(has, str): return None
    has, bare, is_header = has.strip(), HEADER.sub('', want).strip(), lambda text: bool(re.match(r'---\n[^\n:]+:[ \n]', text))
    if has == want.strip() or has == bare and is_header(want): return True
    # The same text below a header that is written in another way: nobody can tell from here whether the header says the same.
    return None if has == bare or 'imeline' in want or is_header(want) and is_header(has) and HEADER.sub('', has).strip() == bare else False
def held(rounds):
    """Whether these returns show that nothing is lost: ENOUGH of them had an engine that waited and was refused, and in none did an engine get the brain that was left. What that one took in may be nowhere, also when nobody heard an answer."""
    met = [waited(r) for r in rounds]
    return sum(m[1] > 0 for m in met) >= ENOUGH and not any(m[0] for m in met)
def is_enough(rounds, least):
    """Whether one more return would tell nothing new: three had the moment and nothing is lost, or a save is lost and `least` returns were made."""
    return len(rounds) >= least if any(r.get('acknowledged_and_not_there') for r in rounds) else held(rounds)
def waited(r):
    """(engines that got the brain that was left, engines that were refused after they had waited)"""
    all_ = [e for e in r.get('engines') or [] if 'began' in e]; starts = [e['ended'] - e['began'] for e in all_ if e['began'] > 0 and e.get('exit')]
    late = [e for e in all_ if e['began'] < 0 and e.get('ended', 1) > 0]
    kept = max((h.get('kept', 0) for h in r.get('held') or []), default=0)
    def stopped(e):
        code, said, looked_before = e.get('exit'), e.get('said', ''), -e['began'] > max([0.02, *starts])
        if not code: return False
        if 'moved back' in said.replace('moved_back', 'moved back'): return looked_before
        if not .02 < e['ended'] < kept: return False   # its last try, some milliseconds before its end, was after the moment too, and the brain was still kept
        return code == IN_USE or looked_before and code not in NO_REFUSAL and '"code"' in said   # a program that broke down has no code for it
    return sum(e.get('exit', 0) == 0 for e in late), sum(map(stopped, late))
