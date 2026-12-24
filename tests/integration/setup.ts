import { beforeEach } from "vitest";
import {
  EMPTY_ALL_TABLES,
  TEST_DATABASE_COUNT,
  requireSetting,
  testDatabaseName,
  withDatabase,
} from "./databases";

// This runs before the test file loads any app module, so the app only ever
// sees the test database that belongs to this worker.
const worker = Number(process.env.VITEST_POOL_ID);
if (!(worker >= 1 && worker <= TEST_DATABASE_COUNT)) {
  throw new Error(`There is no test database for worker ${process.env.VITEST_POOL_ID}`);
}
const database = testDatabaseName(worker);
process.env.DATABASE_URL = withDatabase(requireSetting("DATABASE_URL"), database);
process.env.DATABASE_OWNER_URL = withDatabase(requireSetting("DATABASE_OWNER_URL"), database);
process.env.BETTER_AUTH_SECRET = "only-for-tests-only-for-tests-only-for-tests";
process.env.BETTER_AUTH_URL = "http://localhost:3000";
// A developer's own settings must not change any result.
for (const name of ["TIMESTAMP_URL", "TIMESTAMP_CERTIFICATES", "EVIDENCE_KEY_FILE", "EVIDENCE_CERTIFICATE_FILE"]) {
  process.env[name] = "";
}

const { ownerPool } = await import("./helpers");

beforeEach(async () => {
  await ownerPool.query(EMPTY_ALL_TABLES);
});
