#!/usr/bin/env python3
"""What told.py wrote down, judged. It runs no gbrain, so a recording can be judged again, and self_test.py plants faults in one: python3 -I judge.py RECORDING...
One stage each for dates, tags and replaced facts. failed: wrong in the brain that moved and right in the one that stayed. blocked: a side stopped, nothing was looked at, or it is wrong without a move too."""
import json, sys
from datetime import datetime
STAGES = {'dates': 'time limits and start dates', 'tags': 'tags', 'replaced': 'replaced facts'}
when = lambda t: datetime.fromisoformat(t.replace('Z', '+00:00')).timestamp()
same = lambda a, b: a == b if a is None or b is None else abs(when(a)-when(b)) < 1.5   # the engines keep seconds or milliseconds
def looked(side):
    """(theme, case, phase) -> None if it is as said, or what is wrong."""
    out = {}
    for n, look in enumerate(side['looks']):
        told, all_ = {}, {}
        for into, name in ((told, 'told'), (all_, 'all')):
            for f in look[name]: into.setdefault(f['fact'], []).append(f)
        for f in side['facts']:
            if f['said'] > n: continue
            here, there, wrong = told.get(f['text'], []), all_.get(f['text'], []), []; over = f['ends'] is not None and look['at'] >= f['ends']; gone = 'by' in f and f['replaced'] <= n
            if f['ends'] is not None and not over and f['ends']-look['at'] < 15: continue   # it can run out while it is asked for
            if len(here) != (0 if over or gone else 1): wrong.append(f"recall tells it {len(here)} times" if here else "recall doesn't tell it" if len(there) == 1 else f'it is there {len(there)} times, and recall doesn\'t tell it')
            if f['theme'] == 'dates' and not over:
                if len(there) != 1: wrong.append(f'it is there {len(there)} times')
                else: wrong += [f"it {word} {there[0][key]}, and {said} was said" for word, key, said in (('ends', 'valid_until', f['until']), ('begins', 'valid_from', f['since'])) if not same(there[0][key], said)]
            if gone:
                new = all_.get(f['by'], []); by = there[0]['superseded_by'] if len(there) == 1 else None
                if len(there) != 1 or len(new) != 1: wrong.append(f'the old one is there {len(there)} times and the new one {len(new)} times')
                elif by is None: wrong.append("it doesn't name what took its place")
                elif str(by) != str(new[0]['id']): wrong.append('it names another fact as what took its place')
            out[f['theme'], f['case']+(' (the old one)' if 'by' in f else ''), look['phase']] = '; '.join(wrong) or None
        for tag, pages in look['list'].items():
            want = sorted(p for p, tags in look['want'].items() if tag in tags); less, more = [p for p in want if p not in pages], [p for p in pages if p not in want]
            if want or more or n: out['tags', f'list --tag {tag}', look['phase']] = '; '.join([*(["doesn't find "+', '.join(less)] if less else []), *(['still finds '+', '.join(more)] if more else [])]) or None
        # By number, not by name: with other pages it's still the same answer to the same question.
        for i, (p, is_) in enumerate(look['get'].items(), 1): out['tags', f'get, tagged page {i}', look['phase']] = None if is_ == look['want'][p] else f"{p}: its tags are {is_}, and {look['want'][p]} was said"
    return out
def stages_of(said):
    stay, trip = (looked(said['sides'][n]) for n in ('stay', 'trip')); stopped = {n: s['stopped_by'] for n, s in said['sides'].items() if s['stopped_by']}; held = (said['sides']['trip'].get('back') or {}).get('held') or []; out = []
    for theme, name in STAGES.items():
        its = {k: v for k, v in trip.items() if k[0] == theme}; known = {k: stay[k] for k in its if k in stay}; moved = {k: v for k, v in its.items() if v and k in known and not known[k]}; both = {k: v for k, v in its.items() if v and known.get(k)}; alone = [k for k in its if k not in stay]
        tell = lambda k, v: {'kind': 'told_otherwise', 'name': k[1], 'what': f'{k[2]}: {v}'+(f". gbrain engine back says so itself: {'; '.join(h for h in held if 'tags' in h)}" if theme == 'tags' and k[2].startswith('after') and any('tags' in h for h in held) else '')}
        status = 'failed' if moved else 'blocked' if stopped or both or alone or not its else 'verified'
        why = [f'{len(its)-len(moved)-len(both)} of {len(its)} answers are as said'] if its else ['nothing was looked at']
        if moved: why.append(f'{len(moved)} are wrong with the move alone')
        if both: why.append(f'{len(both)} are wrong without a move too, so they say nothing about it: '+'; '.join(f'{k[1]}, {k[2]}: {v}' for k, v in list(both.items())[:4]))
        if alone: why.append(f"{len(alone)} have no control")
        short = lambda w: w if len(w) <= 400 else w[:90]+' […] '+w[-300:]
        why += [f'the brain that {dict(stay="stayed", trip="moved")[n]} stopped: {short(w)}' for n, w in stopped.items()]
        out.append({'stage': name, 'status': status, 'why': '. '.join(why), 'findings': [tell(k, v) for k, v in moved.items()], 'evidence': {'answers': len(its), 'wrong_with_the_move': len(moved), 'wrong_without_it': len(both), 'control_right': sum(not v for v in known.values()), 'phases': list(dict.fromkeys(k[2] for k in its))}})
    return out
if __name__ == '__main__':
    for path in sys.argv[1:]:
        said = json.load(open(path)); print(path, said['old_brain'], said['engine_sha256'][:12], f"{said['seconds']} s")
        for s in stages_of(said): print(f"  {s['status']:<9} {s['stage']}: {s['why']}", *[f"\n      {f['name']}: {f['what']}" for f in s['findings']])
