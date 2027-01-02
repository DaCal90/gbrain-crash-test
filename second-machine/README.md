# second-machine

It keeps one brain on two computers, kills the program on either side, cuts the connection, and then looks for every save on both. One run has 30 rounds, six for each of five kinds of failure.

It doesn't test a power cut, a slow line, a big brain, or saving while the second computer is away.

With one computer, to see it work:

    git -C ~/gbrain-crash-test pull -q --ff-only 2> /dev/null || [ -d ~/gbrain-crash-test ] || git clone -q https://github.com/DaCal90/gbrain-crash-test ~/gbrain-crash-test; sh ~/gbrain-crash-test/second-machine/run.sh ~/gbrain

With two, which is the real test, the same line with your second computer at the end:

    git -C ~/gbrain-crash-test pull -q --ff-only 2> /dev/null || [ -d ~/gbrain-crash-test ] || git clone -q https://github.com/DaCal90/gbrain-crash-test ~/gbrain-crash-test; sh ~/gbrain-crash-test/second-machine/run.sh ~/gbrain HOST

`~/gbrain` is your GBrain checkout, and `HOST` is your second computer, as you name it for `ssh`. The line fetches the newest version of this check first. If it can't, the version you already have runs. The first build also needs the network, unless Cargo already has GBrain's crates.

## What it tells you

Whether a save that was acknowledged, so that somebody was told it's safe, can get lost between two computers.

GBrain can't keep a brain on two computers yet. It's item 6 of the Rust roadmap, replication and high availability. Two patches in `patches/` add a first form of it. The command copies the commit that is checked out, applies them to the copy, builds the engine and starts it on both computers. Three writers save made-up pages. Meanwhile the program on either side is killed with `kill -9`, the connection is cut, the second computer takes over, and the first one's folder is deleted. Then the ID of every acknowledged save is looked for in both brains, and its text is compared.

Your checkout stays as it is, and no brain of yours is opened. It first shows its progress. Losses in the lines that say `the control, which has to lose some` are meant to be there. Then comes the report, and its first line is the answer:

| First line | Exit code | Meaning |
|---|---|---|
| `NOTHING LOST on two computers` | 0 | Every round that was asked for is there, and the control too. In these rounds each acknowledged save was found in both brains, with its text. |
| `LOST OR WRONG` | 1 | The next lines name the saves and say where they are missing. |
| `NOT PROVEN` or `NOT FINISHED` | 3 | No loss was found, but something is missing: a round, a kill, a brain that opens, a checksum, or a loss in the control. Or a file can't be read, or the test ended early by itself. The line says what. |
| `NOT POSSIBLE HERE` | 4 | `ssh HOST` doesn't open, Git or Rust is missing, the patches don't fit, or it doesn't build. |
| `ONE COMPUTER ONLY` | 5 | Nothing was lost, but both halves ran on one computer, or in two containers on one. That proves nothing about two. Start it again with a second computer at the end. |

Code 2 is a wrong command line. Code 130 means that you stopped it with Ctrl-C, and then it says `NOT FINISHED` too.

If the patches don't fit your commit, it tests `c51262b0a15c` instead, if your checkout has it. The report names the commit that was tested.

Each run also has a control, the same test with patch 1 alone. In each of the five kinds of failure the fault has to happen there too, and at least one save has to be lost for certain. If not, the answer is `NOT PROVEN`, because nobody knows whether a loss would be noticed there.

## What we saw on two computers

On 2 January 2027, with two Linux computers (ARM64), this version and GBrain `c51262b0`, version 0.60.899.0:

| | Rounds | Acknowledged | Found on both, with the text |
|---|---|---|---|
| With both patches | 30 | 12,955 | 12,955 |
| The control, patch 1 alone | 5 | 2,781 | 1,330 |

What counts is the 30 rounds, not the 12,955 saves: five kinds of failure, six times each. A fault that loses something in one round out of ten, and only in one of the five, would get past six rounds about every second time. `--rounds 30 --minutes 120` runs each of the five thirty times. Then it would get past about once in 24 times.

The control lacks 1,451 saves, some in each of the five kinds, and all of them are lost for certain.

Its report also says why it takes them for two computers:

    Two computers: The two have different start IDs, and each kernel counts for itself: 29,088,111,795 task switches here, and 11,032,717,308 there at the same moment. Neither is a virtual machine.

The lists of that run come with this folder, in one packed file. This counts them again, without GBrain and without Rust:

    sh ~/gbrain-crash-test/second-machine/count.sh ~/gbrain-crash-test/second-machine/recorded/two-computers.txt.gz

## What we saw on one computer

On 2 January 2027, with this version, Linux (ARM64) and GBrain `c51262b0`, version 0.60.899.0: `ONE COMPUTER ONLY`, exit code 5. Nothing was lost between two folders, 13,692 acknowledged saves of 30 rounds. The control lacked 2,256 of 4,501.

It's no second result for the table above. The line without `HOST` starts both halves on one computer, so the best it can say is `ONE COMPUTER ONLY`.

## See it fail

    sh ~/gbrain-crash-test/second-machine/run.sh ~/gbrain HOST --without-rule 1

This takes out the rule that a save is acknowledged only when the second computer has it too. Then saves get lost, and the report names them. It builds once more for this. The run in `recorded/rule-1-taken-out.txt.gz` had one round of each kind and yours has six, so your numbers are bigger. It begins like this:

    LOST OR WRONG on one computer: 1,687 acknowledged saves aren't in both folders, 979 were acknowledged by a first computer that was cut off or replaced, of 3,277

    The first 10 of them:
    - with_first-dies_01-f1-0-0-31: on neither of the two, acknowledged by the first in first-dies, round 1
    - with_first-dies_01-f1-0-0-32: on neither of the two, acknowledged by the first in first-dies, round 1

The 979 are saves that the first computer acknowledged while it was cut off or replaced. Rule 1 forbids that, even if such a save is on both in the end. So a save can be in both numbers.

## What it needs

- `ssh HOST` that opens without a question
- The same system and processor on both. `uname -sm` has to say the same. HOST needs nothing else
- Git, a C compiler, and Rust from `rustup`, which fetches the version that GBrain asks for. On a Mac Apple's command line tools have the compiler. On Debian and Ubuntu it's `build-essential`
- 200 MB here while it builds. After that the programs take about 10 MB, and a run on one computer left about 130 MB in the temporary folder. The report's last line says where

On HOST it makes one folder in the home folder and deletes it at the end. If something was lost or couldn't be proven, the folder stays there as evidence, and the last line says where. If `ssh` breaks for good, the program on HOST ends by itself after 90 seconds without a sign from the first computer.

This version ran on Linux (ARM64) only. Nobody has tried it on a Mac or on Linux x86-64 yet.

## How long it takes

On one computer, with Linux (ARM64) and three processors of a shared machine, the first start took 5 minutes, with the crates already there. The test itself was 1.8 minutes of that, and the rest was the build. The built programs stay in `programs/`, so the next start on the same commit goes straight to the test.

Between two computers the same test took 4.4 minutes, with the programs already built.

## What it doesn't show

- **Edits and deletions.** Each save makes a new page. None is changed, renamed or deleted afterwards. If a page were saved twice with different texts, `count.sh` would raise a false alarm, because its lists have no order.
- **Power loss.** Only programs are killed. What the system had already taken is still written to the disk.
- **An automatic choice of who leads.** Here the test tells the second computer to take over.
- **Saves during the outage.** While the second computer is away, the first acknowledges nothing.
- **That both brains are the same in everything.** It compares the ID and the text of each acknowledged page, and nothing else.

It wasn't tried with a slow line, a big brain, Git repositories or embeddings, and it doesn't look at what readers see. Two containers on one computer count as one, because they share a Linux kernel. Two virtual machines on the same hardware look like two computers here, and so do containers that show counters of their own instead of that kernel's. So read what the report says it saw.

## Test the test

    sh ~/gbrain-crash-test/second-machine/check.sh ~/gbrain

It takes out each of the three rules, spoils recorded runs in many ways, stops a run in the middle, and looks each time whether the command says the right thing. Without `~/gbrain` it runs only the 137 cases that need no build, and ends with `RIGHT SO FAR`, exit code 3. With `HOST` at the end, what goes through `ssh` goes to your second computer. On 2 January 2027 all 183 cases were right, in 22 minutes on that same machine. A stand-in took the place of the second computer there.

Everything else is in [MORE.md](MORE.md): the three rules, the five cases, and one question that is yours to decide. MIT, see `LICENSE.txt`.
