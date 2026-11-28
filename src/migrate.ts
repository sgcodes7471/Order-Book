import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { PoolClient } from "pg";
import { pool } from "./db/pool.js";
import { withTransaction } from "./db/transaction.js";

export async function applyMigrations(client: PoolClient, directory = "migrations") {
  await client.query("SELECT pg_advisory_xact_lock(188634, 1)");
  await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (filename text PRIMARY KEY)");
  const files = (await readdir(directory)).filter(file => /^\d+_.+\.sql$/.test(file)).sort();
  for (const file of files) {
    const previous = await client.query("SELECT 1 FROM schema_migrations WHERE filename = $1", [file]);
    if (previous.rowCount) continue;

    // The old Docker initializer ran 001 atomically, with no migration ledger.
    const legacy = file === "001_initial_schema.sql" && (await client.query(
      "SELECT to_regclass(format('%I.application_lines', current_schema())) IS NOT NULL AS installed"
    )).rows[0].installed;
    if (!legacy) await client.query(await readFile(join(directory, file), "utf8"));
    await client.query("INSERT INTO schema_migrations VALUES ($1)", [file]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await withTransaction(client => applyMigrations(client));
  } finally {
    await pool.end();
  }
}
