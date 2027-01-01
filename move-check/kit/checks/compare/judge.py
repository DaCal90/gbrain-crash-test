#!/usr/bin/env python3
"""What compare.py wrote down, judged. It runs no gbrain, so a recording can be judged again: python3 -I -B judge.py RECORDING...
Each difference between the brain that moved and the one that stayed is one of these, and only the first is a loss:
  after the way back   still wrong in the old brain, also after `gbrain dream`: missing, changed or back_again
  repaired later       wrong after the way back, and right after `gbrain dream`
  on the Rust engine   answered otherwise there, and right again after the way back
  a limit              gbrain says by name that this engine doesn't have it, or it is the same without a move and `gbrain engine back` names the page
  not shown            this evidence can't say: wrong without a move too, no control, an error in the control, or a side stopped"""
import json, sys
FORMAT = 'gbrain-compare/1'
PHASES = ('before the move', 'on Rust, right after the move', 'on Rust, after some work', 'after the way back', 'after gbrain dream'); BACK = PHASES[3:]
SUBJECTS = ('facts', 'dates', 'links', 'tags', 'replacements', 'late links', 'private marks', 'arrivals'); NONE = object()
# When a subject is asked, where that isn't always. A link that waits for its page is there after the next whole `gbrain dream`, so nobody asks for it before, on either engine.
MOMENTS = {'late links': (PHASES[2], PHASES[4])}

def flat(x): return [json.dumps(i, ensure_ascii=False) for i in x] if isinstance(x, list) else [json.dumps(x, ensure_ascii=False)]
def differs(want, got):
    """What kind of difference it is, and in words."""
    if not isinstance(want, list) or not isinstance(got, list): return ('missing' if want and not got else 'back_again' if got and not want else 'changed'), f'it is {json.dumps(got, ensure_ascii=False)} and not {json.dumps(want, ensure_ascii=False)}'
    a, b = flat(want), flat(got); less, more = list(a), []
    for x in b: less.remove(x) if x in less else more.append(x)
    return ('changed' if less and more else 'missing' if less else 'back_again'), ' and '.join([*([f"it lacks {', '.join(less)}"] if less else []), *([f"it has {', '.join(more)}"] if more else [])])

def judged(said):
    """One entry for each case and moment: right, wrong, limit or unshown, and why."""
    at = lambda side: {(l['phase'], a['subject'], a['case']): a for l in said['sides'][side]['looks'] for a in l['answers']}
    trip, stay, out = at('trip'), at('stay'), []; held = (said['sides']['trip'].get('back') or {}).get('held') or []
    for (phase, subject, case), a in trip.items():
        b = stay.get((phase, subject, case), {}); one = {'phase': phase, 'subject': subject, 'case': case}; want = a.get('want'); truth = b.get('got', NONE) if want is None else want
        if 'cannot' in a: one |= {'is': 'limit', 'what': f"the engine says that it doesn't have `gbrain {a['cannot']}`"}
        elif 'got' in a and truth is not NONE and a['got'] == truth: one |= {'is': 'right'}
        elif 'got' not in b: one |= {'is': 'unshown', 'what': f"the brain that stayed gives no answer to compare with: {b.get('error') or b.get('cannot') or 'it was not asked'}"}
        elif want is not None and b['got'] != want:
            named = [h for h in held if phase in BACK and subject in h and f"/{a['ask'][1]}:" in h] if a.get('got') == b['got'] else []
            one |= {'is': 'named' if named else 'unshown', 'what': f"it isn't as said without a move either: {differs(want, b['got'])[1]}"+(f". gbrain engine back names it: {named[0]}" if named else '')}
        elif phase == PHASES[0]: one |= {'is': 'unshown', 'what': 'the two brains were not the same before the move'}
        elif 'got' not in a: one |= {'is': 'wrong', 'kind': 'changed', 'what': f"gbrain ends with an error: {a.get('error')}"}
        else: kind, what = differs(truth, a['got']); one |= {'is': 'wrong', 'kind': kind, 'what': what+(f". `gbrain dream` there: {a['nightly']}" if a.get('nightly') else '')}
        out.append(one)
    return out

def stages_of(said):
    all_ = judged(said); stopped = [f"the brain that {dict(stay='stayed', trip='moved')[n]} stopped: {s['stopped_by'][:300]}" for n, s in said['sides'].items() if s['stopped_by']]; held = (said['sides']['trip'].get('back') or {}).get('held') or []; out = []; table = {}
    for subject in SUBJECTS:
        its = [o for o in all_ if o['subject'] == subject]; cases = list(dict.fromkeys(o['case'] for o in its)); lost, later, rust = [], [], []
        for case in cases:
            wrong = {o['phase']: o for o in its if o['case'] == case and o['is'] == 'wrong'}; end = wrong.get(BACK[1]) or (wrong.get(BACK[0]) if not any(o['case'] == case and o['phase'] == BACK[1] for o in its) else None)
            if end: lost.append((case, end, wrong))
            elif BACK[0] in wrong: later.append((case, wrong[BACK[0]], wrong))
            on = [p for p in PHASES[1:3] if p in wrong]
            if on: rust.append((case, wrong[on[0]], on))
        table[subject] = {'cases': len(cases), 'lost_or_wrong_after_the_way_back': [c for c, *_ in lost], 'right_after_dream': [c for c, *_ in later], 'only_on_rust': [c for c, *_ in rust if c not in [x for x, *_ in lost+later]], 'not_shown': sorted({o['case'] for o in its if o['is'] == 'unshown'})}
        for name, moments, bad in ((f'{subject} after the way back', BACK, lost+later), (f'{subject} on the Rust engine', PHASES[1:3], rust)):
            if not set(moments) & set(MOMENTS.get(subject, PHASES)): continue
            seen = [o for o in its if o['phase'] in moments]; right = sum(o['is'] in ('right', 'named') for o in seen); short = {o['phase'] for o in seen} != set(moments) & set(MOMENTS.get(subject, PHASES))
            named = lambda case: [h for h in held if subject in h] if 'way back' in name else []
            findings = [{'kind': 'told_otherwise' if (case, one, more) in later or 'on the Rust' in name else one['kind'], 'name': case, 'what': f"{one['phase']}: {one['what']}"+('. `gbrain dream` puts it right' if (case, one, more) in later else '')+(f". gbrain engine back says so itself: {'; '.join(named(case))}" if named(case) else '')} for case, one, more in bad]
            why = f'{right} of {len(seen)} answers are as they should be' if seen else 'nothing was looked at'
            out.append({'stage': name, 'status': 'failed' if findings else 'blocked' if short or not right or right < len(seen) else 'verified', 'why': '. '.join([why, *(stopped if short else [])]), 'findings': findings, 'evidence': {'answers': len(seen), 'right': right, 'cases': len(cases)}})
    limits = [o for o in all_ if o['is'] == 'limit' and o['subject'] != 'commands']; missing = sorted({o['case'] for o in all_ if o['is'] == 'limit' and o['subject'] == 'commands'})
    out.append({'stage': 'every question has an answer on both engines', 'status': 'unsupported' if limits else 'verified' if all_ else 'blocked', 'why': (f'{len(limits)} questions have none on the Rust engine' if limits else 'the same was asked with commands that both engines have')+(f". The Rust engine says by name that it doesn't have {', '.join(missing)}: that is a limit, and nothing is lost" if missing else ''), 'findings': [{'kind': 'limit', 'name': o['case'], 'what': f"{o['phase']}: {o['what']}"} for o in limits], 'evidence': {'commands_only_on_the_old_engine': missing}})
    open_ = [o for o in all_ if o['is'] == 'unshown']; named = list(dict.fromkeys(f"{o['subject']}: {o['case']}: {o['what']}" for o in all_ if o['is'] == 'named'))
    notes = [f"In the brain that {dict(stay='stayed', trip='moved')[n]}: {note}" for n, s in said['sides'].items() for note in s.get('notes') or []]
    out.append({'stage': 'what this comparison can\'t show', 'status': 'blocked' if open_ or stopped or not all_ else 'verified', 'why': '. '.join([*stopped, *notes, f'{len(open_)} differences say nothing about the move, and none of them is counted as a loss' if open_ else 'every difference has a control that was right', *([f"{len(named)} is the same without a move, and gbrain names it: {'; '.join(named)}"] if named else [])]), 'findings': [{'kind': 'not_shown', 'name': f"{o['subject']}: {o['case']}", 'what': f"{o['phase']}: {o['what']}"} for o in open_], 'evidence': {'table': table, 'named_by_gbrain': named, 'guide_names': said.get('guide_names') or {}}})
    return out
if __name__ == '__main__':
    for path in sys.argv[1:]:
        said = json.load(open(path)); print(path, said['old_brain'], said['engine_sha256'][:12], f"{said['seconds']} s")
        for s in stages_of(said): print(f"  {s['status']:<11} {s['stage']}: {s['why']}", *[f"\n      {f['kind']}: {f['name']}: {f['what'][:400]}" for f in s['findings']])
