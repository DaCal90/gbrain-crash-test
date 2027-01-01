#!/usr/bin/env python3
"""Does a save that GBrain acknowledged survive a move to the Rust engine that was stopped, and the way back? And how long could nobody save?

    python3 -I recovery_check.py EVIDENCE.json [MORE.json ...] [--revision COMMIT] [--most-pause S] [--most-recovery S] [--writes]
    python3 -I recovery_check.py --journal RUN.journal --release-check RESULT.json      a run of gbrain-crash-test's `there-and-back`
    python3 -I recovery_check.py --move-log JOB.log                                     what move-cases.ts printed, one result for each case

One line of JSON for each check: scope, evidence_revision, check, status, expected, observed, reason. The last line is the verdict.

status   pass     the evidence shows it
         fail     the evidence shows that GBrain broke it
         missing  the evidence doesn't show it either way. It is never counted as a pass
exit     0 every check passed. 1 something failed. 2 usage, or a file that can't be read. 3 nothing failed, and something is missing

Every file is one rehearsal and is judged alone. Files are never added up, and the verdict says when they are of several revisions.
What a save is, by GBrain's answer and by what was read later:
  acknowledged     GBrain said yes. It has to be there until the next change of that page: survived, replaced (it was seen, then changed again), late (missing at
                   first, there from some moment on), lost, contradictory (readings take turns), or unobservable (nobody read the page in time, or it can't be read)
  refused          GBrain said no. It must not be there
  never_committed  no answer, and no reading ever showed it. No loss: nobody was told that it was saved
  committed_without_answer   no answer, and a reading showed it. Allowed
"""
import argparse, json, re, sys
from collections import Counter
from math import inf

START = 'before any save'
MOVE, BACK = 'gbrain engine move', 'gbrain engine back'
CLOSING, SAID = 'Closing the brain for saves.', re.compile(r'The brain was closed for saves for ([\d.]+) seconds')
class Unreadable(Exception): pass

# ---- What was read, in one shape. Times are seconds of one clock, or, from a journal, only an order.
def from_recording(path):
    """A file of record_stopped_move.py."""
    try: j = json.load(open(path, encoding='utf-8'))
    except (OSError, ValueError) as e: raise Unreadable(f'{path}: {e}')
    if not isinstance(j, dict) or j.get('format') != 'gbrain-recovery/1': raise Unreadable(f'{path} is no gbrain-recovery/1 file')
    try:
        by_page = {}
        for w in j['writes']: by_page.setdefault(w['page'], []).append(w)
        reads = []
        for r in j['reads']:
            same = [w for w in by_page.get(r['page'], []) if (w['op'] == 'delete' if r['state'] == 'absent' else w['op'] == 'save' and w['text_sha256'] == r.get('text_sha256'))]
            shows = None if r['state'] == 'unreadable' else [w['id'] for w in same] + ([START] if r['state'] == 'absent' else [])
            reads.append({'page': r['page'], 'from': r['from'], 'to': r['to'], 'phase': r['phase'], 'shows': shows, 'weak': False, 'why': r.get('why')})
        writes = [{'id': w['id'], 'page': w['page'], 'op': w['op'], 'sent': w['sent'], 'ended': w.get('ended'), 'answer': w.get('answer', 'unknown'), 'phase': w['phase']} for w in j['writes']]
        commands = [{k: c.get(k) for k in ('id', 'what', 'start', 'end', 'exit', 'signal', 'killed_at', 'lines')} for c in j['commands'] if c['what'] in (MOVE, BACK)]
        return {'scope': {'rehearsal': j['rehearsal'], **j.get('scope', {})}, 'revision': j.get('revision') or {}, 'clock': 'seconds' if 'seconds' in j.get('clock', '') else None, 'error': j.get('error'), 'commands': commands, 'writes': writes, 'reads': reads}
    except (KeyError, TypeError, AttributeError) as e: raise Unreadable(f'{path}: a part is missing or has another form: {type(e).__name__} {e}')

def from_journal(path, result):
    """A journal of gbrain-crash-test, and the line of JSON that release-check.ts printed for that run. The journal has an order, and no clock."""
    writes, reads, commands, clock = {}, [], [], 0
    try:
        for n, line in enumerate(open(path, encoding='utf-8'), 1):
            r = json.loads(line)
            if 'did' in r:
                m = re.fullmatch(r'(.*?)(?:, kill after (\d+) ms)?', r['did']); what = m[1]
                if what in (MOVE, BACK): commands.append({'id': f'line {n}', 'what': what, 'start': clock + .5, 'end': clock + .5, 'exit': r['code'], 'signal': 'SIGKILL' if m[2] and r['code'] is None else None, 'killed_at': None, 'lines': []})
            elif 'read' in r:
                clock = max(clock, r['to'])
                if r.get('in'): continue                       # another brain, such as a restored backup
                for page, *shows in r['shows']:
                    ids = [START if s < 0 else s for s in shows]; reads.append({'page': page, 'from': r['from'], 'to': r['to'], 'phase': r['read'], 'shows': ids, 'weak': len([i for i in ids if i != START and writes[i]['op'] != 'delete']) > 1, 'why': None})
            elif 'sent' in r:
                clock = max(clock, r['sent']); writes[r['n']] = {'id': r['n'], 'page': r['slug'], 'op': 'delete' if r['rev'] is None else 'save', 'sent': r['sent'], 'ended': None, 'answer': 'unknown', 'phase': r['op']}
            elif 'answered' in r:
                clock = max(clock, r['answered']); writes[r['n']] |= {'ended': r['answered'], 'answer': {'ok': 'acknowledged', 'refused': 'refused', 'unread': 'unsent'}.get(r['answer'], 'unknown')}
        rc = json.load(open(result, encoding='utf-8')) if result else {}
    except (OSError, ValueError, KeyError, TypeError) as e: raise Unreadable(f'{path}: {type(e).__name__} {e}')
    return {'scope': {'rehearsal': path.rsplit('/', 1)[-1], 'from': rc.get('from'), 'case': 'there-and-back'}, 'clock': 'order', 'error': None, 'commands': commands, 'writes': list(writes.values()), 'reads': reads,
            'revision': {'commit': rc.get('commit'), 'kind': 'full' if rc.get('commit') else 'unnamed', 'version': rc.get('gbrain'), 'engine_sha256': rc.get('engine_sha256')}}

# ---- What became of each save.
def follow(ev):
    """For each save its outcome, and the readings behind it. `right`: the page was as one of the changes left it that can have been the last one then."""
    pages, of_page = {}, {}
    for w in ev['writes']: pages.setdefault(w['page'], []).append(w)
    for r in sorted(ev['reads'], key=lambda r: (r['to'], r['from'])): of_page.setdefault(r['page'], []).append(r)
    returned = max([c['end'] for c in ev['commands'] if c['what'] == BACK and c['exit'] == 0], default=None)
    outcomes = {}
    for page, writes in pages.items():
        reads, done = of_page.get(page, []), [w for w in writes if w['answer'] == 'acknowledged']
        def could_be_last(r):
            """Not refused, begun before the reading ended, and not surely covered by another acknowledged change."""
            some = [w for w in writes if w['answer'] not in ('refused', 'unsent') and w['sent'] < r['to']]
            covers = lambda x, w: x is not w and x['ended'] < r['from'] and w['answer'] == 'acknowledged' and w['ended'] < x['sent']
            some = [w for w in some if not any(covers(x, w) for x in done)]
            return {w['id'] for w in some} | (set() if any(x['ended'] < r['from'] for x in done) else {START})
        judged = [(r, None if r['shows'] is None else bool(could_be_last(r) & set(r['shows'])), could_be_last(r)) for r in reads]
        shown = {i for r in reads if r['shows'] and not r['weak'] and len([s for s in r['shows'] if s != START]) == 1 for i in r['shows']}
        for w in writes:
            if w['answer'] == 'refused':
                # A text that only this save has. A refused deletion can't be told from a page that was never there.
                seen = [r for r in reads if r['from'] > w['ended'] and r['shows'] and w['op'] == 'save' and w['id'] in r['shows'] and not (set(r['shows']) & could_be_last(r))]
                later = [r for r in reads if r['from'] > w['ended'] and r['shows'] is not None]
                outcomes[w['id']] = ('refused_but_there' if seen else 'refused' if later else 'refused_unobservable', (seen or later)[-1:]); continue
            if w['answer'] != 'acknowledged':
                later = [r for r in reads if r['to'] > w['sent'] and r['shows'] is not None]
                outcomes[w['id']] = ('committed_without_answer' if w['id'] in shown else 'never_committed' if later else 'unanswered_unobservable', later[-1:]); continue
            own = [(r, ok) for r, ok, last in judged if r['from'] > w['ended'] and w['id'] in last]
            told = [(r, ok) for r, ok in own if ok is not None and not (ok and r['weak'])]
            is_last = not any(x['sent'] > w['ended'] for x in done if x is not w)
            if not told: outcomes[w['id']] = ('unobservable', [r for r, _ in own][-1:]); continue
            turns = sum(a[1] != b[1] for a, b in zip(told, told[1:])); wrong = [r for r, ok in told if not ok]
            if turns > 1: kind = 'contradictory'
            elif turns == 1 and told[-1][1]: kind = 'late'
            elif wrong: kind = 'lost'
            elif not is_last: kind = 'replaced'
            elif returned is not None and not any(r['from'] > returned for r, _ in told): kind = 'unobservable'
            else: kind = 'survived'
            outcomes[w['id']] = (kind, wrong[:1] or [told[-1][0]])
    return outcomes

def after(ev, outcomes, end, until):
    """Right after a command: is each page as it was acknowledged before? The first reading of each page between `end` and `until` tells."""
    ok, bad, unseen = 0, [], []
    for page in dict.fromkeys(w['page'] for w in ev['writes']):
        done = [w for w in ev['writes'] if w['page'] == page and w['answer'] == 'acknowledged' and w['ended'] < end]
        if not done: continue
        last = [w for w in done if not any(x['sent'] > w['ended'] for x in done if x is not w)]
        # A later change that got no answer, or got it only after the end, may be there or not. Either of the two is right here, and nothing else is. Whether a confirmed one is there is what follow() says.
        open_ = [w for w in ev['writes'] if w['page'] == page and w['answer'] in ('unknown', 'acknowledged') and w not in done and all(w['sent'] > x['ended'] for x in done)]
        reads = [r for r in ev['reads'] if r['page'] == page and r['from'] > end and r['to'] < until and r['shows'] is not None and not r['weak'] and not any(w['page'] == page and w['answer'] != 'refused' and w['sent'] < r['to'] and w not in done and w not in open_ for w in ev['writes'])]
        if not reads: unseen.append(page)
        elif any({w['id'] for w in last + open_} & set(r['shows']) for r in reads[:1]): ok += 1
        else: bad.append(page)
    return ok, bad, unseen

# ---- The checks.
def check_all(ev, o):
    out, writes, commands = [], ev['writes'], ev['commands']; rev = ev['revision']
    name = rev.get('commit') or (f"unnamed, version {rev['version']}" if rev.get('version') else 'unnamed')
    def say(check, status, expected, observed, reason): out.append({'scope': ev['scope'], 'evidence_revision': name, 'check': check, 'status': status, 'expected': expected, 'observed': observed, 'reason': reason})
    timed = ev['clock'] == 'seconds'; by_id = {w['id']: w for w in writes}
    label = lambda ids: [f"{by_id[i]['page']} ({by_id[i]['op']} {i})" for i in ids][:20]

    full = rev.get('kind') == 'full' and re.fullmatch(r'[0-9a-f]{40}', str(rev.get('commit') or '')) and rev.get('engine_sha256')
    asked = not o.revision or str(rev.get('commit') or '').startswith(o.revision)
    say('one_full_revision', 'pass' if full and asked else 'missing', f"one named commit{' ' + o.revision if o.revision else ''}, the whole tree, and the hash of the engine",
        {k: rev.get(k) for k in ('commit', 'kind', 'version', 'engine_sha256', 'tree')},
        'The whole rehearsal ran on this one.' if full and asked else 'It is of another revision, so it says nothing about the one that was asked for.' if full else "The evidence doesn't name one full revision, so it can't stand for a release.")
    say('rehearsal_ended', 'pass' if not ev['error'] else 'missing', 'it got to its end', ev['error'] or 'it did', 'All steps ran.' if not ev['error'] else 'It ended early, so what comes later was never tried.')

    moves, backs = [c for c in commands if c['what'] == MOVE], [c for c in commands if c['what'] == BACK]
    def ways(run, what, verb):
        stops = [c for c in run if c['signal'] == 'SIGKILL']; ends = [c for c in run if c['exit'] == 0]
        say(f'{verb}_was_stopped', 'pass' if stops else 'missing', f'kill -9 of `{what}` before its end', [{'command': c['id'], 'killed_at': c['killed_at'], 'last_line': (c['lines'] or [[0, None]])[-1][1]} for c in stops] or 'no such command', 'The kill ended it.' if stops else 'Nobody stopped it in this rehearsal.')
        return stops, ends
    stopped, moved = ways(moves, MOVE, 'move')
    after_stop = [c for c in moved if not stopped or c['start'] >= stopped[-1]['end']]
    say('move_finished', 'pass' if after_stop else 'fail' if stopped and len(moves) > len(stopped) else 'missing', 'the move ends with exit 0' + (' after the stop' if stopped else ''), [{'command': c['id'], 'exit': c['exit'], 'signal': c['signal']} for c in moves], 'It did.' if after_stop else "It didn't.")
    halted, returned = ways(backs, BACK, 'return'); opened = {c['id'] for c in returned if moved and c['end'] < moved[-1]['start']}
    returned = [c for c in returned if c['id'] not in opened]
    # A kill can come before the move has closed the brain, or after the last step of the way back. Then there is nothing to bring back, and gbrain says that with exit 1. That is no command which never ends: this try says nothing.
    nothing = {c['id'] for c in backs if c['exit'] not in (0, None) and "wasn't moved, and it takes saves" in ' '.join(str(l) for _, l in c['lines'][-4:])}
    say('return_finished', 'pass' if returned else 'fail' if [c for c in backs if c['id'] not in opened | nothing and c['exit'] not in (0, None)] else 'missing', '`gbrain engine back` ends with exit 0 after the move', [{'command': c['id'], 'exit': c['exit'], 'signal': c['signal']} for c in backs], 'It did.' if returned else 'No return that ended is in the evidence.')

    outcomes = follow(ev); kinds = Counter(kind for kind, _ in outcomes.values()); ids = lambda *names: [i for i, (kind, _) in outcomes.items() if kind in names]
    answers = Counter(w['answer'] for w in writes); left = [w['id'] for w in writes if w['id'] not in outcomes]
    say('every_save_accounted_for', 'pass' if writes and not left and sum(kinds.values()) == len(writes) == len({w['id'] for w in writes}) else 'missing', f'{len(writes)} saves and deletions asked for, each with one outcome', {'answers': dict(answers), 'outcomes': dict(kinds)}, 'Nothing was left out.' if writes and not left else 'Some have no outcome, or there are none.')

    def state_after(verb, ends, until):
        if not ends: return say(f'acknowledged_after_{verb}', 'missing', 'every page as it was acknowledged before', None, f'The {verb} never ended here.')
        ok, bad, unseen = after(ev, outcomes, ends[-1]['end'], until)
        say(f'acknowledged_after_{verb}', 'fail' if bad else 'missing' if unseen or not ok else 'pass', 'every page as it was acknowledged before, at the first reading', {'right': ok, 'wrong': bad[:20], 'not_read': unseen[:20], 'not_read_count': len(unseen)},
            'Read back page by page.' if not bad and not unseen else 'These pages read differently.' if bad else "Nobody read these there, or that engine can't show them.")
    state_after('move', after_stop, next((c['start'] for c in backs if moved and c['start'] >= moved[-1]['end']), inf)); state_after('return', returned, inf)

    bad = ids('lost', 'contradictory'); good = kinds['survived'] + kinds['replaced']
    say('acknowledged_saves_survive', 'fail' if bad else 'pass' if good and returned else 'missing', 'every acknowledged change is there until the next one, also after the return',
        {'acknowledged': answers['acknowledged'], **{k: kinds[k] for k in ('survived', 'replaced', 'late', 'lost', 'contradictory')}, 'which': [{'save': label([i])[0], 'outcome': outcomes[i][0], 'seen': outcomes[i][1][0]['phase']} for i in bad][:20]},
        'None was lost.' if not bad and good and returned else 'These were acknowledged, and a later reading is without them.' if bad else 'There is no return to look behind.')
    say('no_late_saves', 'fail' if kinds['late'] else 'pass' if answers['acknowledged'] else 'missing', 'an acknowledged change is there at the first reading', label(ids('late')), 'None came late.' if not kinds['late'] else 'They were missing at first and came later.')
    unseen = ids('unobservable', 'refused_unobservable', 'unanswered_unobservable')
    say('nothing_unobservable', 'missing' if unseen or not writes else 'pass', 'every change was read back at least once before the next one, and the last one after the return', {'count': len(unseen), 'which': label(unseen)}, 'All were read.' if not unseen else 'Nobody can say what became of these.')
    there = ids('refused_but_there')
    say('refused_saves_are_not_there', 'fail' if there else 'pass' if kinds['refused'] else 'missing', 'what GBrain refused is nowhere', {'refused': answers['refused'], 'there_all_the_same': label(there)}, 'None is there.' if kinds['refused'] and not there else 'GBrain refused these and did them.' if there else 'GBrain refused nothing here, so this was never tried.')
    none = answers['unknown'] + answers['unsent']
    say('unanswered_saves', 'pass', 'saves without an answer are named, and never counted as lost', {'without_an_answer': none, 'never_committed': label(ids('never_committed')), 'committed': label(ids('committed_without_answer'))}, 'There were none.' if not none else 'Nobody was told that these were saved.')

    # ---- Times.
    # A save that was lost later is no sign that saving worked again.
    yes = [w for w in writes if w['answer'] == 'acknowledged' and outcomes[w['id']][0] != 'lost']
    def pause(verb, run, text, limit):
        """From the line that says that the brain closes to the end of the first acknowledged save that began after it, for each run of the command. The longest counts. It's at most one save too long."""
        want = 'measured on one clock' + (f', at most {limit} s' if limit is not None else '; nobody gave a limit')
        if not timed: return say(f'{verb}_write_pause', 'missing', want, None, 'The journal says in which order things happened, and not when.')
        parts = []
        for c in run:
            begun = next((t for t, line in c['lines'] if text in line), None)
            if begun is None: continue
            first = min((w['ended'] for w in yes if w['sent'] >= begun), default=None); stop = c['killed_at'] if c['signal'] else None
            again = next((d for d in commands if stop and d['start'] >= c['end']), None)
            parts.append({'command': c['id'], 'closed_at': begun, 'first_save_again': first, 'seconds': None if first is None else round(first - begun, 3), 'refused_meanwhile': len([w for w in writes if w['answer'] == 'refused' and w['ended'] > begun and (first is None or w['sent'] < first)]),
                          'stopped_and_nobody_acted': round(min(again['start'], first or inf) - stop, 3) if again else 0, 'seconds_gbrain_said': next((float(m[1]) for _, line in c['lines'] if (m := SAID.search(line))), None)})
        known = [x['seconds'] for x in parts if x['seconds'] is not None]
        if not parts or len(known) < len(parts): return say(f'{verb}_write_pause', 'missing', want, parts or None, 'No save was acknowledged after it closed.' if parts else 'Nothing says when the brain closed.')
        over = limit is not None and max(known) > limit
        say(f'{verb}_write_pause', 'fail' if over else 'pass', want, {'seconds': max(known), 'runs': parts}, ('Longer than the limit. ' if over else '') + ("A brain that was closed when the move was killed stays closed until somebody runs a command. GBrain's own number counts only the run that ended well." if any(x['stopped_and_nobody_acted'] and x['refused_meanwhile'] for x in parts) else 'From the closing to the next acknowledged save.'))
    pause('move', moves, CLOSING, o.most_pause)
    pause('return', [c for c in backs if c['id'] not in opened], 'Bringing back what was saved', o.most_pause)
    def recovery(verb, stops, ends):
        want = 'measured from the kill to the next acknowledged save that was also read back' + (f', at most {o.most_recovery} s' if o.most_recovery is not None else '; nobody gave a limit')
        if not timed or not stops: return say(f'{verb}_recovery_time', 'missing', want, None, 'The journal says in which order things happened, and not when.' if not timed else 'Nobody stopped it, so there was nothing to recover from.')
        kill = stops[-1]['killed_at']; again = next((c for c in commands if c['start'] >= stops[-1]['end']), None); end = next((c for c in ends if c['start'] >= stops[-1]['end']), None); first = min((w for w in yes if w['sent'] >= kill), key=lambda w: w['ended'], default=None)
        read = first and next((r for r in sorted(ev['reads'], key=lambda r: r['to']) if r['from'] > first['ended'] and r['shows'] and first['id'] in r['shows']), None)
        got = {'killed_at': kill, 'next_command': again and again['what'], 'until_next_command': again and round(again['start'] - kill, 3), 'until_next_save': first and round(first['ended'] - kill, 3), 'until_finished': end and round(end['end'] - kill, 3), 'command_that_finished_it': end and round(end['end'] - end['start'], 3), 'that_save_read_back': bool(read)}
        whole = bool(first and end and read); over = whole and o.most_recovery is not None and got['until_next_save'] > o.most_recovery
        say(f'{verb}_recovery_time', 'fail' if over else 'pass' if whole else 'missing', want, got, 'Longer than the limit.' if over else 'The time until somebody acted is the recorder\'s own, and is named apart.' if whole else 'A part of it is not in the evidence.')
    recovery('move', stopped, after_stop); recovery('return', halted, returned)
    return out, outcomes

# ---- A log that has counts only.
def check_move_log(path):
    """One result for each case. The log says how many things were checked and what was wrong, and doesn't name the saves, so it can't decide what became of them."""
    try: text = open(path, encoding='utf-8', errors='replace').read()
    except OSError as e: raise Unreadable(str(e))
    m = re.search(r'(\d+) files match ([0-9a-f]{12}) by sha256\. Everything else is ([0-9a-f]{12})', text); patch = re.search(r'delivered files of ([0-9a-f]{12})', text); all_results = []
    # Every case has a line of its own. Only some have their whole text below, chiefly those with a fault.
    whole_text = {c: t for c, t in re.findall(r'(?ms)^--- ([a-z0-9-]+)$(.*?)(?=^--- [a-z0-9-]+$|^TOTAL |\Z)', text, re.I)}
    line = r'(?m)^(\S+) \| (no fault|\d+ FAULTS|NO RESULT.*?) \| stops hit (\d+), missed (\d+) \| saved (\d+), closed (\d+), other (\d+) \| compare (\S+) \| checked (\d+) \| back (\S) \|'
    for case, found, hit, missed, saved, closed, other, compared, checked, back in re.findall(line, text):
        b = whole_text.get(case, ''); side = case.split('-')[0]; name = (f'{m[1]} files of {m[2]} on {m[3]}' + (f' with files of {patch[1]}' if side != 'base' and patch else '')) if m else 'unnamed'
        out = []; scope = {'rehearsal': case, 'log': path.rsplit('/', 1)[-1]}
        say = lambda check, status, expected, observed, reason: out.append({'scope': scope, 'evidence_revision': name, 'check': check, 'status': status, 'expected': expected, 'observed': observed, 'reason': reason})
        ended = compared != '-'; never = 'the same command never finished' in b; said = re.search(SAID, b); refused = re.findall(r'(?m)^  it said: (.*)$', b)
        steps = [(s, x, int(t)) for s, x, t in re.findall(r'(?m)^  (move(?: stopped at .*?)?): exit (-?\d+).*?, (\d+)s$', b)]; kills = [t for s, _, t in steps if s.endswith(': hit')]; ends = [t for _, x, t in steps if x == '0']
        say('one_full_revision', 'missing', 'one named commit, the whole tree, and the hash of the engine', name, "Files of several revisions were put together, so it can't stand for a release.")
        say('rehearsal_ended', 'missing' if found.startswith('NO RESULT') else 'pass', 'it got to its end', found, 'It ended before the case was through.' if found.startswith('NO RESULT') else 'It did.')
        say('move_was_stopped', 'pass' if int(hit) else 'missing', f'kill -9 of `{MOVE}` before its end', {'stops': int(hit), 'not_reached': int(missed)}, 'The kill ended it.' if int(hit) else 'Nobody stopped it, or the place was never reached.')
        say('move_finished', 'pass' if ended else 'fail' if never else 'missing', 'the move ends with exit 0' + (' after the stop' if int(hit) else ''), {'said': refused[-1][:300]} if never and refused else ended, 'It did.' if ended else 'The same command was run again three times and never finished.' if never else 'The log has no end of it.')
        say('return_finished', 'pass' if back == '0' else 'missing', '`gbrain engine back` ends with exit 0 after the move', back == '0', 'It did.' if back == '0' else 'No return with exit 0 is in the log.')
        say('acknowledged_saves_survive', 'missing', 'every acknowledged change is there until the next one, also after the return', {'things_checked': int(checked), 'saved_while_it_moved': int(saved), 'refused_as_closed': int(closed), 'refused_otherwise': int(other), 'move_cases_said': found, 'named_as_wrong': [f[:160] for f in re.findall(r'(?m)^  FAULT (F[1235] .*)$', b)][:5]},
            "Counts only. The log doesn't say which save was acknowledged, so neither its `no fault` nor its faults decide this.")
        say('every_save_accounted_for', 'missing', 'each save with one outcome', None, 'The log has counts and no list of the saves.')
        say('move_write_pause', 'missing', 'measured on one clock; nobody gave a limit', {'seconds_gbrain_said': float(said[1]) if said else None}, "Only GBrain's own sentence for the last run, if any. When saves were possible again isn't in the log.")
        say('move_recovery_time', 'missing', 'measured from the kill to the next acknowledged save that was also read back; nobody gave a limit', {'until_finished_whole_seconds': ends[-1] - kills[-1] if ends and kills else None}, 'Whole seconds at best, with the work in between, and without the next save.')
        all_results.append(out)
    if not all_results: raise Unreadable(f'{path} has no line for each case of move-cases.ts')
    return all_results

def verdict(checks): kinds = {c['status'] for c in checks}; return 'fail' if 'fail' in kinds else 'missing' if 'missing' in kinds or not checks else 'pass'
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('evidence', nargs='*'); ap.add_argument('--journal', action='append', default=[]); ap.add_argument('--release-check'); ap.add_argument('--move-log', action='append', default=[])
    ap.add_argument('--revision'); ap.add_argument('--most-pause', type=float); ap.add_argument('--most-recovery', type=float); ap.add_argument('--writes', action='store_true', help='also one line for each save, with its outcome')
    o = ap.parse_args()
    if not (o.evidence or o.journal or o.move_log): ap.error('no evidence given')
    results = []
    try:
        for ev in [from_recording(p) for p in o.evidence] + [from_journal(p, o.release_check) for p in o.journal]:
            checks, outcomes = check_all(ev, o); results.append(checks)
            if o.writes:
                for w in ev['writes']: print(json.dumps({'rehearsal': ev['scope']['rehearsal'], 'save': w['id'], 'op': w['op'], 'page': w['page'], 'phase': w['phase'], 'answer': w['answer'], 'outcome': outcomes[w['id']][0], 'read': outcomes[w['id']][1][0]['phase'] if outcomes[w['id']][1] else None}, ensure_ascii=False))
        for p in o.move_log: results += check_move_log(p)
    except Unreadable as e: print(e, file=sys.stderr); return 2
    for checks in results:
        for c in checks: print(json.dumps(c, ensure_ascii=False))
    each = [{'rehearsal': c[0]['scope']['rehearsal'], 'evidence_revision': c[0]['evidence_revision'], 'verdict': verdict(c), 'not_passed': {x['check']: x['status'] for x in c if x['status'] != 'pass'}} for c in results]
    worst = verdict([{'status': e['verdict']} for e in each]); revisions = sorted({e['evidence_revision'] for e in each})
    print(json.dumps({'verdict': worst, 'rehearsals': each, 'revisions': revisions, 'note': None if len(revisions) == 1 else 'These are several rehearsals on several revisions. No one of them stands for another.'}, ensure_ascii=False))
    return {'pass': 0, 'fail': 1, 'missing': 3}[worst]
if __name__ == '__main__': sys.exit(main())
