import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { answerFindings, addFinding } from "@/services/findings";
import { retire } from "@/services/workflow";
import { updateUser } from "@/services/users";
import { findingsOf, makeListed, python, startOsv } from "./finding-helpers";
import { db, makeAdmin, makeApproved, makeUser, ownerDb } from "./helpers";

/** What `psql -v since=…` does with the script. */
async function changesSince(since: number) {
  const script = readFileSync("scripts/changes-since.sql", "utf8").replace(":since", String(since));
  return (await ownerDb.execute<{ action: string; account: string | null; version: string | null; details: unknown }>(sql.raw(script))).rows;
}
const newest = async () =>
  (await db.execute<{ seq: number }>(sql`SELECT coalesce(max(seq), 0)::int AS seq FROM history_entries`)).rows[0].seq;

test("the list for a restore says what was changed, and leaves out older changes", async () => {
  const admin = await makeAdmin();
  const leaver = await makeUser("approver");
  const { approver, versionId } = await makeApproved();
  const listed = await makeListed(python("torch"));
  await (await startOsv({ torch: ["CVE-1"] })).check();
  const [{ id }] = await findingsOf(listed.versionId);
  const before = await newest();

  await updateUser(db, admin, leaver.id, { role: "viewer", isActive: false });
  await addFinding(db, approver, versionId, { title: "Repeats secrets", severity: "critical", description: "x", url: "" });
  await answerFindings(db, listed.owner, listed.versionId, { findingIds: [id], answer: "affected", reason: "In use" });
  await retire(db, approver, versionId, { reason: "Unsafe" });

  const changes = await changesSince(before);
  expect(changes.map(({ action }) => action)).toEqual(["update_user", "add_finding", "answer_findings", "retire"]);
  expect(changes[0]).toMatchObject({ account: expect.stringContaining("@"), details: { role: "viewer", isActive: false } });
  expect(changes[1].details).toMatchObject({ added: [{ title: "Repeats secrets", severity: "critical" }] });
  expect(changes[2].details).toEqual(["CVE-1 in torch 1.0", "affected", "In use"]);
  expect(changes[3]).toMatchObject({ version: "1.0", details: null });
});
