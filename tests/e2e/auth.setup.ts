import { ROLES } from "@/domain/lifecycle";
import { createUser } from "@/services/users";
import { E2E_DATABASE, EMPTY_ALL_TABLES, prepareDatabase } from "../integration/databases";
import { PASSWORD, emailOf, ownerDb, ownerPool } from "./database";
import { sessionFile, signIn, test } from "./helpers";

test("prepare the database and one session per role", async ({ browser }) => {
  await prepareDatabase(E2E_DATABASE);
  await ownerPool.query(EMPTY_ALL_TABLES);
  for (const role of ROLES) {
    await createUser(ownerDb, null, { email: emailOf(role), name: `Test ${role}`, password: PASSWORD, role });
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, emailOf(role), PASSWORD);
    await context.storageState({ path: sessionFile(role) });
    await context.close();
  }
});
