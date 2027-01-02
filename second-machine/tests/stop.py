"""Starts a command, waits until its progress has these words, and stops it as somebody at the keyboard does (INT, to the whole group) or as a script does (TERM, to it alone).

python3 -I stop.py INT PROGRESS-FILE WORDS COMMAND..."""
import os, signal, subprocess, sys, time

what, progress, words, command = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
with open(progress, 'w') as err:
    p = subprocess.Popen(command, stderr=err, start_new_session=True, preexec_fn=lambda: signal.signal(signal.SIGINT, signal.SIG_DFL))
end = time.monotonic() + 300
while p.poll() is None and time.monotonic() < end and words not in open(progress).read():
    time.sleep(0.2)
time.sleep(1)
if what == 'INT':
    os.killpg(p.pid, signal.SIGINT)
else:
    p.terminate()
sys.exit(p.wait())
