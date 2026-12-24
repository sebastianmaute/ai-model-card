import { existsSync } from "node:fs";
import { defineConfig } from "drizzle-kit";

if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/db/schema.ts", "./src/db/auth-schema.ts"],
  out: "./drizzle",
  // Only migrations need the address; generating them works without it.
  dbCredentials: { url: process.env.DATABASE_OWNER_URL ?? "" },
});
