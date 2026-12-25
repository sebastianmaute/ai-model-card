import { sql, type SQL } from "drizzle-orm";
import { timestamp, type AnyPgColumn } from "drizzle-orm/pg-core";

/** The app sets every time itself, so there is no database default. */
export const time = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** A check that the column holds one of the values, which come from our own code. */
export const oneOf = (column: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${column} IN (${sql.raw(values.map((value) => `'${value}'`).join(", "))})`;
