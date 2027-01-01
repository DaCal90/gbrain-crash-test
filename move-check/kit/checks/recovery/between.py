#!/usr/bin/env python3
"""Between gbrain and its engine program: notes when each process of the engine began and ended, and makes the moment that matters come.

`gbrain engine back` ends with one line to the engine, {"done":{}}: from then on nobody may save in that brain any more. A save can be lost when its own engine was starting just then, had
seen that the brain is still in use here, and waited for it. That is a fifth of a second in a way back of ten, so without help it is luck. While people save (the file PEOPLE is there), this
holds that one line until such an engine is in the middle of its wait, and then lets it go. Nothing else is changed: a slow machine does the same.
`gbrain engine move` copies a Postgres brain while everybody goes on saving, and brings over afterwards what changed meanwhile. A small brain is copied before anybody has changed
anything in it. So while people change pages (the file CHANGE is there), this lets the copy begin only when one page was changed and one deleted: gbrain has looked at the brain by then, so neither is in the copy.
Whether the moment was there is not this file's word. waited.py reads it from the notes, and only then does "no save is gone" say anything.

    put_between(HOME, ENGINE)       writes HOME/engine.sh, which goes into GBRAIN_RUST_NEXT_BIN
    engines_of(HOME, FOLDER)        the ones that saves started for the brain in FOLDER, in seconds since that brain was first marked as moved back, as waited.py wants them
    held_of(HOME, FOLDER)           how long each way back was held, and when it was let go. The way back's own process is no engine of a save
    between.py HOME ENGINE back FOLDER      what engine.sh starts for the way back"""
import json, os, shlex, subprocess, sys, threading, time
from pathlib import Path
PEOPLE, TRACE, MOST = 'people-save', 'trace.txt', 20   # seconds that the line is held at most, when nobody's engine comes
CHANGE, COPIES, CHANGED = 'people-change', 'copy-waits', 'changed-meanwhile'   # people change pages that are there; a copy has looked at the brain and waits; what was confirmed since, one word a line
IN_USE = 75   # the engine's exit code when another process has the brain. Its life then is a start, as long as this machine takes, and after it the whole wait
WAIT, AFTER, BEFORE = .19, .03, .07   # that wait (lock_soon in gbrain-records/src/store.rs: 20 tries, 10 ms apart), and how far from its begin and its end the line is let go. Should it change, waited.py says that the moment wasn't there
def put_between(home, engine):
    home, path = Path(home), Path(home)/'engine.sh'; q = shlex.quote; stamp = subprocess.run(['date', '+%s.%N'], capture_output=True, text=True)
    clock = 'date +%s.%N' if stamp.returncode == 0 and stamp.stdout.strip().replace('.', '', 1).isdigit() else 'python3 -I -c "import time; print(time.time())"'
    path.write_text(f'''#!/bin/bash
[ "$1" = copy ] && [ -e {q(str(home/CHANGE))} ] && exec python3 -I -B {q(str(Path(__file__).resolve()))} {q(str(home))} {q(str(engine))} "$@"
case "$1" in back) exec python3 -I -B {q(str(Path(__file__).resolve()))} {q(str(home))} {q(str(engine))} "$@";; serve) ;; *) exec {q(str(engine))} "$@";; esac
echo "$({clock}) began $$ $1 $2" >> {q(str(home/TRACE))}
{q(str(engine))} "$@" 2> {q(str(home/'tmp'))}/said.$$; code=$?
echo "$({clock}) ended $$ $code" >> {q(str(home/TRACE))}; cat {q(str(home/'tmp'))}/said.$$ >&2; exit $code
'''); path.chmod(0o755); return path
def notes(home):
    """Every process so far: {pid: {command, folder, began, ended, exit}}, in seconds of the clock on the wall."""
    all_ = {}
    try: lines = (Path(home)/TRACE).read_text().splitlines()
    except OSError: return all_
    for line in lines:
        try:
            when, what, pid, *more = line.split(' ', 4)
            if what == 'began': all_[pid] = {'command': more[0], 'folder': more[1] if len(more) > 1 else '', 'began': float(when)}
            elif what == 'ended' and pid in all_: all_[pid] |= {'ended': float(when), 'exit': int(more[0])}
            elif what == 'held' and pid in all_: all_[pid] |= {'held': float(more[0]), 'let_go': float(when)}
            elif what == 'marked' and pid in all_: all_[pid]['marked'] = float(more[0])
        except (ValueError, IndexError): continue   # a line that a kill cut off
    return all_
def is_same(a, b): return os.path.realpath(a) == os.path.realpath(b)   # a temporary folder can be behind a link, and gbrain names it as it is
def of(home, folder, command):
    marker = Path(folder)/'moved-back.json'
    if not marker.exists(): return []
    # Since 34f679fc76d7 the way back writes that file twice: that it's leaving, and two seconds later, in which it keeps the brain, that it has left. Nobody gets in from the first one on, so that one counts.
    last = marker.stat().st_ctime; mine = [(pid, e) for pid, e in notes(home).items() if is_same(e['folder'], folder)]; at = max((e['marked'] for _, e in mine if 'marked' in e), default=last)
    return [(pid, {**{k: round(e[k]-at, 3) if k in ('began', 'ended', 'let_go') else e[k] for k in ('began', 'ended', 'exit', 'held', 'let_go') if k in e}, **({'kept': round(max(0, last-at), 3)} if e.get('marked') == at else {})}) for pid, e in mine if e['command'] == command]
held_of = lambda home, folder: [e for _, e in of(home, folder, 'back')]
def engines_of(home, folder, hide=str):
    said = lambda pid: Path(home)/f'tmp/said.{pid}'
    return [{**e, **({'said': hide(said(pid).read_text(errors='replace'))[-300:]} if e.get('exit') and said(pid).exists() else {})} for pid, e in of(home, folder, 'serve')]
def wait_for_changes(home):
    """Until one page was changed and one deleted since the copy looked at the brain, or nobody changes any, or nobody did in time."""
    began = time.time(); (home/CHANGED).unlink(missing_ok=True); (home/COPIES).touch()
    while (home/CHANGE).exists() and time.time()-began < MOST:
        try: done = set((home/CHANGED).read_text().split())
        except OSError: done = set()
        if {'save', 'delete'} <= done: break
        time.sleep(.01)
    (home/COPIES).unlink(missing_ok=True)
def main():
    home, engine, *args = sys.argv[1:]; home = Path(home); me = os.getpid(); lock = threading.Lock()
    if args[0] == 'copy':
        try: wait_for_changes(home)
        except OSError: pass   # then nobody will say that the moment was there
        os.execv(engine, [engine, *args])
    def note(*words):
        try:
            with lock, open(home/TRACE, 'a') as f: f.write(' '.join(map(str, (f'{time.time():.6f}', words[0], me, *words[1:])))+'\n')
        except OSError: pass   # without room for a note the way back goes on, and nobody will say that the moment was there
    note('began', *args[:2]); p = subprocess.Popen([engine, *args], stdin=subprocess.PIPE); marker, passed, seen = Path(args[1])/'moved-back.json', [], threading.Lock()
    def see_mark():
        """Notes when the file was there first that says that the brain has moved. Without that note the time of the file itself counts, which is the last time it was written."""
        while passed:
            over = p.poll() is not None
            with seen:
                if len(passed) > 1: return
                try: at = marker.stat().st_ctime
                except OSError: at = 0
                if at > passed[0]-.05: passed.append(at); note('marked', f'{at:.6f}'); return   # the clock of files is some milliseconds behind
            if over: return
            time.sleep(.002)
    def hold():
        began = time.time()
        while (home/PEOPLE).exists() and time.time()-began < MOST:
            some = [e for e in notes(home).values() if e['command'] == 'serve' and is_same(e['folder'], args[1])]; lives = sorted(e['ended']-e['began'] for e in some if e.get('exit') == IN_USE)[-9:]
            if lives:
                life, now = lives[len(lives)//2], time.time()
                if any('ended' not in e and life-WAIT+AFTER <= now-e['began'] <= life-BEFORE for e in some): break
            time.sleep(.004)
        note('held', round(time.time()-began, 3))
    def pass_on():
        try:
            for line in sys.stdin.buffer:
                try: last = list(json.loads(line)) == ['done']
                except ValueError: last = False
                if last: hold(); passed.append(time.time())
                p.stdin.write(line); p.stdin.flush()
                if last: threading.Thread(target=see_mark, daemon=True).start()
            p.stdin.close()
        except OSError: pass   # the engine has ended, and its exit code says why
    threading.Thread(target=pass_on, daemon=True).start(); code = p.wait(); see_mark(); note('ended', code); sys.stdout.flush(); os._exit(code if code >= 0 else 128-code)
if __name__ == '__main__': main()
