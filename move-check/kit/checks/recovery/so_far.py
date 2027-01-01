"""What a check knows by now, for whoever stops it, and for the case that it breaks off: a judge is asked about what is recorded so far. What is wrong counts already, and nothing is right before the end."""
import json, os, subprocess, sys
from pathlib import Path
def say(to, *judge, **env):
    """`judge`: its program and arguments. It writes its stages to the last argument, or without one to PROOF_STAGES."""
    part = Path(f'{to}.part'); subprocess.run([sys.executable, '-I', '-B', *map(str, judge)], env={**os.environ, **env, 'PROOF_STAGES': str(part)}, capture_output=True)
    try: said = json.loads(part.read_text())
    except (OSError, ValueError): return   # nothing can be said yet, and the end says why
    for one in said['stages']:
        if one['status'] != 'failed': one.update(status='blocked', why=f"it is still running, or it was ended by force. Until then: {one.get('why') or one['status']}")
    part.write_text(json.dumps(said)); part.replace(to)
