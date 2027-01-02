# More about move-check

`README.md` has the two lines to start with. This is the rest. `/path/to/move-check.ts` below is `~/gbrain-crash-test/move-check/move-check.ts`, and each command is typed in your GBrain checkout.

## The release check

This is what runs without options. It asks what the owner of a brain would mind after the way back: a confirmed save, a page, a fact, a link, a tag or a date that is lost or wrong, something deleted that is there again, a private page that opens. From PGLite, in five parts, as many at the same time as the machine has room for:

- over and back, with saves, edits, deletions and corrected facts on both sides, then every page, fact and row compared
- two people and an agent who save while `engine back` runs
- `engine move` and `engine back` killed with `kill -9` and run again, while people save
- an agent that sends old calls again with their `request_id`
- two brains that take the same steps, and only one of them moves. What is wrong in both is no fault of the move. They are asked as soon as the brain is back, because `gbrain dream`, or an agent that connects, puts some things right again. That counts as wrong all the same, and the answer says that it was right afterwards

The report goes to standard output, and its first line is the answer: `NOTHING LOST`, `LOST OR WRONG` with what and where, or `NOT PROVEN` with the reason. Then comes what is `NEW` since the last release, or `STILL LOSES SAVES` when a confirmed save is gone that was gone there too, each fault with the commands that show it in any new brain, what nobody knows, with each save that nobody could read, and the limits that GBrain's own guide names. Those never make it red. Progress goes to standard error. A part that isn't done after 45 minutes is ended, the answer says `NOT FINISHED`, and `--minutes 90` gives each part more time. The words around a link are looked at only with `--full`.

The last lines of the report say how long each part took. The engine is built once for each commit.

`NEW` needs the result of an earlier release, one file for each in `releases/`. Those of 0.60.897.0, 0.60.898.0 and 0.60.899.0 come with it. To keep another, copy `release.json` from the result folder there, under the name of its version. It is written only when nothing was left open.

What it makes outside the result folder it deletes. Two things come from others and may stay: Bun can keep its cache of this tool in `~/.bun`, because it writes that before the first line of the tool runs. And GBrain makes a folder `gbi-…` in `/tmp` (`/private/tmp` on a Mac) when a brain's path is too long for a socket. An earlier version left two on a Mac, each with one lock file. This tool can't tell them from those of a brain of yours, so it leaves them alone.

The second line of the README asks GitHub for a newer version of this check. After that the network is used only if Cargo still has to fetch the crates of the Rust engine. The temporary folder has to allow programs to run.

## Everything: `--full`

    bun /path/to/move-check.ts --full

Also Postgres, if you give it a server, what GBrain answers while the brain is on the Rust engine, random histories, nights of `gbrain dream` and a backup restored. On an Apple M4 Pro an earlier version took 38 minutes for PGLite, on a busy Linux machine up to an hour and more, and with Postgres it's about as long again. With 5 GB of memory some steps are made a second time. All that follows is about this one.

## Both answers in a second

Two real recordings come with it. They need neither GBrain nor Cargo:

    bun /path/to/move-check.ts --replay /path/to/move-check/recorded/lost          # exit 1, commit 7424fa9c51e2: a save that GBrain had confirmed during `engine back` is gone
    bun /path/to/move-check.ts --replay /path/to/move-check/recorded/nothing-lost  # exit 0, commit 386f95ad0eea, which has the fix for that: three returns, and nothing is gone

Both are cut from whole recordings. Values were left out and none was changed. They show that the check of the saves can tell the two apart. They say nothing about the other checks, or about your commit.

## What it does

1. It copies the commit, asks Git whether each file is the commit's, holds the installed packages against `bun.lock`, and builds `gbrain-engine` from that commit's own Rust sources.
2. It makes new brains in the temporary folder, each with a `HOME` of its own. It never opens a brain of yours.
3. It saves 34 pages there, moves the brain over, edits, adds and deletes pages, saves four without their log, which GBrain has to keep, puts facts right, and brings the brain back. A second brain goes the same way with three `kill -9`. Two more have random saves, facts, dates and tags. One loses the folder of the Rust engine and restores it from its backup, and the brain that came back is backed up and restored into a new folder.
4. After each step it compares every page with its file, and every row of both stores with each other.
5. Two people and an agent save page after page while `engine back` runs. Each save that GBrain confirmed has to be in the old brain afterwards. One that it refused has to be there after it was sent once more.
6. It kills `engine move` and `engine back` at different moments, runs them again, and gives one move up halfway, while two people save new pages, and change, delete and make again pages from before. What GBrain confirmed has to be there, and a page that somebody deleted has to stay away. What it refused has to be nowhere, and there once after it was sent again. What got no answer counts as neither, and what was sent again is counted apart. Then an agent sends old calls again with their `request_id`, also a delete, after somebody has changed the same things: that must change nothing. Two brains that never move show what is right.
7. It asks `gbrain recall`, `list --tag` and `get` about time limits, start dates, tags and replaced facts: before the move, on Rust, after the way back and after `gbrain dream`. A second brain gets the same saves and never moves. Only what is wrong with the move and right without it counts. Two more brains are asked the same way about links, timeline dates, how a page arrived, and what somebody took away: a tag, a link, a fact.
8. It replaces facts on the Rust engine and asks after the way back, and after two rounds of `gbrain dream`, whether each still names the one that replaced it.

Everything in those brains is made up. Brindlewick Kiteworks doesn't exist, and neither do its people, its suppliers and its kites.

## Reading the answer of `--full`

| Exit code | Answer |
|---|---|
| 0 | every check ran, and nothing was lost or wrong in what it tested |
| 1 | something is lost or wrong. `Why` has the worst, `Also wrong` the rest |
| 2 | the command line is wrong |
| 3 | not proven: something couldn't be run or judged. It never counts as right |
| 4 | GBrain itself says that it can't do this, or nothing is wrong but what its own guide names as a limit |
| 130 | somebody stopped it |

`From` says which way was tested. Without `--postgres-env` it is the one from PGLite alone, and the report says that Postgres wasn't tested.

**What counts as wrong.** What is lost or different because of the way over and back, unless the guide of the tested commit names it. Four things that a brain does without a move too don't count either, such as a forgotten fact that keeps only the day of its end once its page is saved again. A fifth is tried in each run where it shows: a tag that went from a header on the Rust engine is there again after the way back. It has a list of its own in the report, and it doesn't count only if a new brain that gets the same saves and never moves ends with exactly the same tags. What the guide names has a list of its own, with the sentence: the date of a page that was changed on Rust, proposals, and a page whose name can't be a file's name. The sentence is looked up in the commit that is tested. When it isn't there any more, the same thing counts as wrong.

There, `NEW` marks a fault that wasn't there on the older commit in `kit/baseline.json`, which was tested with the same pages but for the four in `docs/logbook`. The line `New` near the top counts them, so that a release can tell a new fault from an old one. `outcome.json` in the result folder has every stage with its findings. The last line of the report names that file.

A save is lost during `engine back` when its own engine was just starting, had seen that the brain is still in use, and waited for it. That is a fifth of a second, so the tool makes it happen: it holds back the last line that `engine back` sends to its engine until such a save waits. A slow machine does the same. It changes nothing else, and it sees in the engine's own times whether the moment came. Since commit 34f679fc76d7 GBrain keeps the brain for two more seconds at that point, so that whoever waited gives up. There the moment came when such an engine gave up while the brain was still kept. "Nothing is lost" needs three returns in which it did, and one in each way back that was killed. Without it the stage ends as not proven, after 12 returns or three tries. `DURING_MOST=40` allows 40.

`engine move` copies a Postgres brain while everybody goes on saving, and brings over afterwards what changed meanwhile. A small brain is copied before anybody has changed anything in it. So the tool holds the copy back, 20 seconds at most, until GBrain has confirmed one change and one deletion that the copy can't have any more. "Nothing is lost" needs both in each way that was killed. With PGLite nobody else can save during the move, so this is tried on Postgres alone.

The end of the report says what ran, what was never looked at, and which file shows what. In `outcome.json` each stage names its file in `evidence.file`, and `ran` has the digest of this tool, each start, and every file of the run with its sha256. So the folder can go to somebody else, who can see that it's whole. `--evidence` looks at that by itself: a file that is another one than when its run ended makes the answer not proven, and a line `Handed in` says which files aren't there.

An archive says itself which commit it is of, and nobody can check that without a repository. So `Input` has Git's own number of its files, and the command that says in any clone whether they are the commit's. When the engine isn't the one of the commit, nothing more is measured. `Disk` stands there when a disk was full meanwhile.

## Also from Postgres

    TEST_SERVER=postgres://... bun /path/to/move-check.ts --postgres-env TEST_SERVER

The variable has the address of a server that is there for this test alone and can be thrown away. Don't give it one with data on it. This makes databases of its own there, whose names begin with `crashtest`, and deletes them at the end. It needs `psql` on the PATH, pgvector on the server and a user who may create databases. The first second shows whether all of that is there. Other people go on saving during `engine move` too, three times over. It takes about twice as long.

At the end PGLite and Postgres stand side by side: each answer, each stage and each check of rows. A difference is no fault of its own, because the side that is wrong has failed already. It says where to look. What comes and goes from run to run is shown for both and not judged: one run can't say whether the database matters.

Both in one go take a while. They can also be tested apart, at the same time or on another machine, and put together afterwards:

    bun /path/to/move-check.ts --database pglite --out A
    bun /path/to/move-check.ts --database postgres --postgres-env TEST_SERVER --out B
    bun /path/to/move-check.ts --database none --evidence pglite=A/run-1/outcome.json --evidence postgres=B/run-1/outcome.json --out C

The last one takes a second, needs no cargo, and gives the same report and exit code as both in one go. A result that is there already also goes beside a new run: `--database pglite --evidence postgres=B/run-1/outcome.json`. Both have to be of the same commit and of the same engine, byte for byte, or the answer is "nobody knows". The path of `CARGO_HOME` doesn't matter: the crates have one name in the engine, `/crates`. Another processor, Rust version or linker does give another engine.

## Stopping it

Ctrl-C ends every program that it started, also the engines, and deletes its databases and brains. That can take half a minute. It says what it had found until then. The same command again goes on after the last database that was done, and what the stopped part had found lost or wrong still counts, also when the second try is right. After `kill -9` the same command clears away what the killed one left running, its folder in the temporary folder and, with the same server, its databases. And when nobody starts it again, or the folder goes to somebody else, `run-1/so-far.json` in the result folder has the answer that Ctrl-C would have given, at most a second old: what was lost, what ran, what nobody asked, and which file shows it.

It goes on only as the same program. A tested folder or an archive that changed meanwhile is refused, and so is another commit. With other packages, another Bun or another copy of this tool it measures anew, and the report names the run that doesn't count.

## More

- `--input gbrain.tar.gz` tests an archive made by `git archive` instead of a checkout. Give `--modules` a `node_modules` then.
- `--replay FOLDER` judges what an earlier run recorded again, in seconds and without GBrain, also for older commits: the saves (`saves-during-back.json` and the files in `again/`), and whether the brain came back and a backup gave it back (`return-pglite.json`, `return-postgres.json`). Each commit gets its own answer. For the way back it can take a "right" away and never gives one, because the rows themselves aren't in the file.
- `--database pglite` or `--database postgres` takes the way from that one alone. `--database none` only puts finished results together.
- `--check NAME=COMMAND` lets a program of yours look at the same brains once they are back, and its findings count like the others. `--evidence NAME=FILE` takes what another check found on the same commit and engine. `kit/INTERFACE.md` says what they have to write.
- `--help` has the rest. The same command after a finished run measures anew with the engine that is already built. The result folder needs about 400 MB and is yours to delete.

`not_checked` in the result has the whole list of what it never looks at.

MIT, see `LICENSE.txt`. The lists of tables in `kit/checks/parity/parity_check.py` come from GBrain (`kit/checks/parity/LICENSE.gbrain.txt`).
