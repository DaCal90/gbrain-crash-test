# move-check

Run it before each release. If it can't prove something, it says so. It never calls that a pass.

    git clone https://github.com/DaCal90/gbrain-crash-test ~/gbrain-crash-test
    cd ~/gbrain && bun ~/gbrain-crash-test/move-check/move-check.ts

`~/gbrain` is your GBrain checkout, after `bun install`.

## What it tells you

Whether a brain loses anything when it goes to the Rust engine with `gbrain engine move` and comes home with `gbrain engine back`. It makes new brains with made-up pages and moves them over and back. Meanwhile test programs save like people and agents would, and both commands are killed halfway and run again. Then it compares what GBrain confirmed with what is there. It tests the commit that is checked out, leaves the checkout as it is, and never opens a brain of yours.

The first line is the answer:

| First line | Exit code | Meaning |
|---|---|---|
| `NOTHING LOST` | 0 | Every check ran, and nothing was lost or wrong. |
| `LOST OR WRONG` or `IT DOESN'T WORK` | 1 | The lines below say what, where, and how to see it in a new brain. |
| `NOT PROVEN` or `NOT FINISHED` | 3 | Something couldn't be run or judged, or took too long. |
| `NOT POSSIBLE HERE` | 4 | This commit can't make the move. |

Code 2 is a wrong command line. Code 130 means that somebody stopped it.

## What it needs

- Bun, Git, Bash, and Python 3.11 or newer as `python3`
- Rust from `rustup`, which fetches the version that GBrain asks for. On a Mac also Apple's command line tools
- 2 GB free in the temporary folder. No keys, and no model is called

It was tested with Bun 1.4.4, on macOS 26 and 27 (Apple chips) and on Linux (arm64 and x86-64). Older versions weren't tried.

It deletes what it makes outside its result folder. Two things can stay that others make: Bun's cache in `~/.bun`, and small folders `gbi-…` that GBrain makes in `/tmp`, or `/private/tmp` on a Mac.

## How long it takes

4 minutes 15 seconds on a Mac: Apple M4 Pro with 12 cores, macOS 27.0, on 1 January 2027, with a version from the same day. 74 seconds of it went into building the Rust engine, with the crates already there.

On GitHub's own machines, where every change of this tool is tried: 20 minutes on a Mac with 3 cores, 10 minutes on Linux with 4.

25 to 40 minutes in four runs on busy Linux machines with two or three processors, 6 to 9 of them for the engine.

The engine is built once for each commit. A part that isn't done after 45 minutes is ended. `--minutes 90` gives each part more time.

## In a release script

With `set -e` the second line above is enough. Every code but 0 stops the script, and the report is on standard output.

The second line of the report says what is `NEW` since an earlier release. The result of 0.60.897.0 comes with it. To keep a later one, copy `release.json` from the folder that the last lines name to `releases/VERSION.json` beside `move-check.ts`.

## What it doesn't check

Only with `--full`: a brain on Postgres, which needs a test server, and what GBrain answers while the brain is on the Rust engine.

Never: embeddings, search results, several members or sources, Google sources, notes in your own Git repository, a full disk during the move.

Everything else is in [MORE.md](MORE.md). MIT, see `LICENSE.txt`.
