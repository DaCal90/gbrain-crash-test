// Every row of a PGLite or Postgres brain as JSON lines, for parity_check.py. It only reads: PGLite from a copy of its folder, Postgres in one read-only transaction.
//   bun export-old.ts --checkout <gbrain folder> (--pglite <data folder> | --postgres-env NAME) --state before|returned --revision HEX --rehearsal NAME --out NEW_FILE
// The address of a Postgres server comes from the environment variable that --postgres-env names, so nobody sees it on the command line.
import { closeSync, cpSync, mkdtempSync, openSync, rmSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

interface Engine {
  connect(config: object): Promise<void>; disconnect(): Promise<void>;
  executeRaw<T>(sql: string, params?: unknown[]): Promise<T[]>;
  transaction<T>(work: (tx: Engine) => Promise<T>, options?: { readOnly?: boolean }): Promise<T>;
}
const { values: o } = parseArgs({ options: { checkout: { type: 'string' }, pglite: { type: 'string' }, 'postgres-env': { type: 'string' }, state: { type: 'string' }, revision: { type: 'string' }, rehearsal: { type: 'string' }, out: { type: 'string' } } });
if (!o.checkout || !o.state || !o.revision || !o.rehearsal || !o.out || !o.pglite === !o['postgres-env']) { console.error('usage: bun export-old.ts --checkout FOLDER (--pglite FOLDER | --postgres-env NAME) --state NAME --revision HEX --rehearsal NAME --out NEW_FILE'); process.exit(2); }
// gbrain's code writes down each folder it opens, in the home of whoever runs it. So it gets a home of its own, which goes with the copy.
const folder = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'export-old-')); process.env.GBRAIN_HOME = folder;
const { constructEngine } = await import(join(resolve(o.checkout), 'src/core/engine-construct.ts')) as { constructEngine(config: object): Promise<Engine> };
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
/** Too long to keep, and nobody has to read them: a print is enough to compare. */
const PRINTED = new Set(['vector', 'halfvec', 'tsvector']);
const AT_ONCE = 500;
/** The tables whose rows are compared column by column. Of every other table (settings, sign-ins, secrets, logs, jobs, and any that nobody knows) a row leaves the brain as a print alone. */
const WHOLE = new Set(`pages content_chunks page_versions links timeline_entries takes facts sources access_members page_body_manifest page_segment_texts tags raw_data wanted_links link_transitions link_relationships synthesis_evidence
  entity_identities page_label_guards core_edit_notices page_aliases slug_aliases slug_rename_history derivation_inputs needs_rederive owner_only_marks access_groups access_group_members access_member_sources page_purges fact_withdrawals fact_purges access_rules`.split(/\s+/));
/** And what else is asked of a row: which brain it is, whose skills, and which row a receipt of the write gate is about. */
const ALSO: Record<string, readonly string[]> = { persistence_brain: ['brain_id'], shared_skill_heads: ['pack_id', 'deleted'], shared_skill_packs: ['pack_id'], shared_skill_revisions: ['pack_id'], write_gate_receipts: ['target_table', 'target_id'] };

let config: object;
if (o.pglite) { cpSync(o.pglite, join(folder, 'd'), { recursive: true }); config = { engine: 'pglite', database_path: join(folder, 'd') }; }
else { const url = process.env[o['postgres-env']!]; if (!url) { console.error(`${o['postgres-env']} is empty`); process.exit(2); } config = { engine: 'postgres', database_url: url }; }
const engine = await constructEngine(config), out = openSync(o.out, 'wx', 0o600);
try {
  await engine.connect(config);
  await engine.transaction(async tx => {
    await tx.executeRaw('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const set of ["TIME ZONE 'UTC'", 'statement_timeout = 0', 'idle_in_transaction_session_timeout = 0', 'extra_float_digits = 1']) await tx.executeRaw(`SET LOCAL ${set}`);
    const columns = await tx.executeRaw<{ name: string; column: string; type: string }>(`SELECT c.relname AS name, a.attname AS column, t.typname AS type FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped JOIN pg_type t ON t.oid = a.atttypid WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition ORDER BY 1, a.attnum`);
    const names = [...new Set(columns.map(c => c.name))], tables: Record<string, number> = {};
    for (const name of names) tables[name] = Number((await tx.executeRaw<{ n: string }>(`SELECT count(*)::text AS n FROM ${quoted(name)}`))[0]!.n);
    writeSync(out, `${JSON.stringify({ header: { format: 'gbrain-parity/1', state: o.state, side: 'old', engine: o.pglite ? 'pglite' : 'postgres', revision: o.revision, rehearsal: o.rehearsal, tables } })}\n`);
    let rows = 0;
    for (const name of names) {
      if (!tables[name]) continue;
      const printed = columns.filter(c => c.name === name && PRINTED.has(c.type)).map(c => c.column);
      const row = !WHOLE.has(name) ? `jsonb_build_object('$md5', md5(to_jsonb(t)::text)${(ALSO[name] ?? []).map(c => `, '${c}', to_jsonb(t)->'${c}'`).join('')})` : printed.length ? `(to_jsonb(t) - ARRAY[${printed.map(c => `'${c.replaceAll("'", "''")}'`).join(',')}]) || jsonb_build_object(${printed.map(c => `'${c.replaceAll("'", "''")}', CASE WHEN t.${quoted(c)} IS NULL THEN NULL ELSE jsonb_build_object('$md5', md5(t.${quoted(c)}::text)) END`).join(', ')})` : 'to_jsonb(t)';
      await tx.executeRaw(`DECLARE every_row NO SCROLL CURSOR FOR SELECT (${row})::text AS row FROM ${quoted(name)} t`);
      for (;;) {
        const some = await tx.executeRaw<{ row: string }>(`FETCH ${AT_ONCE} FROM every_row`); if (!some.length) break;
        // The text of the row goes out as Postgres wrote it, so no number is rounded here.
        const said = JSON.stringify(name); writeSync(out, some.map(({ row: text }) => `{"table":${said},"row":${text}}\n`).join('')); rows += some.length;
      }
      await tx.executeRaw('CLOSE every_row');
    }
    writeSync(out, `${JSON.stringify({ end: { rows } })}\n`);
  }, { readOnly: true });
} finally { await engine.disconnect().catch(() => undefined); closeSync(out); rmSync(folder, { recursive: true, force: true }); }
process.exit(0);
