import { getLogger } from '@/lib/logger';
import { isDatabaseConfigured, query } from './client';

/**
 * Does the database the app reached actually hold the tables the migrations create?
 *
 * `schema_migrations` records that a file ran, not that its tables exist. A database that was
 * restored, reset or pointed at the wrong schema can say "applied" and still lack a table, and
 * the first sign was a "query failed" line per request. This is the cheap check that says so
 * once, at start, with the database and schema it looked at.
 *
 * `REQUIRED_TABLES` must list every table a migration creates; a unit test compares it with
 * `src/db/migrations/*.sql`, so adding a migration without listing its tables fails there.
 */

const log = getLogger('db.schema');

export const REQUIRED_TABLES: readonly string[] = [
  'alert_preferences',
  'cache_entries',
  'email_change_tokens',
  'email_verification_tokens',
  'emergency_contacts',
  'kiwi_offers',
  'liteapi_flights_snapshot',
  'liteapi_hotels',
  'liteapi_rates_snapshot',
  'liteapi_refresh_runs',
  'notifications',
  'password_reset_tokens',
  'plan_items',
  'price_alerts',
  'price_history',
  'provider_requests',
  'push_subscriptions',
  'recommendation_lists',
  'route_aggregates',
  'route_graph',
  'sessions',
  'travel_watches',
  'trip_expenses',
  'trip_invites',
  'trip_members',
  'trip_searches',
  'trips',
  'user_credentials',
  'user_preferences',
  'users',
  'visitor_searches',
];

export interface SchemaCheckResult {
  readonly database: string;
  readonly schema: string;
  readonly missing: readonly string[];
}

/** Pure: the required names that are not in `present`. */
export function findMissingTables(
  required: readonly string[],
  present: ReadonlySet<string> | readonly string[],
): string[] {
  const have = present instanceof Set ? present : new Set(present);
  return required.filter((name) => !have.has(name));
}

interface SchemaRow {
  database: string | null;
  schema: string | null;
  [column: string]: string | null;
}

/**
 * One query: the database, the schema, and `to_regclass` for each required name.
 * Returns null when no database is configured (in-memory mode has no schema to check).
 */
export async function checkSchema(
  required: readonly string[] = REQUIRED_TABLES,
): Promise<SchemaCheckResult | null> {
  if (!isDatabaseConfigured()) return null;

  // Names come from our own constant, never from input; they are still passed as parameters.
  const probes = required.map((_, i) => `to_regclass($${i + 1}) AS t${i}`).join(', ');
  const rows = await query<SchemaRow>(
    `SELECT current_database() AS database, current_schema() AS schema${
      required.length ? `, ${probes}` : ''
    }`,
    required.map((name) => `public.${name}`),
  );
  const row = rows[0];
  const present = new Set(required.filter((_, i) => row?.[`t${i}`] != null));
  const result: SchemaCheckResult = {
    database: row?.database ?? 'unknown',
    schema: row?.schema ?? 'unknown',
    missing: findMissingTables(required, present),
  };

  if (result.missing.length > 0) {
    log.error(
      { database: result.database, schema: result.schema, missing: result.missing },
      'database schema is missing tables',
    );
  }
  return result;
}
