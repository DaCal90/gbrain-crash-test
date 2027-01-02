# gbrain-crash-test

This repository has three tools for people who release [gbrain](https://github.com/garrytan/gbrain):

- **[move-check](move-check/README.md)**, one command before a release: does a brain that goes to the Rust engine with `gbrain engine move` and comes back with `gbrain engine back` lose anything? The first line of its report is the answer.
- **[second-machine](second-machine/README.md)**, one command between two computers: is every save that was acknowledged on both, also when either side is killed or the connection is cut? gbrain can't keep a brain on two computers yet, so the command tests your commit with two patches of ours on top, in a copy.
- **crash-test**, described below.

## crash-test

Tries to make a [gbrain](https://github.com/garrytan/gbrain) brain lose something, on PGLite, Postgres and the two Rust engines, with one command. It also replays the same sequence of requests on several engines at once and compares what they say afterwards, record by record.

It works from outside: the commands and MCP calls a person or their agent would use, real processes, a real `kill -9`. Every change to a page, a fact, a take, a grade or a date goes into a journal file before gbrain is asked for it, and how it ended once that is known. The journal also notes the main other commands, such as a sync, after they have ended. After the trouble, the brain's pages, and the facts, takes, grades and timeline dates kept beside them, are read back and compared with what gbrain had said. An agent that saves, edits and deletes at random also reads each page again right after gbrain acknowledged the change, except in the moments before a kill: a save that is lost, and then covered by a later one, shows nowhere at the end.

```
bun crash-test.ts --checkout ~/gbrain                            # PGLite, every case that needs nothing else, three seeds: about a quarter of an hour
bun crash-test.ts --checkout ~/gbrain --engines pglite,postgres --postgres 'postgres://localhost:5432/postgres?sslmode=disable'
bun crash-test.ts --engines rust --gbrain-next ~/gbrain/rust-next/target/release/gbrain-next
bun crash-test.ts --checkout ~/gbrain --engines rust-next --gbrain-engine ~/gbrain/rust-next/stage1-integrated/target/release/gbrain-engine
bun crash-test.ts --checkout ~/gbrain --engines pglite,rust --gbrain-next ~/gbrain/rust-next/target/release/gbrain-next --cases same   # one history on both, compared
bun crash-test.ts --checkout ~/gbrain --cases twice --seeds 7    # one case with one seed
```

It needs Bun 1.4.4 or later, git and a gbrain checkout with its dependencies installed. `rust` is the standalone `gbrain-next`; it needs the built program instead of the checkout. `rust-next` is gbrain itself with `"engine": "rust-next"` and needs both. gbrain can save on that engine only since 27 December (#14629), and this tool doesn't use that yet: it saves and deletes with `gbrain-engine load` and reads through gbrain's MCP server. Of the two Rust engines, `rust-next` is the one gbrain is working on; `gbrain-next` has had three commits since 18 December. Build `gbrain-next` with `cargo build --release --locked --bin gbrain-next` in `rust-next`, and `gbrain-engine` with `cargo build --release --locked --bin gbrain-engine` in `rust-next/stage1-integrated`.

It writes made-up notes only, gives gbrain no keys and turns embeddings off.

It makes new brains in the temporary folder and, on Postgres, databases of its own. It never opens yours. Its first line names the folder, and how the names of the databases begin; both are removed when a run ends and when you press Ctrl-C. A database is only removed when the server said that it made it; when that answer got lost, or leaves it open, the run ends and names the database, also after Ctrl-C: make sure that it comes from that run before you delete it. The tool sends `SIGKILL` to each remaining process group. It doesn't wait to see them gone, and doesn't find a process that has left its group. Whatever else can't be removed is named too, below the line of its run, and so is a journal that can't be closed. After a `kill -9` of this tool, end what still runs below that folder, and delete by hand the folder, the databases, and any folder on `--small-disk` whose name starts with the same words. When something failed and the run went on to its end, the journals stay in the folder. Ctrl-C removes them too, and then no `--report` is written.

Use a test server for Postgres: a lane takes up to 30 connections, and gbrain takes the address on its command line, where other users of the machine can see it. `sslmode=disable` is for a server without TLS. You can also set `CRASHTEST_PG` to the address; then `move` runs too.

One seed of every case takes four to ten minutes on PGLite, depending on what else the machine does and on which cases can run there, about five on Postgres and about ten seconds on each Rust engine, with ten cores and the default three lanes (`--lanes`). `--verbose` shows the end of what the commands said, `--report FILE` writes the results as JSON to a new file. `--seeds 7` is seed number 7, `--seeds 1-20` is twenty of them; without it, 1 to 3.

| A run ends as | |
|---|---|
| `ok` | nothing wrong was seen |
| `FAIL` | one of the rules below was broken; each line says which, what and when it showed. That two changes were accepted on the same version shows in no reading: there the line has the moment at which this tool noticed it |
| `BROKE` | the case couldn't go on: gbrain failed where it shouldn't, or this tool is wrong. Or something of the run couldn't be cleared away |
| `void` | nothing was wrong, but the test didn't happen as it should, and the line says why. For example: the trouble never came, gbrain acknowledged less than half of the changes to pages (on a full disk: none), it never acknowledged a grade in a case that is also about grades, or a page that was saved after a crash didn't appear in fifteen attempts to read it, with two seconds before each. A change that only a reading showed doesn't count as acknowledged |

"Never acknowledged" in a line names the kinds of request that gbrain never said it had done. It may have done them all the same. `FAIL` and `BROKE` come with the command that runs the same again; on Postgres, put the address in `CRASHTEST_PG` first. The exit code is 0 only when no run failed or broke and every case that ran was really tested with at least one seed. A case that can't run here is skipped, says why and doesn't count. A gbrain command that takes longer than ten minutes is stopped, and so is a server that isn't ready by then or leaves one request unanswered for so long. A server that answers may run for as long as the case needs it.

## What must be true

| | |
|---|---|
| same | one history, played on every engine given, reads back on each as it was asked for, and so the same on all: the text of each page, its header, tags, facts, takes, grades, dates and links, which pages are gone, and that a search finds a page by a word only it has. In `to-rust`: two completed moves of one export hold the same pages, and the facts that the old brain showed before |
| kept | what the program said it saved can be read back, with that text or a later one, where it belongs. Where gbrain asks for the version that a change was made on, of two on the same one only one is accepted; a change made on top of another has the last word |
| whole | the body of a page is the old version or the new one, to the letter apart from blank space at its ends, never a mix, never empty; a fact, a take, a grade and a date still say the same |
| gone | what was deleted or forgotten stays away |
| nothing invented | there is nothing that nobody saved, and nothing twice |
| found | a word that only one page has finds that page (up to ten pages, at the end, without those that a request with no clear answer may still change) |
| goes on | after a stop, the command meant for that finishes the work: the sync again, `migrate --resume`, `apply-migrations` |

A save that never got an answer may be there or not. A refusal must have changed nothing; an error that doesn't make clear that nothing was done counts as no answer. Two saves at the same moment may end either way. But once a reading shows what such a save left, it is known to have been done, and it has to stay until the next change. A reading that shows an earlier state settles nothing yet: a save without an answer may still come, until the brain was opened again after a crash and saved something. Two readings of a page, or of one record beside it, have to fit one order of the changes to it, also two at the same moment. Each page and each record is judged by itself: whether two answers about several pages fit one moment of the whole brain isn't checked. A look at the whole brain reads the pages, and then what is beside each, one after the other; agents that work at the same moment also read at the same moment. Each answer is judged before that reader asks its next question and counts with the moment between the two (only when `gbrain-next` lists a page and doesn't give it to an agent, the command line is asked first whether the page is gone): a save or a deletion may end while a reading goes on, but what the answers of one reading say of one page has to fit one order too. What an answer showed counts also when the next one says that the page is gone, or when gbrain ends before the reading does. At the end of a run what was read of its own brain is judged once more, so that a save that was read and is refused only later is said then. That leaves out `same`, which compares by itself, and what was read of a restored or moved copy. A list says that a page is there, not with which text. A restored backup, and a brain that was moved to `gbrain-next`, are each held against their own earlier readings too. The database that `move` asks without gbrain is the same brain, so there what one of the two showed counts for both.

The comparison of a page stops at gbrain's own tables: what is in them is asked for by itself. On PGLite and Postgres an exported page is known by its title when it has one, otherwise by its file name; on the two Rust engines by its slug, and on `rust` its title is compared too. The name of an exported file is compared without its accents. The import of `rust` may change them in a slug too: `café` becomes `cafe`. So when the whole brain is read there, a slug in its list that differs from the name of an imported document only by its accents, whichever they are, counts as that document until the page is saved in another way; `cafè` would pass as well, as long as the title is right. Only that comparison allows for it. `same` also asks for each page, and looks for it in a search, by the name it had in the import: under another spelling it would be missing there. Everywhere else on the Rust engines a slug that differs by an accent is another page. That import also writes an accent and its letter as one character; that counts as the same text. On `rust-next` a page's text is read as its search gives it, because nothing shows the stored page itself yet, and only pages of the four types that this tool saves can be listed.

## Cases

| | PGLite | Postgres | `rust` | `rust-next` |
|---|---|---|---|---|
| `same`: 45 steps of a made-up working week (saves, edits, facts, takes, dates, links, tags, imports, deletes, a cleanup) on all the engines given. After each step its page is read back on every engine that was given it, also where the engine had to leave the step out, and all pages after a delete, an import, the cleanup, each fifth step and at the end, there also with an export, whose file has to have the name of the page, or a list, whose pages an agent has to get. A page is read right before it is saved, edited or deleted too, and it is looked for by a word of its text after each step that writes that text and at the end. PGLite and Postgres give the facts and takes of all pages at once, and `rust-next` gives all pages, so each such answer is compared for all of them. A page that was found missing, or still there after its deletion, is left out from then on. A request without a clear answer was done, or wasn't, or may still be. Each answer has to fit one of these, also an answer about a part of a page, and what one has shown to be done stays done; a deletion takes the links to the page and all that is beside it away at the same moment. Nothing more is asked of such a page. It is searched for as long as it is there, with the word that is looked for, in every way that is left. All the ways in which such requests can have gone are kept until an answer rules them out; more than 1,024 at once end the history. Needs two engines | yes | yes | no takes, grades and dates yet, and no tags but those in the header | text, title, type, deletes, search |
| `unreadable`: a folder or file gbrain can't read for a while, a folder that isn't mounted; one real deletion. Not as root | yes | yes | with `import`, without the deletion | no import yet |
| `cut-short`: `kill -9` in the middle of a sync, then the sync again | yes | yes | with `import`, without deletions | no import yet |
| `full-disk`: no room left while an agent saves; then room again. A run only counts when gbrain answers a change in words that fit a full disk, such as `storage_error` or `disk error`, or when its program ends. That is a sign of a full disk, not a proof. Ten failures in a row without such a word are told and don't count. Needs `--small-disk` | yes | gbrain's files, not the server's | yes | yes |
| `twice`, `twice-unmanaged`: the same documents imported again after facts, takes and dates were added | yes | yes | `twice`, facts only | no import yet |
| `renames`, `renames-unmanaged`: notes and folders renamed in Git, onto names that other pages had | yes | unmanaged: text only | no sync yet | no sync yet |
| `rewrite`: an agent reads a page, adds something and writes it back, with or without the quotation lines gbrain put around it | yes | yes | facts only, no quotation lines | shows no facts yet |
| `revert`: edits are undone after more was kept beside the page | yes | yes | no earlier versions yet | shows none yet |
| `three-writers`: three agents at once, each starting with six page names to choose from, three of them shared; then all three keep facts and dates beside one page at the same moment. On Postgres and `rust` each uses a server process of its own, on the other two they share one | yes | yes | facts, no dates | pages only |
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

Steps that one engine did and another refused stand in brackets below it, the first five of them; the report of `--report` has all. That is no fault by itself.

"Managed" is gbrain's default, where it writes the files. "Unmanaged" (`init --db-only`) only reads a folder the person owns. On Postgres gbrain keeps no facts, takes or dates beside notes that it synced from such a folder. Its error doesn't say that nothing was done, so `renames-unmanaged` counts them as "without an answer". Beside imported documents it does keep them.

`full-disk` fills the disk you name, so it takes only the top of an empty one, 4 GiB at most: `sudo mkdir -p /mnt/small && sudo mount -t tmpfs -o size=1g,mode=1777 tmpfs /mnt/small`.

## Does it find real faults?

`bun sabotage.ts --checkout ~/gbrain` (about half an hour) runs it against a gbrain that breaks one promise on purpose: it drops one save in five, or a single one in each half of a run, acknowledges a save before it is written, accepts a change made on an old version, cuts long pages, forgets one fact too many, keeps only the first of several facts told at the same moment, says that it refused a save that another agent has read, or one that it did, saves half a page, only says that it deleted something, changes a letter, shifts a day, finds nothing, and more: twenty-four in all. With `--gbrain-next PROGRAM` (a few minutes more) there are ten more, nine of them on the Rust side. Each has to be noticed for what it is, in words that the tool doesn't use for the same gbrain left alone. All thirty-four are. In twenty-eight of them something is lost, wrong, invented or not found. Those runs have to end as `FAIL`. In the other six gbrain refuses, fails or never answers. Those runs have to end as `BROKE` (three of them: it couldn't go on) or as `void` (the other three: nothing was tested), and their report has to be without a single finding, so gbrain isn't blamed for a loss.

Three that gbrain has fixed since, on the commit before the fix and on the fix itself, PGLite, three seeds each:

| Fault | Case | Before | Fixed |
|---|---|---|---|
| [#12104](https://github.com/garrytan/gbrain/issues/12104): a folder gbrain can't read, and its pages are deleted | `unreadable` | `36df97dbc2`: 3 of 3 | `2fd9271215`: 0 |
| [#13720](https://github.com/garrytan/gbrain/issues/13720): importing the same documents again removes what was added since | `twice` | `a87d03dfe8`: 3 of 3 | `ccb455a4ef`: 0 |
| [#13015](https://github.com/garrytan/gbrain/issues/13015): a draft that takes a deleted note's name disappears | `renames` | `210b766228`: 3 of 3 | `003f057f37`: 0 |

On gbrain's master of 27 December (`346aacb608`) these end with `FAIL`:

- PGLite and Postgres: `twice-unmanaged` ([#13720](https://github.com/garrytan/gbrain/issues/13720)), `revert` and `rewrite` with some seeds, `upgrade` from 0.46.16. On PGLite also `renames-unmanaged` ([#13003](https://github.com/garrytan/gbrain/issues/13003)), and `move` with some seeds.
- `rust`: `twice`, `same` and `to-rust`. What they find goes to gbrain's maintainers first; it will be listed here with its issue.

On `rust-next` nothing failed, as far as it can be checked.

## In CI

After checking out gbrain into `gbrain` and this into `crash-test`: `(cd gbrain && bun install --frozen-lockfile) && cd crash-test && bun test && bun crash-test.ts --checkout ../gbrain --seeds 1 --cases unreadable,cut-short,twice,renames,three-writers,kill,clock,backup`

## What it doesn't tell you

A `kill -9` isn't a power cut. A seed fixes the random numbers. What an agent does with them also depends on what gbrain answered before, and that, like the moment a kill falls, can differ from run to run. "Nothing wrong" means these seeds, this machine. gbrain's own crash tests (`scripts/persistence`) stop its managed writes at every step from inside, which nothing from outside can do; this adds the seams between features.

A page that goes wrong after one reading and is saved over before the next one isn't noticed.

A reading that finds no page can't say which deletion it saw. When two deletions of a page are open at the same moment and it is saved in between, each reading is explained by itself: that the page disappeared three times, and only two deletions were asked for, isn't noticed.

When two agents save a new page at the same moment, neither save names a version. gbrain accepts one and refuses the other on PGLite and Postgres; the Rust engines take both, asked as this tool asks them, without the version that was there before. If gbrain ever accepted both, this tool would say nothing, and nothing either of a later change on top of the one that lost. In the random writing cases on PGLite and Postgres, when two changes name the same previous revision and both are accepted, this tool notices. Neither Rust adapter asks for that check.

When a sync fails (on `rust`, the import in its place) and gbrain says that nothing was done, this tool doesn't hold it to that: something that was done all the same isn't noticed. When an import fails in `twice`, the run ends there as `BROKE`, whatever the error says, and nobody looks at what came in.

`same` goes on after an import that failed, and takes a recognized refusal of an import to apply to every document in it. If gbrain said that of one document, and the one with the new text came in, `same` would report that one, though nothing is wrong. In what was tried, gbrain names and counts a document that it can't take, without saying that nothing was done.

Of a search it only asks whether one of the hits is the page it looked for, with the word in it. What the other hits show isn't compared: a hit is a piece of a page.

The journal file says which requests could have left what each answer showed, before the judge rules any of them out, but not in `same`, and never everything that was found: the findings come from what is kept in memory. Nor does the tool look at attachments, raw data, two computers that share their notes, or who may read what. Links, tags, the type of a page and a header field of its own it compares only in `same`, also where another case is told of them; of the links those it asked for, not those gbrain finds in a text by itself. The title of a page it compares in `same`, on `rust` in every case, and between the two moves of `to-rust`.

After a kill, `gbrain-next` may answer `rust_store_unreadable` until its brain was opened for writing once. In `kill`, and in `three-writers` and `full-disk` when the agents have gone, this tool first starts an agent and saves a new page through it, or asks for that page until it is there; so far it may meet that error. After an import that was stopped, `cut-short` looks at the whole brain at once. The tool runs `init` before each look at the whole brain, and before it moves into the same folder again.

## Reading it

Start with `cases/`. `trial.ts` is one run: it keeps the journal (`journal.ts`) and asks the judge (`judge.ts`). `bun test` plants faults in made-up answers and checks that the judge names each for what it is, and compares it with a search through all orders on small random histories. `same.test.ts` does the same for `cases/same.ts`, with engines that live in memory, `trial.test.ts` for an agent at work, and `to-rust.test.ts` and `engines.test.ts` for the move and for the programs that speak to the engines, with stand-ins that fail. `gbrain.ts`, `rust.ts` and `rust-next.ts` speak to the engines. Whatever they read of a page as it is now goes through one door (`Tell` in `gbrain.ts`) to the journal and the judge. `door.test.ts` calls, on a made-up program, the functions of each adapter that read a page and what is beside it (`state`, `read`, `told`, `everything`) and those that save, edit, revert, tag, link or delete one or keep something beside it, and checks that every answer is handed over before the next question. It leaves out imports, syncs, searches and earlier versions, and of the function that reads the database itself it only checks that it takes the door. Then it takes something away from each kind of answer, also from those of a search, of the history and of the database, or puts something else in its place, and checks that nobody hears of it. What is kept of an answer then isn't its business: the other tests check that. `history.ts` is an agent at work, `folder.ts` a person's notes in Git.
