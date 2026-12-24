import { migrate } from "drizzle-orm/node-postgres/migrator";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";

export const TEST_DATABASE_COUNT = 4;

export const E2E_DATABASE = "modelcard_e2e";

export const testDatabaseName = (number: number): string => `modelcard_test_${number}`;

export function withDatabase(url: string, database: string): string {
  const changed = new URL(url);
  changed.pathname = `/${database}`;
  return changed.toString();
}

export function requireSetting(name: "DATABASE_URL" | "DATABASE_OWNER_URL"): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  return value;
}

async function withClient<T>(url: string, run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** Empties every table. Only the owner account can do this, with the history triggers off. */
export const EMPTY_ALL_TABLES = `
  DO $$
  DECLARE
    all_tables text[] := ARRAY(SELECT quote_ident(tablename) FROM pg_tables WHERE schemaname = 'public');
    one_table text;
  BEGIN
    IF cardinality(all_tables) = 0 THEN RETURN; END IF;
    FOREACH one_table IN ARRAY all_tables LOOP EXECUTE format('ALTER TABLE %s DISABLE TRIGGER USER', one_table); END LOOP;
    EXECUTE 'TRUNCATE ' || array_to_string(all_tables, ', ');
    FOREACH one_table IN ARRAY all_tables LOOP EXECUTE format('ALTER TABLE %s ENABLE TRIGGER USER', one_table); END LOOP;
  END $$;
`;

/** Creates the database if it does not exist yet, and applies all migrations. */
export async function prepareDatabase(database: string): Promise<void> {
  const ownerUrl = requireSetting("DATABASE_OWNER_URL");
  await withClient(ownerUrl, async (client) => {
    const found = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
    if (found.rowCount === 0) {
      await client.query(
        `CREATE DATABASE ${client.escapeIdentifier(database)} TEMPLATE template0 ` +
          "ENCODING 'UTF8' LOCALE_PROVIDER icu ICU_LOCALE 'und'",
      );
    }
  });
  await withClient(withDatabase(ownerUrl, database), async (client) => {
    // Left-over test data must not get in the way of new rules.
    await client.query(EMPTY_ALL_TABLES);
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  });
}
