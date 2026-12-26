# gbrain-crash-test

Tries to make a [gbrain](https://github.com/garrytan/gbrain) brain lose something, on PGLite, Postgres and the two Rust engines, with one command. It also replays the same sequence of requests on several engines at once and compares what they say afterwards, record by record.

It works from outside: the commands and MCP calls a person or their agent would use, real processes, a real `kill -9`. Every change to a page, a fact, a take, a grade or a date goes into a journal on disk before gbrain is asked for it, and how it ended once that is known. The journal also notes the main other commands, such as a sync, after they have ended. After the trouble, the brain's pages, and the facts, takes, grades and timeline dates kept beside them, are read back and compared with what gbrain had said.

```
bun crash-test.ts --checkout ~/gbrain                            # PGLite, every case that needs nothing else, three seeds: about a quarter of an hour
bun crash-test.ts --checkout ~/gbrain --engines pglite,postgres --postgres 'postgres://localhost:5432/postgres?sslmode=disable'
bun crash-test.ts --engines rust --gbrain-next ~/gbrain/rust-next/target/release/gbrain-next
bun crash-test.ts --checkout ~/gbrain --engines rust-next --gbrain-engine ~/gbrain/rust-next/stage1-integrated/target/release/gbrain-engine
bun crash-test.ts --checkout ~/gbrain --engines pglite,rust --gbrain-next ~/gbrain/rust-next/target/release/gbrain-next --cases same   # one history on both, compared
bun crash-test.ts --checkout ~/gbrain --cases twice --seeds 7    # one case with one seed
```

It needs Bun 1.4.4 or later, git and a gbrain checkout with its dependencies installed. `rust` is the standalone `gbrain-next`; it needs the built program instead of the checkout. `rust-next` is gbrain itself with `"engine": "rust-next"` and needs both. gbrain only reads on that engine so far, so this tool saves and deletes with `gbrain-engine load` and reads through gbrain's MCP server. Build the first with `cargo build --release --locked --bin gbrain-next` in `rust-next`, the second with `cargo build --release --locked --bin gbrain-engine` in `rust-next/stage1-integrated`.

It writes made-up notes only, gives gbrain no keys and turns embeddings off.

It makes new brains in the temporary folder and, on Postgres, databases of its own. It never opens yours. Its first line names the folder, and how the names of the databases begin; both are removed when a run ends and when you press Ctrl-C. After a `kill -9` of this tool, end what still runs below that folder, and delete by hand the folder, the databases, and any folder on `--small-disk` whose name starts with the same words. When something failed and the run went on to its end, the journals stay in the folder. Ctrl-C removes them too, and then no `--report` is written.

Use a test server for Postgres: a lane takes up to 30 connections, and gbrain takes the address on its command line, where other users of the machine can see it. `sslmode=disable` is for a server without TLS. You can also set `CRASHTEST_PG` to the address; then `move` runs too.

One seed of every case takes four to ten minutes on PGLite, depending on what else the machine does and on which cases can run there, about seven on Postgres and half a minute on each Rust engine, with ten cores and the default three lanes (`--lanes`). `--verbose` shows the end of what the commands said, `--report FILE` writes the results as JSON to a new file. `--seeds 7` is seed number 7, `--seeds 1-20` is twenty of them; without it, 1 to 3.

| A run ends as | |
|---|---|
| `ok` | nothing wrong was seen |
| `FAIL` | one of the rules below was broken; each line says which, what and when |
| `BROKE` | the case couldn't go on: gbrain failed where it shouldn't, or this tool is wrong |
| `void` | nothing was wrong, but the test didn't happen as it should, and the line says why. For example: the trouble never came, gbrain did less than half of the changes to pages (on a full disk: none), it never kept a grade in a case that is also about grades, or it never finished a save after a crash |

`FAIL` and `BROKE` come with the command that runs the same again; on Postgres, put the address in `CRASHTEST_PG` first. The exit code is 0 only when no run failed or broke and every case that ran was really tested with at least one seed. A case that can't run here is skipped, says why and doesn't count. A gbrain command that takes longer than ten minutes is stopped, and so is a server that isn't ready by then or leaves one request unanswered for so long. A server that answers may run for as long as the case needs it.

## What must be true

| | |
|---|---|
| same | one history, played on every engine given, reads back on each as it was asked for, and so the same on all: the text of each page, its header, tags, facts, takes, grades, dates and links, which pages are gone, and that a search finds a page by a word only it has. In `to-rust`: two completed moves of one export hold the same pages, and the facts that the old brain showed before |
| kept | what the program said it saved can be read back, with that text or a later one, where it belongs. Where gbrain asks for the version that a change was made on, of two on the same one only one is accepted; a change made on top of another has the last word |
| whole | the body of a page is the old version or the new one, to the letter apart from blank space at its ends, never a mix, never empty; a fact, a take, a grade and a date still say the same |
| gone | what was deleted or forgotten stays away |
| nothing invented | there is nothing that nobody saved, and nothing twice |
| found | a word that only one page has finds that page (up to ten pages, at the end) |
| goes on | after a stop, the command meant for that finishes the work: the sync again, `migrate --resume`, `apply-migrations` |

A save that never got an answer may be there or not. A refusal must have changed nothing; an error that doesn't make clear that nothing was done counts as no answer. Two saves at the same moment may end either way.

The comparison of a page stops at gbrain's own tables. On PGLite and Postgres an exported page is known by its title when it has one, otherwise by its file name; on `rust` by its title, or by its slug once it was moved there; on `rust-next` by its slug. The import of `rust` writes an accent and its letter as one character; that counts as the same text. On `rust-next` a page's text is read as its search gives it, because nothing shows the stored page itself yet, and only pages of the four types that this tool saves can be listed.

## Cases

| | PGLite | Postgres | `rust` | `rust-next` |
|---|---|---|---|---|
| `same`: 45 steps of a made-up working week (saves, edits, facts, takes, dates, links, tags, imports, deletes, a cleanup) on all the engines given. After each step its page is read back on every engine that was given it, also where the engine had to leave the step out, and all pages after a delete, an import, the cleanup, each fifth step and at the end. Until the end of the history, a page is left out of later readings once it was found missing, or still there after its deletion. A page on which a request got no clear answer is still read: it must be as before or as asked, and nothing more is asked of it. Needs two engines | yes | yes | no takes, grades and dates yet, and no tags but those in the header | text, title, type, deletes, search |
| `unreadable`: a folder or file gbrain can't read for a while, a folder that isn't mounted; one real deletion. Not as root | yes | yes | with `import`, without the deletion | no import yet |
| `cut-short`: `kill -9` in the middle of a sync, then the sync again | yes | yes | with `import`, without deletions | no import yet |
| `full-disk`: no room left while an agent saves; then room again. Needs `--small-disk` | yes | gbrain's files, not the server's | yes | yes |
| `twice`, `twice-unmanaged`: the same documents imported again after facts, takes and dates were added | yes | yes | `twice`, facts only | no import yet |
| `renames`, `renames-unmanaged`: notes and folders renamed in Git, onto names that other pages had | yes | unmanaged: text only | no sync yet | no sync yet |
| `rewrite`: an agent reads a page, adds something and writes it back, with or without the quotation lines gbrain put around it | yes | yes | facts only, no quotation lines | shows no facts yet |
| `revert`: edits are undone after more was kept beside the page | yes | yes | no earlier versions yet | shows none yet |
| `three-writers`: three agents at once, each starting with six page names to choose from, three of them shared; on Postgres and `rust` each uses a server process of its own, on the other two they share one | yes | yes | yes | yes |
| `kill`: `kill -9` while an agent saves, edits and deletes; on `rust-next` gbrain and its engine are killed together, never the engine alone | yes | yes | yes | yes |
| `clock`: the clock jumps 73 hours ahead, an hour back, to another time zone; the nightly cleanup runs. Needs gcc on Linux | yes | the server's clock doesn't move | with `index compact` for the cleanup | no cleanup yet |
| `backup`: `kill -9` during `backup create` and `backup restore`; what the first left, or a new backup, is restored | yes | that's `pg_dump` | no backup yet | no backup yet |
| `upgrade`: a brain made with an older gbrain (`--from <checkout>`), used for two days and nights by this one | yes | its old facts and dates; new facts are refused | – | – |
| `to-rust`: a brain moves to `gbrain-next` with `gbrain export` and `gbrain-next migrate`, `kill -9` on the way, then `init` and the move again, into a new folder if `gbrain-next` asks for an empty one. Pages and facts of both completed moves are compared with what gbrain had kept and still showed before the export, and with each other; takes, grades and dates only in the old brain. Needs `--gbrain-next` | yes | yes | – | – |
| `move`: PGLite to Postgres, `kill -9` on the way, then `migrate --resume`. Needs a Postgres server | yes | – | – | – |

What an engine can't do yet is skipped and says "not supported"; it is never `ok`. When a case runs and an engine can do only a part of it, the line names the rest, and after a move also what wasn't checked on the other side. A difference in `same` looks like this, here from a `gbrain-next` that only says it deletes (`sabotage.ts`):

```
same: projects/north-shed page: rust has "there"; asked for: nothing, as on pglite (first seen after step 13 of 45: delete, on projects/north-shed)
```

A step that one engine did and another refused stands in brackets below it. That is no fault by itself.

"Managed" is gbrain's default, where it writes the files. "Unmanaged" (`init --db-only`) only reads a folder the person owns. On Postgres gbrain keeps no facts, takes or dates beside notes that it synced from such a folder. Its error doesn't say that nothing was done, so `renames-unmanaged` counts them as "without an answer". Beside imported documents it does keep them.

`full-disk` fills the disk you name, so it takes only the top of an empty one, 4 GiB at most: `sudo mkdir -p /mnt/small && sudo mount -t tmpfs -o size=1g,mode=1777 tmpfs /mnt/small`.

## Does it find real faults?

`bun sabotage.ts --checkout ~/gbrain` (about ten minutes) runs it against a gbrain that breaks one promise on purpose: it drops a save, saves half a page, only says that it deleted something, changes a letter, cuts a fact or adds a sentence to it, shifts a day, finds nothing, and seven more. With `--gbrain-next PROGRAM` (then a quarter of an hour) seven more break a promise, six of them on the Rust side. Each has to be noticed for what it is, in words that the tool doesn't use for the same gbrain left alone. All twenty-two are.

Three that gbrain has fixed since, on the commit before the fix and on the fix itself, PGLite, three seeds each:

| Fault | Case | Before | Fixed |
|---|---|---|---|
| [#12104](https://github.com/garrytan/gbrain/issues/12104): a folder gbrain can't read, and its pages are deleted | `unreadable` | `36df97dbc2`: 3 of 3 | `2fd9271215`: 0 |
| [#13720](https://github.com/garrytan/gbrain/issues/13720): importing the same documents again removes what was added since | `twice` | `a87d03dfe8`: 3 of 3 | `ccb455a4ef`: 0 |
| [#13015](https://github.com/garrytan/gbrain/issues/13015): a draft that takes a deleted note's name disappears | `renames` | `210b766228`: 3 of 3 | `003f057f37`: 0 |

On gbrain's master of 26 December (`d68aa92d89`) these end with `FAIL`:

- PGLite and Postgres: `twice-unmanaged` ([#13720](https://github.com/garrytan/gbrain/issues/13720)), `revert` and `rewrite` with some seeds, `upgrade` from 0.46.16. On PGLite also `renames-unmanaged` ([#13003](https://github.com/garrytan/gbrain/issues/13003)), and `move` with some seeds.
- `rust`: `twice`, `same` and `to-rust`. What they find goes to gbrain's maintainers first; it will be listed here with its issue.

On `rust-next` nothing failed, as far as it can be checked.

## In CI

After checking out gbrain into `gbrain` and this into `crash-test`: `(cd gbrain && bun install --frozen-lockfile) && cd crash-test && bun test && bun crash-test.ts --checkout ../gbrain --seeds 1 --cases unreadable,cut-short,twice,renames,three-writers,kill,clock,backup`

## What it doesn't tell you

A `kill -9` isn't a power cut. A seed fixes this tool's choices; gbrain's answers, and the moment a kill falls, can still differ from run to run. "Nothing wrong" means these seeds, this machine. gbrain's own crash tests (`scripts/persistence`) stop its managed writes at every step from inside, which nothing from outside can do; this adds the seams between features.

After a kill, `gbrain-next` may answer `rust_store_unreadable` until its brain was opened for writing once. To avoid that transient error, this tool runs `init` before it reads such a brain or moves into it again.

## Reading it

Start with `cases/`. `trial.ts` is one run: it keeps the journal (`journal.ts`) and asks the judge (`judge.ts`). `bun test` plants faults in made-up answers and checks that the judge names each for what it is. `same.test.ts` does the same for `cases/same.ts`, with engines that live in memory, and `to-rust.test.ts` and `engines.test.ts` for the move and for the programs that speak to the engines, with stand-ins that fail. `gbrain.ts`, `rust.ts` and `rust-next.ts` speak to the engines, `history.ts` is an agent at work, `folder.ts` a person's notes in Git.
