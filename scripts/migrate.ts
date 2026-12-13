// Applies db/migrations/*.sql (not *.down.sql) in order, once each, under an advisory lock.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is required"); process.exit(1); }

const dir = join(import.meta.dirname, "..", "db", "migrations");
const files = readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f) && !f.endsWith(".down.sql")).sort();

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("SELECT pg_advisory_lock(727001)"); // two deploys never migrate at once
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await client.query<{ version: string }>("SELECT version FROM schema_migrations")).rows.map((r) => r.version));
  for (const f of files) {
    if (done.has(f)) { console.log(`skip   ${f}`); continue; }
    await client.query("BEGIN");
    try {
      await client.query(readFileSync(join(dir, f), "utf8"));
      await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [f]);
      await client.query("COMMIT");
      console.log(`apply  ${f}`);
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(`migration ${f} failed: ${String(err)}`);
    }
  }
} finally {
  await client.query("SELECT pg_advisory_unlock(727001)").catch(() => undefined);
  await client.end();
}
