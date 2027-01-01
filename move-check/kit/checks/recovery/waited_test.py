"""python3 -I waited_test.py: what counts as an engine that waited for the way back. The numbers of the first two are from a real recording on 354f1e8f2e64, seconds since the brain was marked as moved."""
import sys
from pathlib import Path
sys.dont_write_bytecode = True; sys.path.insert(0, str(Path(__file__).resolve().parent)); from waited import held, is_enough, server_of, waited
BUSY, MOVED = 'brain_in_use: another process has this brain open', 'moved_back: this brain was moved back to the one it was copied from'
late = {'began': 0.261, 'ended': 0.312, 'exit': 1, 'said': MOVED}   # began when all was over, so a start takes up to 51 ms here
for what, engines, want in (
    ('it got the brain that was left', [{'began': -0.286, 'ended': -0.089, 'exit': 75, 'said': BUSY}, {'began': -0.052, 'ended': 19.769, 'exit': 0, 'said': ''}, {'began': 0.078, 'ended': 0.09, 'exit': 1, 'said': MOVED}], (1, 0)),
    ('it gave up while the brain was still in use', [{'began': -0.205, 'ended': 0.003, 'exit': 75, 'said': BUSY}, late], (0, 0)),
    ('it still has the brain', [{'began': -0.1}], (1, 0)),
    ('it waited and was refused', [{'began': -0.15, 'ended': 0.02, 'exit': 1, 'said': MOVED}, late], (0, 1)),
    ('it was only slow to start, so the first look refused it', [{'began': -0.04, 'ended': 0.02, 'exit': 1, 'said': MOVED}, late], (0, 0)),
    ('an older recording has no engines', None, (0, 0))):
    got = waited({'engines': engines}); assert got == want, f'{what}: {got} instead of {want}'
# The way back of 34f679fc76d7 keeps the brain for two seconds after it first said that it's leaving.
KEPT, NOT = ([{'began': -8.1, 'ended': round(x+.02, 3), 'exit': 0, 'held': .4, 'let_go': -.01, 'kept': x}] for x in (2.01, 0.0)); gave_up = {'began': -.15, 'ended': .06, 'exit': 75, 'said': BUSY}; door = {'began': .9, 'ended': .951, 'exit': 1, 'said': MOVED}
for what, engines, way, want in (
    ('it had waited, and gave up while the brain was still kept', [gave_up, door], KEPT, (0, 1)), ('the same where nobody keeps the brain', [gave_up, door], NOT, (0, 0)), ('the same in a recording that says nothing of it', [gave_up, door], None, (0, 0)),
    ('it gave up before the way back was at its end', [{**gave_up, 'began': -.3, 'ended': -.09}, door], KEPT, (0, 0)), ('its last try may have been before that', [{**gave_up, 'ended': .01}, door], KEPT, (0, 0)),
    ('it waited longer than the brain was kept, and got it', [{'began': -.1, 'ended': 19.7, 'exit': 0, 'said': ''}, door], KEPT, (1, 0)), ('it was refused under another name', [{**gave_up, 'exit': 1, 'said': '{"error":{"code":"brain_is_left"}}'}, door], KEPT, (0, 1)),
    ('that name at once, since a start takes as long', [{**gave_up, 'began': -.04, 'exit': 1, 'said': '{"error":{"code":"brain_is_left"}}'}, door], KEPT, (0, 0)), ('it broke down', [{**gave_up, 'exit': 101, 'said': 'thread main panicked'}, door], KEPT, (0, 0)),
    ('the disk was full', [{**gave_up, 'exit': 74, 'said': '{"error":{"code":"disk_full"}}'}, door], KEPT, (0, 0)), ('nobody let it in when the brain was nearly free', [{'began': 1.98, 'ended': 2.05, 'exit': 1, 'said': MOVED}, door], KEPT, (0, 0))):
    got = waited({'engines': engines, 'held': way}); assert got == want, f'{what}: {got} instead of {want}'
for what, env, want in (
    ('run.sh pglite', {'PROOF_OLD_BRAIN': 'pglite'}, None), ('run.sh postgres', {'PROOF_OLD_BRAIN': 'postgres', 'DURING_POSTGRES': 'DATABASE_URL'}, 'DATABASE_URL'),
    ('both, the PGLite half', {'PROOF_OLD_BRAIN': 'pglite', 'DURING_POSTGRES': 'DATABASE_URL'}, None), ('an older release-proof.ts', {'DURING_POSTGRES': 'DATABASE_URL'}, 'DATABASE_URL')):
    assert server_of(env) == want, what
try: server_of({'PROOF_OLD_BRAIN': 'postgres'}); raise SystemExit('Postgres without an address went to PGLite')
except LookupError: pass
# Three returns without a loss prove something only when the engines were refused. One that got the brain that was left took in saves that may be nowhere.
got_it, refused, nobody = ({'engines': e} for e in ([{'began': -0.17, 'ended': 13.035, 'exit': 0, 'said': ''}, late], [{'began': -0.15, 'ended': 0.02, 'exit': 1, 'said': MOVED}, late], [late]))
for what, rounds, want in (('refused in three', [refused]*3, True), ('refused in two', [refused]*2 + [nobody], False), ('in three an engine got the brain', [got_it]*3, False), ('refused in three, and one got the brain', [refused]*3 + [got_it], False)):
    assert held(rounds) is want, what
# When the returns stop: a fourth one that shows the same again is time for nothing.
had, none_, left = ({'engines': e, 'held': KEPT, 'acknowledged_and_not_there': x} for e, x in (([gave_up, door], []), ([door], []), ([gave_up, door], ['notes/a'])))
for what, rounds, least, want in (('three with the moment', [had]*3, 4, True), ('two with it', [had]*2, 1, False), ('twelve without it', [none_]*12, 4, False), ('three with it among five', [had, none_, had, none_, had], 4, True), ('a lost save, before there were enough returns', [had, left], 4, False), ('a lost save', [had, had, had, left], 4, True), ('nothing yet', [], 0, False)):
    assert is_enough(rounds, least) is want, what
print('33 of 33')
