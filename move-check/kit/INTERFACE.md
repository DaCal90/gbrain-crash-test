# What a check hands to `release-proof.ts`

JSON, one object:

    {"schema": "gbrain-release-proof/1",
     "subject": {"revision": "<as in the run's own result>", "engine_sha256": "<64 hex>"},
     "stages": [{"stage": "any name", "status": "verified | failed | blocked | unsupported | not_run",
                 "why": "one line", "seconds": 1.2,
                 "findings": [{"kind": "missing", "name": "docs/guides/shop-setup", "what": "..."}],
                 "evidence": {"anything": "numbers, hashes, file names"}}]}

- `verified`: looked at, and right. `failed`: wrong, also when somebody knows of it. `blocked`: nobody knows. `unsupported`: this gbrain says itself that it can't.
- Another revision or another engine program than the run's makes the whole file one `blocked` stage. Measurements of two programs are never one proof.
- `verified` with findings counts as `failed`.
- A check of rows also gives `evidence.checks`, `{"facts.succession": "pass | fail | unknown | empty"}`, and `evidence.shows_nothing_about`, the empty ones. Its stage name ends with `, move` or `, return`. What is empty in every evidence of a run becomes one `blocked` stage.
- A check may also say what it never looks at, as a list of sentences: `"not_checked": ["..."]`. The run's own `not_checked` repeats them under the name of the check. They decide nothing. What it should have looked at and couldn't, such as a save that nobody read, is a `blocked` stage.
- The run as a whole is the worst of all stages: failed (exit 1), blocked (3), unsupported (4), verified (0). 2 is a wrong command line. `verified` with a stage that wasn't run is `blocked`.

Two ways in:

- `--check NAME=COMMAND` runs COMMAND once the brain is back, on the brain of that very run. `PROOF_STATES`, `PROOF_CHECKOUT`, `PROOF_ENGINE` and `PROOF_REVISION` are in its environment. It writes the JSON above to the file `PROOF_STAGES`. Its exit code decides nothing. Without that file the stage is `blocked`.
  A check that takes long can write the file again and again while it works, each time whole, under another name first and then renamed. With `--report FILE` it stays in `FILE.checks/`, and each of its stages names it in `evidence.stages_file`. So what it had found is still there when somebody stops or kills the run: move-check.ts says it, and names what the check hadn't got to.
  With `--postgres-env`, `PROOF_POSTGRES_BEFORE` and `PROOF_POSTGRES_RETURNED` are the addresses of two copies of the old brain's database, one made right before `gbrain engine move` and one right after `gbrain engine back`. They are deleted when all checks are done.
  `PROOF_REHEARSAL` is `this-run`, or `this-run-still` for the same brain over and back once more without a save (`--still`): each check runs once for each. `PROOF_CORRECTIONS` is the file with the facts that were said and put right (`--corrections`).
  `PROOF_OLD_BRAIN` is `pglite` or `postgres`. With `--old-brain both` each check runs once for each of the two, and `PROOF_REHEARSAL` is `this-run-pglite`, `this-run-postgres`, and the same with `-still`. `--check NAME@postgres=COMMAND` runs for that old brain alone.
- `--evidence NAME=FILE` takes a file from a rehearsal of its own. The result says so.

`--states FOLDER` keeps the brain's home folder as it was `before`, `moved`, `before_return` and `returned`, of the very run whose stages are in the result. The Rust brain is in `rust/`, the PGLite one below `.gbrain/`. A Postgres brain isn't in it: its rows are in the two copies. `FOLDER/still` has the four moments of the way without a save. With `--old-brain both` they are in `FOLDER/pglite` and `FOLDER/postgres`.

## Both old brains in one run

`--old-brain both` takes the same pages and facts over and back twice, from PGLite and from Postgres, with one engine program, and gives one verdict: the worst of all stages. The names of the stages then begin with `PGLite: ` or `Postgres: `. Without that option nothing is different, names included.

The result has one more field, `on_one_side_only`: `[{"stage", "kind", "name"}]`, the findings and the stages that aren't right on one of the two alone. An empty list with a `failed` verdict means that the fault has nothing to do with the old database.

`--others-save N` adds the way `others go on saving: ` N times; from the second on it is `round 2: others go on saving: `. It is a race, so a round without a loss proves little. Its stages `move` (Postgres) and `back` (both) have `evidence.others_saved`: `{"acknowledged", "refused", "unclear", "slowest_ms", "first_refusal", "first_unclear"}`, counting only the saves that were asked for while the command ran. Two stages of their own say what became of them, `every save during the move is there` (Postgres) and `every save is there after the way back`, so that no other fault can stand in front: an acknowledged one that is gone is a finding `lost_write`, a refused one that is there is `extra`. Without an acknowledged save the stage is `blocked`.

## `checks/recovery/during.py`: a save while `gbrain engine back` runs

Two people and an agent with an open `gbrain serve` save page after page while the brain comes back, and the agent once more after that. Its brains are its own, on the old brain that `PROOF_OLD_BRAIN` names. It differs from `--others-save` in one thing: it can say `verified`, because it makes the moment that matters come, and sees whether it was there.

| Stage | Status |
|---|---|
| `saves: every save acknowledged during the way back is there` | `failed`: one is gone. `verified`: none is gone, and in three returns an engine had waited for the way back and was refused. `blocked`: none is gone, and that moment came less often |
| `saves: a refused save, sent once more after the way back, is there` | only when a save was refused |

It stops as soon as three returns had that moment and nothing is lost, and goes on up to `DURING_MOST` returns (12) until then. Once a save is lost it makes `DURING_TIMES` of them (4). `waited.py` has the rule for an engine that waited. `between.py` stands between gbrain and its engine. It notes when each process of the engine began and ended, and while people save it holds the last line of the way back, `{"done":{}}`, until a save's engine is in the middle of its wait, 20 seconds at most. The recording has both, `engines` and `held`. Since 34f679fc76d7 the engine writes `moved-back.json` twice, first that it's leaving, and keeps the brain for two seconds in between. The times count from the first one, and `held` has `kept`, how long the brain was kept. An engine that waited ends with `brain_in_use` there, and counts as refused when the brain was still kept.

## `checks/again/again.py`: the move and the way back killed, and calls sent again

| Stage | Status |
|---|---|
| `again: killed and run again: CASE` | `failed`: a save that gbrain confirmed is gone, or one of its two commands never finished. `verified`: none is gone, an engine had waited for the way back and was refused, and on Postgres one page was changed and one deleted after the copy had looked at the brain. `blocked`: none is gone and one of those moments didn't come in three tries, an engine got the brain that was left, or the recording is older and doesn't say whether one had waited. A recording from before the edits and deletions is judged without them |
| `again: refused saves are nowhere, and there once when they are sent again` | `blocked` when gbrain refused nothing |
| `again: saves without an answer are there once when they are sent again` | only when there was one |
| `again: a call sent again with its request_id changes nothing` | `failed` when it does so after the move or after the way back |

A way back that is killed at `moved-back.json` while that file says only that it's leaving is killed once more, when the file says that it has left and nobody has opened the old brain yet.

`evidence` of a killed case has `confirmed`, `confirmed_and_gone`, `refused`, `without_an_answer` and `sent_again`. No save is in two of the first, third and fourth, and one that was sent again is only in the last.

## `checks/told`: dates, tags and replaced facts, as gbrain tells them

`checks/rows.sh` compares the rows of both stores. A row can be right and the answer wrong, so this check asks `recall`, `list --tag` and `get`: before the move, right after it, after some work on the Rust engine, after the way back and after the next `gbrain dream`. The same steps run in a second brain that never moves. Only what is wrong with the move and right without it is `failed`.

| Stage | Looks at |
|---|---|
| `told: time limits and start dates` | `--ttl` and `--valid-from`, open and private, said before the move and on Rust: is the fact told until then, not after, and with the time that was said? |
| `told: tags` | is a page found by its tags, and does it name them, whether they came from its own text or from `gbrain tag`? |
| `told: replaced facts` | is only the new one told, does the old one name it, also a private one and after `gbrain dream`? Does a guess leave alone what the user said? |

It asks the old brain that `PROOF_OLD_BRAIN` names. For Postgres it needs the address: `run.sh` gives it, and with `--old-brain both` the check is `--check "told=python3 -I -B ../checks/told/told.py --postgres-env NAME"`. Without an address its three stages are `blocked`, and it never takes PGLite instead. With `both` there is one recording for each, `told-pglite.json` and `told-postgres.json`, and with `--still` it isn't made twice.

`told.py` runs gbrain and writes what it said to `TOLD_KEEP` (`told.json` in the folder of the run). `judge.py told.json` judges that again without gbrain.
`baseline.json` has the wrong answers of the revision it names. verdicts.py says `known` of those and `new` of any other. A database without a list there has no baseline.

It takes 2 to 4 minutes for each old brain. It doesn't look at the date of a page or of a save (`rows` does), at a tag that somebody takes away, or at what other members read.
