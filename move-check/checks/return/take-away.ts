// For the replay only: takes one page's row out of a restored brain, behind the back of whoever compares. bun take-away.ts GBRAIN DATA
import { join, resolve } from 'node:path';
const [checkout, data] = process.argv.slice(2), { constructEngine } = await import(join(resolve(checkout!), 'src/core/engine-construct.ts')), config = { engine: 'pglite', database_path: data }, engine = await constructEngine(config);
await engine.connect(config); await engine.executeRaw('SET session_replication_role = replica');   // gbrain's own guards refuse this, and it is the fault that is wanted
await engine.executeRaw('DELETE FROM pages WHERE id = (SELECT max(id) FROM pages WHERE deleted_at IS NULL)'); await engine.disconnect(); process.exit(0);
