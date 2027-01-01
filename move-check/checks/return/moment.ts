// Which brain an old brain's database says it is, and whether it takes saves: bun moment.ts --checkout GBRAIN (--pglite DATA | --postgres-env NAME)
// One line of JSON. PGLite is read from a copy, because opening it writes.
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
const { values: o } = parseArgs({ options: { checkout: { type: 'string' }, pglite: { type: 'string' }, 'postgres-env': { type: 'string' } } });
interface Engine { connect(config: object): Promise<void>; disconnect(): Promise<void>; executeRaw<T>(sql: string): Promise<T[]> }
// gbrain's code writes down each folder it opens, in the home of whoever runs it. So it gets a home of its own, which goes with the copy.
const folder = mkdtempSync(join(tmpdir(), 'moment-')); process.env.GBRAIN_HOME = folder;
const { constructEngine } = await import(join(resolve(o.checkout!), 'src/core/engine-construct.ts')) as { constructEngine(config: object): Promise<Engine> };
if (o.pglite) cpSync(o.pglite!, join(folder, 'd'), { recursive: true });
const config = o.pglite ? { engine: 'pglite', database_path: join(folder, 'd') } : { engine: 'postgres', database_url: process.env[o['postgres-env']!] }, engine = await constructEngine(config);
try {
  await engine.connect(config);
  // src/core/brain-copy/closed.ts keeps the state as the comment of the function that refuses the saves. Without the function the brain is open.
  const [lock] = await engine.executeRaw<{ said: string | null }>(`SELECT obj_description(p.oid, 'pg_proc') AS said FROM pg_proc p WHERE p.proname = 'gbrain_closed' AND p.pronamespace = (SELECT relnamespace FROM pg_class WHERE oid = 'pages'::regclass)`);
  const [brain] = await engine.executeRaw<{ id: string }>('SELECT brain_id::text AS id FROM persistence_brain');
  console.log(JSON.stringify({ brain: brain?.id, closed: lock ? (JSON.parse(lock.said ?? '{}') as { state?: string }).state ?? 'closing' : null }));
} finally { await engine.disconnect().catch(() => undefined); rmSync(folder, { recursive: true, force: true }); }
process.exit(0);
