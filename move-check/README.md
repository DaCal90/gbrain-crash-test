# move-check

Run it before each release. If it can't prove something, it says so. It never calls that a pass.

    git clone https://github.com/DaCal90/gbrain-crash-test ~/gbrain-crash-test
    cd ~/gbrain && git -C ~/gbrain-crash-test pull -q --ff-only; bun ~/gbrain-crash-test/move-check/move-check.ts

`~/gbrain` is your GBrain checkout, after `bun install`. The second line is all that you need from then on: it fetches the newest version of this check first, and goes on without a network.

## What it tells you

Whether a brain loses anything when it goes to the Rust engine with `gbrain engine move` and comes home with `gbrain engine back`. It makes new brains with made-up pages and moves them over and back. Meanwhile test programs save like people and agents would, and both commands are killed halfway and run again. Then it compares what GBrain confirmed with what is there. It tests the commit that is checked out, leaves the checkout as it is, and never opens a brain of yours.

The first line is the answer:

| First line | Exit code | Meaning |
|---|---|---|
| `NOTHING LOST` | 0 | Every check ran, and nothing was lost or wrong. |
| `LOST OR WRONG` or `IT DOESN'T WORK` | 1 | The lines below say what, where, and how to see it in a new brain. |
| `NOT PROVEN` or `NOT FINISHED` | 3 | Something couldn't be run or judged, or took too long. |
| `NOT POSSIBLE HERE` | 4 | This commit can't make the move. |

Code 1 with `NEW …: nothing` in the second line means that each kind of fault, and each case it shows in, was known before this release, though not how often.

Code 2 is a wrong command line. Code 130 means that somebody stopped it. A loss that was found by then stays in the answer.

## What it needs

- Bun, Git, Bash, and Python 3.11 or newer as `python3`
- Rust from `rustup`, which fetches the version that GBrain asks for. On a Mac also Apple's command line tools
- 2 GB free in the temporary folder. No keys, and no model is called
- 6 GB of memory. The most that a whole run took was 5.1 GB, with Rust and the temporary folder kept in memory. In a lab with 5.4 GB, two of the five parts never started. Then the answer is never `NOTHING LOST`

This version was tested with Bun 1.4.4 on Linux (arm64). Earlier ones also ran on macOS 26 and 27 (Apple chips) and on Linux x86-64. An older Bun wasn't tried.

It deletes what it makes outside its result folder. Two things can stay there that it doesn't make: Bun's cache in `~/.bun`, and small socket folders that GBrain itself leaves, `/tmp/gbi-…` or `/private/tmp/gbi-…` on a Mac.

## How long it takes

On 2 January 2027 it took 14 minutes on Linux (arm64), with three processors of a busy machine, and 43 on one that was busier still. Building the Rust engine took 4 and 5 of them, with the crates already there.

Versions of the day before took 16 and 22 minutes on that same kind of machine, and 4 minutes 15 seconds on a Mac (Apple M4 Pro, 12 cores, macOS 27.0). On GitHub's own machines they took 20 minutes on a Mac with 3 cores and 10 on Linux with 4.

The engine is built once for each commit. A part that isn't done after 45 minutes is ended. `--minutes 90` gives each part more time.

## In a release script

With `set -e` the second line has to be this one, or a missing network stops the script before anything was checked:

    cd ~/gbrain && { git -C ~/gbrain-crash-test pull -q --ff-only || true; } && bun ~/gbrain-crash-test/move-check/move-check.ts

Every code but 0 stops the script, and the report is on standard output.

The second line of the report says what is `NEW` since an earlier release. A confirmed save that is gone always stands there, and as `STILL LOSES SAVES` when that release lost it too. The results of 0.60.897.0, 0.60.898.0 and 0.60.899.0 come with it. To keep a later one, copy `release.json` from the folder that the last lines name to `releases/VERSION.json` beside `move-check.ts`.

If you have kept one of 0.60.899.0 yourself, `git pull` stops at that file and changes nothing, and the check goes on with the version that you have. Move yours to another folder, pull, and copy it back over ours if you want to compare with your own.

`--full` has a `New` line of its own. It compares whole questions, so it doesn't name a new link or fact beside one that was known.

## What it doesn't check

Only with `--full`: a brain on Postgres, which needs a test server, and what GBrain answers while the brain is on the Rust engine.

Never: embeddings, search results, the order of facts, several members or sources, Google sources, notes in your own Git repository, a full disk during the move.

The brains that it makes have no tasks, attachments, secrets or access rules, and takes only with `--full`. So it says nothing about what becomes of those.

Everything else is in [MORE.md](MORE.md). MIT, see `LICENSE.txt`.
