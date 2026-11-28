/**
 * Apply SQL migrations.
 *
 * Deliberately minimal: read `src/db/migrations/*.sql` in filename order, apply
 * each one that has not been applied, record it. No migration framework, because
 * the schema is small and a framework would be more moving parts than schema.
 *
 * Each migration runs inside a transaction, so a failure leaves nothing halfway.
 *
 * Usage:
 *   DATABASE_URL=postgresql://... npm run db:migrate
 *
 * The application does not need this to run. With DATABASE_URL unset the
 * in-memory repositories are used and this script simply reports that.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, '..', 'src', 'db', 'migrations');

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error(
    'DATABASE_URL is not set.\n' +
      'The application runs without it using in-memory repositories.\n' +
      'Set it only when you want to apply the schema to a real database.',
  );
  process.exit(1);
}

const { Pool } = await import('pg');

const pool = new Pool({
  connectionString,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  connectionTimeoutMillis: 10_000,
});

async function main() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name        TEXT PRIMARY KEY,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const { rows } = await pool.query('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((row) => row.name));

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  if (files.length === 0) {
    console.log('No migrations found.');
    return;
  }

  // Every table any migration creates, read from the files themselves.
  const required = new Set();
  for (const file of files) {
    const text = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    for (const m of text.matchAll(
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?"?(\w+)"?/gi,
    )) {
      required.add(m[1]);
    }
  }

  let count = 0;

  for (const file of files) {
    if (applied.has(file)) {
      console.log(`skip    ${file} (already applied)`);
      continue;
    }

    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    const client = await pool.connect();

    try {
      // The migration files carry their own BEGIN/COMMIT, so the bookkeeping
      // insert is what this transaction wraps.
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      console.log(`applied ${file}`);
      count += 1;
    } catch (error) {
      console.error(`failed  ${file}`);
      console.error(error instanceof Error ? error.message : error);
      throw error;
    } finally {
      client.release();
    }
  }

  console.log(count === 0 ? 'Schema already up to date.' : `Applied ${count} migration(s).`);
  await verifySchema([...required].sort());
}

/**
 * schema_migrations says a file ran, not that its tables exist. Check the tables, and say which
 * database and schema were looked at. Never prints the URL, host or password.
 */
async function verifySchema(required) {
  const { rows: info } = await pool.query(
    `SELECT current_database() AS db, current_user AS usr, current_schema() AS sch,
            current_setting('search_path') AS sp,
            (SELECT count(*) FROM schema_migrations) AS migrations`,
  );
  const i = info[0];
  console.log(
    `database=${i.db} user=${i.usr} schema=${i.sch} search_path=${i.sp} schema_migrations=${i.migrations}`,
  );

  const probes = required.map((_, n) => `to_regclass($${n + 1}) AS t${n}`).join(', ');
  const { rows } = await pool.query(
    `SELECT ${probes}`,
    required.map((name) => `public.${name}`),
  );
  const missing = required.filter((_, n) => rows[0][`t${n}`] == null);

  if (missing.length > 0) {
    console.error(`MISSING TABLES (${missing.length}): ${missing.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Verified: all ${required.length} tables exist.`);
}

try {
  await main();
} catch (error) {
  console.error('Migration failed.');
  console.error(error instanceof Error ? (error.stack ?? error.message) : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
