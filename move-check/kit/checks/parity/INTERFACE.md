# Evidence format `gbrain-parity/1`

One folder is one rehearsal on one gbrain revision:

    manifest.json
    before.jsonl          the old brain (PGLite or Postgres), right before `gbrain engine move`
    moved.jsonl           the Rust store, right after the move, before anybody saves
    before_return.jsonl   the Rust store, right before `gbrain engine back`   (needed as soon as anything was saved there)
    returned.jsonl        the old brain, right after `gbrain engine back`, before anybody saves

`manifest.json`:

    {"format": "gbrain-parity/1", "rehearsal": "any name", "revision": "<12 to 40 hex>", "engine_sha256": "<64 hex>",
     "states": {"before": {"file": "before.jsonl", "sha256": "<64 hex>"}, "moved": {...}, "before_return": {...}, "returned": {...}}}

Each file is JSON Lines. The first line is a header, the last one an end mark. Without the end mark the file counts as cut short.

    {"header": {"format": "gbrain-parity/1", "state": "before", "side": "old", "revision": "...", "rehearsal": "...", "tables": {"pages": 12, ...}}}
    {"table": "pages", "row": { every column, as to_jsonb gives it, time zone UTC }}
    {"end": {"rows": 1234}}

On the old side a line is a row of a table, for every table in the schema `public`, also the empty ones (in `header.tables`, with 0).
A table that isn't compared column by column, such as settings, sign-ins, secrets, logs and jobs, gives a print of each row (`{"$md5": ...}`) and not what it says. So do embeddings.
On the new side `side` is `engine`, and a line is `{"kind": "page", "owner": 7, "id": 0, "row": {...}}`, straight from the store.

`exporters/export-old.ts` and `exporters/engine-rows` write these files. Both read a copy of the folder, or one read-only transaction.

From the folders that `release-proof.ts --states FOLDER` keeps, `audit.py` does all of it with one command. Its `stages.json` is for `release-proof.ts --evidence rows=stages.json`
(schema `gbrain-release-proof/1`): pass is `verified`, fail is `failed`, unknown and blocked are `blocked`.

While the brain is Postgres, nobody may save between the snapshot `before` and the end of the move. Or take `before` from the old brain right after the move: it is closed for saves then and still has every row.
