import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findMissingTables, REQUIRED_TABLES } from './schema-check';

const DIR = join(__dirname, 'migrations');

function tablesCreatedByMigrations(): string[] {
  const names = new Set<string>();
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.sql'))) {
    const sql = readFileSync(join(DIR, file), 'utf8');
    for (const m of sql.matchAll(
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?"?(\w+)"?/gi,
    )) {
      names.add(m[1]!);
    }
  }
  return [...names].sort();
}

describe('findMissingTables', () => {
  it('returns the required names that are absent, in order', () => {
    expect(findMissingTables(['a', 'b', 'c'], new Set(['b']))).toEqual(['a', 'c']);
  });

  it('returns nothing when every table is present', () => {
    expect(findMissingTables(['a', 'b'], ['b', 'a', 'extra'])).toEqual([]);
  });
});

describe('REQUIRED_TABLES', () => {
  it('lists exactly the tables the migration files create', () => {
    expect([...REQUIRED_TABLES].sort()).toEqual(tablesCreatedByMigrations());
  });
});
