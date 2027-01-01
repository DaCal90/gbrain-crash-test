# Did it come back, and can it be got back again?

What this adds to `kit/INTERFACE.md`. The schema, the five statuses and the exit codes stay as they are.

`gbrain engine back` ends with exit code 0 and `"ok": true` in three ways:

| What it did | What it says | What this says |
|---|---|---|
| brought everything back | `brought_back: {saved: 5, ...}` | `verified`, way `returned` |
| only finished a way back that was stopped before | `brought_back: {}` | `blocked`, way `finished_earlier`, unless the evidence goes back to before the stop |
| opened the old brain without what was saved on the Rust engine (`--discard`) | `discarded: <folder>` | `failed`, way `discarded` |

So its word isn't taken. The four moments of `--states` decide: which engine `config.json` names, what the Rust folder says in `moved-back.json` (everything is back, or since 34f679fc76d7 also `leaving` and `given_up`), whether the old brain takes saves again, and whether all four are of one brain.

## The stages

| Stage | `verified` | `failed` | `blocked` |
|---|---|---|---|
| `this way back` | it came back in this run | `halfway`, `discarded`, `still_on_rust` | stale or partial: `finished_earlier`, `another_brain`, `not_whole` |
| `a backup of what came back gives it back` | a backup made after the way back was restored into a new folder: every row and every exported page is the same | something is missing or different there | it couldn't be tried, for example on a full disk |
| `a lost folder of the Rust engine comes back from its backup` | the folder was deleted before the way back, restored, and every page is there | | |
| `the backup from before the move is told apart` | the control: this tool isn't fooled by an older backup | | |
| `the backup that was given is of what came back` (`--backup FILE`, only beside `--states`, and only for PGLite) | it has all of it | | it is from before the way back, or has something else. The findings name what it lacks |

In PGLite, `gbrain backup restore` makes a new brain, so the tables that say who the brain is, who may write into it or sign in, and which files it still had to write are new there. `evidence.new_in_a_restored_brain` names them, and they aren't compared. Of a source, its folder and its automatic sync are left out. Unfinished jobs may have changed, as many as gbrain says it has set aside, and none may be gone. Postgres has no `gbrain backup create`; there it is `pg_dump` and `pg_restore`, as gbrain says, and nothing is left out.

## The two answers

`returnOf(stages)` in `judge.ts` gives `came_back` (`yes`, `yes, with differences`, `not all of it`, `halfway`, `no`, `nobody knows`) and `recoverable` (`yes`, `only what came back`, `no`, `nobody knows`), each with its reason. A stage that is missing, wasn't run or couldn't compare the rows is `nobody knows`, never `yes`. When something didn't come back, the backup doesn't have it either, and the answer says to keep the folder of the Rust engine. Evidence with `evidence.rehearsal` = `another one...` (`--evidence`) is named in `not_of_this_run` and is no part of either answer.

## Run it

    bun checks/return/return.ts --checkout GBRAIN --engine GBRAIN_ENGINE --revision HEX --out STAGES.json [--postgres-env NAME]
    bun kit/release-proof/release-proof.ts ... --check "return=bun checks/return/return.ts"     on the very brain of that run
    bun checks/return/replay.ts NEW_FOLDER --checkout GBRAIN --engine GBRAIN_ENGINE --revision HEX     ten endings, each made with real commands, and two more where the way back first says that it's leaving

About a minute and a half, with 0.6 GB in `TMPDIR` for the backup of the Rust engine (it wants a twentieth of the disk free, between 0.5 and 20 GB). Its notes are made up (`pages/`). No network.

## What it doesn't look at

Saves during the way back (`saves` does that), embeddings, stored files such as attachments, members, chats, several sources, a restore on another machine, and an encrypted key store.
