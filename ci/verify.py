"""Runs move-check the way a release would, and says whether the checker itself works on this machine.

python3 -I -B ci/verify.py              the two recordings, in a second
python3 -I -B ci/verify.py CHECKOUT     the release check on that checkout of GBrain

It ends with 0 when the check came to an answer, whatever the answer is, and with 1 when it stopped, left something open or contradicts itself.
What is wrong in GBrain is not printed here: a public log is no place for a fault that nobody has looked at yet. It shows the number of faults and a
fingerprint of their kinds, so that two machines can be compared."""
import hashlib, json, os, platform, subprocess, sys, tempfile, time
from pathlib import Path

MINUTES = '110'      # for each part: these machines have three or four cores


def need(ok, why):
    if not ok:
        raise RuntimeError(why)


def tell(kind, title, text):
    clean = lambda s: ' '.join(str(s).split()).replace('%', '%25')
    print(f'::{kind} title={clean(title).replace(":", " ").replace(",", " ")}::{clean(text)}', flush=True)


def call(tool, args, cwd, home, **kw):
    return subprocess.run(['bun', str(tool / 'move-check.ts'), *args], cwd=cwd, env={**os.environ, 'GBRAIN_HOME': str(home), 'NO_COLOR': '1'}, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors='replace', **kw)


def untouched(home):
    need([p.name for p in home.iterdir()] == ['sentinel'] and (home / 'sentinel').read_text() == 'unchanged\n', 'the check wrote into a GBrain home that is not its own')


def recordings(tool, root, home):
    for folder, code in (('lost', 1), ('nothing-lost', 0)):
        got = call(tool, ['--replay', str(tool / 'recorded' / folder)], root, home)
        need(got.returncode == code, f'the recording {folder} ended with {got.returncode} instead of {code}')
        print(f'{folder}: judged right', flush=True)


def release(tool, checkout, tmp, home):
    git = lambda *a: subprocess.check_output(['git', *a], cwd=checkout, text=True).strip()
    commit, before, out, start = git('rev-parse', 'HEAD'), git('status', '--porcelain'), tmp / 'result', time.monotonic()
    got = call(tool, ['--out', str(out), '--minutes', MINUTES], checkout, home)
    minutes, found = round((time.monotonic() - start) / 60, 1), sorted(out.glob('release-*/outcome.json'))
    need(len(found) == 1, f'it ended with {got.returncode} after {minutes} minutes, and left {len(found)} results')
    one = json.loads(found[0].read_bytes()); said = one.get('release') or {}
    need(one.get('exit') == got.returncode and (one.get('subject') or {}).get('revision') == commit, 'the result is of another commit, or its exit code is another one')
    need(git('rev-parse', 'HEAD') == commit and git('status', '--porcelain') == before, 'the check changed the checkout')
    untouched(home)
    kinds = sorted(str(x.get('id') if isinstance(x, dict) else x) for x in said.get('losses') or [])
    open_, mark = said.get('not_known') or [], hashlib.sha256('\n'.join(kinds).encode()).hexdigest()[:12]
    where = f'{platform.system()} {platform.machine()}, {os.cpu_count()} cores'
    text = f'GBrain {commit[:12]}, {minutes} minutes, exit {got.returncode}, {len(kinds)} kinds of fault ({mark}), {len(open_)} questions open'
    # A complete run may have measured a loss. Check the two exits and the written verdict first.
    ran = one.get('ran') or {}
    good = (got.returncode in (0, 1) and said.get('exit') == got.returncode
            and one.get('verdict') == ('failed' if got.returncode else 'verified')
            and ran.get('kind') == 'release check' and ran.get('stopped') is False
            and isinstance(said.get('losses'), list) and bool(kinds) == bool(got.returncode)
            and said.get('not_known') == [] and not ran.get('disk_full'))
    tell('notice' if good else 'error', ('move-check works on ' if good else 'move-check did not finish on ') + where, text)
    return 0 if good else 1


def main(args):
    root = Path.cwd(); tool = (root / 'move-check').resolve()
    need((tool / 'move-check.ts').is_file(), 'there is no move-check folder here')
    with tempfile.TemporaryDirectory() as d:
        home = Path(d).resolve() / 'somebody else'; home.mkdir(); (home / 'sentinel').write_text('unchanged\n')
        if args:
            return release(tool, Path(args[0]).resolve(), Path(d).resolve(), home)
        recordings(tool, root, home); untouched(home)
        return 0


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except (RuntimeError, ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as e:
        tell('error', 'move-check could not be judged on ' + platform.system(), str(e) if isinstance(e, RuntimeError) else type(e).__name__)
        sys.exit(1)
