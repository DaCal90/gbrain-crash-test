//! Every row of a brain of gbrain's Rust engine as JSON lines, for parity_check.py. It reads the store itself, not what a command answers.
//! Give it a copy of the brain's folder: opening one brings its log in, and that writes.
use gbrain_records::rows::{Body, Chunk, Fact, Link, Page, Row, Take, TimelineEntry, Version};
use gbrain_records::store::{Error, Result, Store};
use serde_json::{Value, json};
use std::fs::{File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::Path;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [dir, state, revision, rehearsal, out] = &args[..] else {
        eprintln!("usage: engine-rows <copy of the brain's folder> <state> <revision> <rehearsal> <new file>");
        std::process::exit(2);
    };
    if let Err(e) = export(Path::new(dir), state, revision, rehearsal, out) {
        eprintln!("{e:?}");
        std::process::exit(1);
    }
}

fn export(dir: &Path, state: &str, revision: &str, rehearsal: &str, out: &str) -> Result<()> {
    let copy: Value = serde_json::from_slice(&std::fs::read(dir.join("copy.json"))?)?;
    let store = Store::open(dir, 64 << 20)?;
    let now = store.snapshot()?;
    let r = now.unchecked();
    let mut out = BufWriter::new(OpenOptions::new().write(true).create_new(true).open(out)?);
    line(&mut out, &json!({ "header": { "format": "gbrain-parity/1", "state": state, "side": "engine", "engine": "rust-next", "revision": revision, "rehearsal": rehearsal,
        "copy_of": copy.get("from"), "copied_to": now.copied_to()?, "numbered_to": now.numbered_to()?, "counted": r.counted()? } }))?;
    let mut rows = 0;
    rows += each::<Page>(&mut out, "page", r)?;
    rows += each::<Body>(&mut out, "body", r)?;
    rows += each::<Chunk>(&mut out, "chunk", r)?;
    rows += each::<Version>(&mut out, "version", r)?;
    rows += each::<Link>(&mut out, "link", r)?;
    rows += each::<TimelineEntry>(&mut out, "timeline_entry", r)?;
    rows += each::<Take>(&mut out, "take", r)?;
    rows += each::<Fact>(&mut out, "fact", r)?;
    let access = r.read_access()?;
    for s in &access.sources {
        line(&mut out, &json!({ "kind": "source", "owner": 0, "id": s.id, "row": s }))?;
        rows += 1;
    }
    for m in access.members.values() {
        line(&mut out, &json!({ "kind": "member", "owner": 0, "id": m.id, "row": m }))?;
        rows += 1;
    }
    line(&mut out, &json!({ "kind": "settings", "owner": 0, "id": 0, "row": access.settings }))?;
    line(&mut out, &json!({ "end": { "rows": rows + 1 } }))?;
    out.into_inner().map_err(|e| Error::from(e.into_error()))?.sync_all()?;
    Ok(())
}

fn each<R: Row>(out: &mut BufWriter<File>, kind: &str, r: &gbrain_records::store::Reader<gbrain_records::store::ReadTables>) -> Result<u64> {
    let mut n = 0;
    r.scan::<R>((0, 0), None, |owner, id, row| {
        line(out, &json!({ "kind": kind, "owner": owner, "id": id, "row": row }))?;
        n += 1;
        Ok(true)
    })?;
    Ok(n)
}

fn line(out: &mut BufWriter<File>, what: &Value) -> Result<()> {
    serde_json::to_writer(&mut *out, what)?;
    Ok(out.write_all(b"\n")?)
}
