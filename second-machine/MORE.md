# More about second-machine

`README.md` has the line to start with. This is the rest. `run.sh`, `count.sh` and `check.sh` stand in `~/gbrain-crash-test/second-machine/`.

## The three rules

Patch 1 sends each write of the store and its log to a folder on a second computer. That alone loses saves. Patch 2 adds three rules:

1. The first computer acknowledges a save only when the second has it too.
2. Each takeover starts a new turn. A computer from an older turn can't write over a newer one.
3. A computer that catches up keeps its old copy until the new one is complete.

`--without-rule 1`, `2` or `3` takes one of them out. Then the command has to say `LOST OR WRONG`, and `check.sh` tries all three. One round isn't enough for that: without rule 2, 11 of 16 rounds of `first-dies` lost something, and the others happened to go well. So each case runs six times.

## The five cases

Each case runs six times with both patches and once with patch 1 alone. "Killed" is always SIGKILL.

| Case | What happens |
|---|---|
| `first-dies` | The first is killed while it acknowledges saves, and the second takes over. The first comes back and saves as if nothing had happened. Then both are killed and start in their old roles |
| `second-dies-catching-up` | The second is killed in the middle of catching up. In every other round the first one's folder is then deleted. The second takes over, and the first starts again with an empty folder |
| `connection-cut` | The test shuts every connection between the two brains for about 1.8 to 3.3 seconds, and people go on saving. In every other round it stays shut, and both brains are read as they are. In the others it opens again, and the first brings over what is missing. The network itself stays up |
| `connection-cut-and-takeover` | The connections are shut in the same way, and the second takes over while the first is alive. For about 1 to 2 seconds both believe that they lead |
| `folder-gone` | Both start again. In every other round the connection is then shut while people go on saving. In the others the two may still be catching up. The first is killed and its folder is deleted. The second takes over, and the first starts again with an empty folder |

So three of the five have two endings, and each ending runs three times. The control runs each case once, and these three with the ending named first.

## What counts

- What a writer was told is written down by another process than the one that is killed, outside the folder of the brain.
- After each round a new process reads every page from a copy of each brain, and writes down its ID and a checksum of its text. `count.sh` compares the lists with `sort`, `comm` and `awk`.
- **Not on both:** a copy lacks an acknowledged save, or has it with another text.
- **Unresolved** is a part of that, when nobody can call the save lost for certain: only a copy that doesn't open lacks it, or the two hadn't come together again yet. With both patches that makes the answer `NOT PROVEN`.
- **Every round has to count.** Each one that was asked for has to be there once. In it the kill, the cut or the deletion really happened, at least one program was killed on either computer, the two came together again, and both brains open. If one round lacks any of this, the answer is `NOT PROVEN`, however good the others are. The report lists that round. But another text in it, or a save that is lost in it, still makes the answer `LOST OR WRONG`.
- **The control** has to lose at least one save for certain in each of the five, and its fault has to have happened. Unresolved saves aren't enough.
- **Checksums.** Each computer writes a receipt with the checksums of its lists, and the list of the rounds has one too. What is missing or changed makes the answer `NOT PROVEN`, never a lost save. That finds a file that broke or never came. It doesn't stop somebody who changes the files on purpose and counts the checksums again.
- **What can't be read** stops the count. The answer is `NOT PROVEN`, and the first line names the file.
- **One or two computers.** Each start of a system has an ID of its own, but a container can have another one than its computer. So both halves also read how often their Linux kernel has switched between tasks, 20 times: here, there, and here again. With one kernel the number from there always lies between the two from here. If it doesn't even once, there are two kernels, and the report shows these numbers. Two virtual machines on the same hardware have two kernels as well. So the report also says whether either side is a virtual machine, as far as the system tells. If a Linux computer doesn't show the counters, the answer is `NOT PROVEN`. A Mac has none, so between two Macs only the ID counts.

`lost.txt` in the result folder has all lost saves, one in each line: its ID, where it is missing, who acknowledged it, and in which round. A brain that lost something stays too, in `first/brains` here and in the folder on HOST that the last line names.

## Options

- `--rounds 12 --minutes 60` runs each case twelve times. No new case begins after the 60 minutes, and if some are missing then, the answer is `NOT FINISHED`. Otherwise it's 6 and 30. Both take whole numbers from 1 to 9999.
- `--results DIR` names a new folder for what it writes. Otherwise it's one in the temporary folder, and the report names it.
- `SSH="ssh -F other-config"` in front of the command names another `ssh`, with its options.
- Without `ssh` between the two: `sh run.sh ~/gbrain --serve 127.0.0.1:7411` on the second, and `sh run.sh ~/gbrain --other 127.0.0.1:7411` on the first, where that port leads to the other one. Both build for themselves and need the same commit. The second waits up to ten minutes for the first. The answer is on the first. The second always ends with `NOT PROVEN`, because it doesn't know it.

If the patches don't fit the commit that is checked out, it tests `c51262b0a15c`, if the checkout has it, and says so. The programs that it builds stay in `programs/` beside `run.sh`, so that the next start is faster. You can delete that folder when nothing runs.

## What it touches

- **Folders.** It writes into its results folder, into `programs/`, and into the one folder on HOST. Each build gets a new folder of its own in `programs/`, and only that one is deleted. A build that was killed with `kill -9` leaves one behind, called `build.` and six letters. `count.sh` writes only into a results folder that `run.sh` has made, and otherwise stops with code 2.
- **Programs.** It ends only what it has started. A program's number can belong to another one later, so the time it was started is compared too. Only in the instant between that look and the signal could the number still change hands. Nothing on both Linux and Mac closes that fully.
- **HOST.** The program there ends by itself after 90 seconds without a sign from the first computer, also if there never was one. That works also when `run.sh` was killed with `kill -9`. Its folder stays there then.

## The patches

`3-test.patch` is a test for GBrain's own suite. Without patch 2 four of its five tests fail, with it all pass. `check.sh` runs both.

All three fit GBrain `c51262b0`, version 0.60.899.0, of 2 January 2027. Patch 1 doesn't fit anything before it, because #15237 changed two places that it touches. On `c51262b0`, 887 tests of GBrain's suite for the Rust engine and the five of patch 3 pass on ARM64 Linux. Two fail in our offline lab, and they fail there without the patches too: `what_the_remote_had_is_not_forgotten` and `linux_strace_wal_commit_and_atomic_rename_fsync_proof`.

## What is missing until this is high availability

- **Who decides the takeover.** Two computers can't tell a dead one from a cut connection. With these rules a takeover at the wrong moment costs a pause, not a save.
- **Readers of a computer that is cut off** get what it had, even if a page has since been purged or made private on the other one.
- **The connection** has no encryption and no login of its own. The test sends it through `ssh`. No GBrain command starts all this yet, and embeddings aren't sent.

## One question is yours

**While the second computer is away, should the first one stop taking saves?** With rule 1 it does, because it can't know whether the other one has taken over. That is why nothing is lost. PostgreSQL does the same with a single synchronous standby. The other answer is to go on alone. Then saves never pause, but the last ones can be lost if the first computer breaks before the second is back.

We would stop. Later a small third computer that only votes could take the pause away.

## Earlier runs on two computers

Two runs of 30 rounds each, on 1 and 2 January 2027, were on GBrain `686dfd0b`, with the patches as they fit that commit: all 15,144 and all 14,917 acknowledged saves were on both, each with its text. But `connection-cut` and `folder-gone` had only their second ending, and there the control lost nothing. So those runs didn't show that a loss would be noticed in these two. That's why both have a second, harder ending now.

The first run of all had another form of this test, on GBrain `066411d0`, on 1 January 2027. Across 62 verified fault rounds on two machines, we found all 52,212 acknowledged page IDs on both machines. Two rounds differed by an unacknowledged page. It looked only for the IDs and didn't compare the text. In its control, 4,057 of 11,471 weren't found on both, and 1,144 of those are unresolved. Its lists aren't in this folder.
