import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as authSchema from "./auth-schema";
import * as registrySchema from "./schema";

export const schema = { ...authSchema, ...registrySchema };

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

export function createDb(url: string): { db: Db; pool: Pool } {
  const pool = new Pool({ connectionString: url });
  // Without a listener, losing an idle connection would stop the whole process.
  pool.on("error", (error: Error & { code?: string }) => {
    console.error("Idle database connection lost", error.code ?? error.name);
  });
  return { db: drizzle(pool, { schema }), pool };
}

// Kept on `globalThis`, because reloading modules in development would
// otherwise open a new pool each time.
const shared = globalThis as typeof globalThis & { modelCardDb?: Db };

/** The app's shared connection pool. */
export function getDb(): Db {
  shared.modelCardDb ??= createDb(env().DATABASE_URL).db;
  return shared.modelCardDb;
}
