#!/usr/bin/env python3
"""For release-proof.ts --check "saves=python3 -I checks/recovery/during.py": save_during_return.py on the checkout and engine program of this very run, as a stage.
Its brains are its own: a save has to come while `gbrain engine back` works, and the brain that release-proof.ts holds against the company's pages has to stay quiet then.
A save that gbrain acknowledged and that the old brain doesn't have is `failed`. No such save is `verified` only if an engine had waited for the way back in three returns and was refused each
time (waited.py): then the moment was there, and nothing came of it. Otherwise it is `blocked`: it is a race, and rounds without a loss don't show that there is none. between.py makes that moment come.
A second stage, if a save was refused: it is in the old brain, with its text, once it was sent once more.
DURING_TIMES (4), DURING_MOST (12 returns at most, when the first ones don't decide it), DURING_KEEP (a file for the whole recording), DURING_REPLAY (such a file from an earlier run: it is only judged, with PROOF_REVISION and PROOF_ENGINE_SHA256 of that run), DURING_POSTGRES (the name of the variable with the server's address; it is left alone when PROOF_OLD_BRAIN is pglite). Writes PROOF_STAGES."""
import hashlib, json, os, subprocess, sys, tempfile, time
from pathlib import Path
here = Path(__file__).resolve().parent; sys.dont_write_bytecode = True; sys.path.insert(0, str(here)); import so_far; from waited import ENOUGH, held, said_of, server_of, waited
env = os.environ; replay = env.get('DURING_REPLAY'); out = Path(replay or env.get('DURING_KEEP') or Path(tempfile.mkdtemp())/'during.json')
half = env.get('PROOF_REHEARSAL', 'this-run').removeprefix('this-run'); out = out if replay else out.with_name(f'{out.stem}{half}{out.suffix}')
try: server, why = None if replay else server_of(env), None
except LookupError as x: server, why = None, str(x)
if not replay: out.unlink(missing_ok=True)   # what an earlier run left there isn't of this one
def recorded(command):
    """The recorder, and after each return what is known by then, in PROOF_STAGES."""
    seen = None; sha = hashlib.sha256(Path(env['PROOF_ENGINE']).read_bytes()).hexdigest()
    with tempfile.TemporaryFile('w+') as said, tempfile.TemporaryFile('w+') as wrong:
        p = subprocess.Popen(command, stdout=said, stderr=wrong)
        while p.poll() is None:
            time.sleep(0.5)
            if out.is_file() and (now := out.stat().st_mtime_ns) != seen: seen = now; so_far.say(env['PROOF_STAGES'], Path(__file__).resolve(), DURING_REPLAY=str(out), PROOF_ENGINE_SHA256=sha)
        said.seek(0); wrong.seek(0); return subprocess.CompletedProcess(command, p.returncode, said.read(), wrong.read())
ran = subprocess.CompletedProcess([], 1 if why else 0, '', why) if why or replay else recorded([sys.executable, '-I', str(here/'save_during_return.py'), '--checkout', env['PROOF_CHECKOUT'], '--engine', env['PROOF_ENGINE'], '--times', env.get('DURING_TIMES', '4'), '--most', env.get('DURING_MOST', '12'), '--out', str(out), *(['--postgres-env', server] if server else [])])
subject = {'revision': env['PROOF_REVISION'], 'engine_sha256': env['PROOF_ENGINE_SHA256'] if replay else hashlib.sha256(Path(env['PROOF_ENGINE']).read_bytes()).hexdigest()}; name = 'every save acknowledged during the way back is there'; second = None
broke = f'the recording ended with {ran.returncode}: {" ".join((ran.stderr or ran.stdout)[-400:].split())}' if ran.returncode else None
if why or not out.is_file(): stage = {'stage': name, 'status': 'blocked', 'why': broke or 'there is no recording'}
else:
    rounds = json.loads(out.read_text())['rounds']
    for s in (s for r in rounds for s in r.get('saves', [])): s.setdefault('answer', said_of(s['exit'] == 0, s['out']+s['err'])); s.setdefault('same_text', None)   # an older recording has only gbrain's words
    ok = [r for r in rounds if 'not_tested' not in r]; saves = [(r, s) for r in ok for s in r['saves']]; yes = [(r, s) for r, s in saves if s['answer'] == 'acknowledged']; no = [(r, s) for r, s in saves if s['answer'] == 'refused']
    lost = [(r, s) for r, s in yes if s['old_brain'] == 'page_not_found']; unclear = [(r, s) for r, s in yes if s['old_brain'] not in ('there', 'page_not_found')]
    met = [waited(r) for r in ok]; other = [(r, s) for r, s in yes if s['same_text'] is False]; inside = sum(m[0] > 0 for m in met); good = held(ok) and yes and not unclear and all(r['back']['exit'] == 0 for r in ok)
    only_there = sum(s['old_brain'] == 'there' and s['same_text'] is None for _, s in yes)
    n = {'only_looked_for': only_there, 'returns_with_an_engine_that_waited': sum(any(m) for m in met), 'engines_that_got_the_brain_that_was_left': sum(m[0] for m in met), 'engines_refused_after_they_waited': sum(m[1] for m in met), 'acknowledged_with_another_text': len(other), 'nobody_knows': len(saves) - len(yes) - len(no), 'returns': len(ok), 'returns_not_tested': len(rounds)-len(ok), 'back_exit': [r['back']['exit'] for r in ok], 'returns_that_said_all_is_back': sum('Everything that was saved on the Rust engine is in this brain' in r['back']['out'] for r in ok), 'saves': len(saves), 'acknowledged': len(yes), 'acknowledged_and_missing': len(lost), 'returns_with_one': len({r['round'] for r, _ in lost}), 'of_these_in_the_rust_folder': sum(s['left_in_rust_folder'] for _, s in lost), 'refused': len(no), 'refused_and_there': sum(s['old_brain'] == 'there' for _, s in no), 'acknowledged_and_unclear': len(unclear), **({'could_not_be_read': [f"{s['page']} (return {r['round']}, gbrain confirmed it)" for r, s in unclear]} if unclear else {}), 'recording_sha256': hashlib.sha256(out.read_bytes()).hexdigest()}
    stage = {'stage': name, 'status': 'failed' if lost or other else 'verified' if good else 'blocked', 'why': f"{len(lost)} of {len(yes)} acknowledged saves aren't in the old brain, in {n['returns_with_one']} of {len(ok)} returns" if lost else f'{len(other)} acknowledged saves have another text in the old brain' if other else f"none of {len(yes)} acknowledged saves is missing, and in {sum(m[1] > 0 for m in met)} of {len(ok)} returns an engine had waited for the way back and was refused" if good else f"none of {len(yes)} acknowledged saves is missing in {len(ok)} returns, but in {inside} of them an engine got the brain that was left. What it took in from then on may be nowhere, so that proves nothing" if inside else f"none of {len(yes)} acknowledged saves is missing in {len(ok)} returns. It is a race, and an engine waited for the way back and was refused in only {sum(m[1] > 0 for m in met)} of them ({ENOUGH} are needed), so that proves nothing",
        'findings': [{'kind': 'lost_write', 'name': s['page'], 'what': f"return {r['round']}: acknowledged at {s['ended']} s, engine back ended at {r['back']['ended']} s with exit {r['back']['exit']}, and the old brain says page_not_found" + (', through a gbrain serve that was there before' if s.get('late') else '') + ('. The file is still in the Rust folder' if s['left_in_rust_folder'] else '')} for r, s in lost] + [{'kind': 'changed', 'name': s['page'], 'what': f"return {r['round']}: acknowledged, and the old brain has another text"} for r, s in other], 'evidence': n}
    if only_there: stage.update(status='blocked' if stage['status'] == 'verified' else stage['status'], why=f"{stage['why']}. But of {only_there} of them only the page was looked for, and its text wasn't compared")
    # The evidence can be incomplete even when the command that wrote it succeeded.
    if len({r.get('round') for r in ok}) != len(ok) and stage['status'] != 'failed':
        stage.update(status='blocked', why='a return appears more than once in the recording')
    # A move that ended with an error has no return to look at, and nobody looked at what gbrain had confirmed before it. That another one worked doesn't make it undone, also when the machine ended it (signal 9).
    unmoved = [f"{r['not_tested']}{' (the machine ended it, signal 9)' if r.get('move_exit') == -9 else ''}" for r in rounds if 'not_tested' in r]
    if unmoved and stage['status'] == 'verified':
        stage.update(status='blocked', why=f"{stage['why']}. But {len(unmoved)} of {len(rounds)} times `gbrain engine move` didn't get to its end, and nobody knows what becomes of saves then: {' '.join(unmoved[0].split())[-200:]}")
    if unclear and stage['status'] != 'failed':
        stage.update(status='blocked', why=f'{len(unclear)} acknowledged saves could not be read back')
    # What the returns before that showed counts. A save that is gone is gone, and none of the rest is a proof.
    if broke and stage['status'] != 'failed': stage.update(status='blocked', why=f"{broke}. In the {len(rounds)} returns before that: {stage['why']}")
    elif broke: stage['why'] += f'. After that {broke}'
    if no:
        sent = good_retries = only_retried = 0
        bad, missing = [], []
        for r, s in no:
            first, retry = s.get('old_brain'), s.get('again')
            if first == 'there':
                bad.append({'kind': 'refused_but_there', 'name': s['page'], 'what': f"return {r['round']}: refused, but already there before the retry"})
            elif first != 'page_not_found' or not isinstance(retry, dict):
                missing.append(f"{s['page']} (return {r['round']}, gbrain refused it)")
            else:
                sent += 1
                answer, seen = retry.get('answer'), retry.get('old_brain')
                if answer not in ('acknowledged', 'refused') or seen not in ('there', 'page_not_found'):
                    missing.append(f"{s['page']} (return {r['round']}, gbrain { {'acknowledged': 'confirmed it', 'refused': 'refused it'}.get(answer, 'gave no answer')})"); continue   # nobody could read the brain then, so this says nothing about the save, also when the retry was refused
                if answer == 'refused':
                    kind = 'refused_again'
                elif seen == 'page_not_found':
                    kind = 'lost_write'
                elif retry.get('same_text') is False:
                    kind = 'changed'
                else:
                    good_retries += 1; only_retried += retry.get('same_text') is None
                    continue
                bad.append({'kind': kind, 'name': s['page'], 'what': f"return {r['round']}: retry {answer}, readback {seen}"})
        second = {'stage': 'a refused save, sent once more after the way back, is there',
                  'status': 'failed' if bad else 'blocked' if missing or only_retried else 'verified',
                  'why': f'{good_retries} of {len(no)} verified after retry, {len(missing)} inconclusive'+(f'. But of {only_retried} of them only the page was looked for, and its text wasn\'t compared' if only_retried else ''),
                  'findings': bad, 'evidence': {'refused': len(no), 'sent_once_more': sent, 'there': good_retries, 'inconclusive': len(missing), **({'could_not_be_read': missing} if missing else {}), 'only_looked_for': only_retried}}
Path(env['PROOF_STAGES']).write_text(json.dumps({'schema': 'gbrain-release-proof/1', 'subject': subject, 'stages': [stage, *([second] if second else [])]}))
