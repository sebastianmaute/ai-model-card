import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { historyEntries } from "@/db/schema";
import { PermissionDenied } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import { record } from "@/services/history";
import { verifyHistory } from "@/services/integrity";
import { NO_SETTINGS, SETTINGS_HISTORY_LIMIT, changeSettings, settingsHistory, storedSettings } from "@/services/settings";
import { updateUser } from "@/services/users";
import { createCa } from "../certificate-authority";
import { db, failureCode, makeAdmin, makeDraft, makeUser, ownerPool } from "./helpers";

const URL = "http://timestamp.example.test";
const setUrl = (actor: Actor, timestampUrl: string | null) =>
  changeSettings(db, actor, (current) => ({ ...current, timestampUrl }));

const settingsEntries = () =>
  db.select().from(historyEntries).where(sql`${historyEntries.action} = 'change_settings'`);

test("without a change, nothing is set", async () => {
  expect(await storedSettings(db)).toEqual({ timestampUrl: null, trustedSigners: null, certificates: [] });
});

test("a change is stored in the history with the admin's name", async () => {
  const admin = await makeAdmin("Ada Admin");
  await setUrl(admin, URL);
  expect(await storedSettings(db)).toEqual({ ...NO_SETTINGS, timestampUrl: URL });
  expect(await settingsEntries()).toHaveLength(1);
  expect(await settingsHistory(db, admin)).toEqual([
    { id: expect.any(String), at: expect.any(Date), actorName: "Ada Admin", settings: { ...NO_SETTINGS, timestampUrl: URL } },
  ]);
  expect((await verifyHistory(db)).problems).toEqual([]);
});

test("the newest change counts, and the history begins with it", async () => {
  const admin = await makeAdmin();
  await setUrl(admin, URL);
  await setUrl(admin, null);
  expect(await storedSettings(db)).toEqual(NO_SETTINGS);
  expect((await settingsHistory(db, admin)).map(({ settings }) => settings?.timestampUrl)).toEqual([null, URL]);
});

test("changing a stored setting directly is noticed", async () => {
  await setUrl(await makeAdmin(), URL);
  await ownerPool.query(`BEGIN; ALTER TABLE history_entries DISABLE TRIGGER USER;
    UPDATE history_entries SET snapshot = jsonb_set(snapshot, '{settings,timestampUrl}', '"http://evil.test"')
      WHERE action = 'change_settings';
    ALTER TABLE history_entries ENABLE TRIGGER USER; COMMIT`);
  expect((await verifyHistory(db)).problems).toContain("Entry 2 was changed after it was written.");
});

test("two changes at the same moment both survive", async () => {
  const [first, second] = [await makeAdmin(), await makeAdmin()];
  await Promise.all([
    setUrl(first, URL),
    changeSettings(db, second, (current) => ({ ...current, certificates: ["PEM"] })),
  ]);
  expect(await storedSettings(db)).toEqual({ ...NO_SETTINGS, timestampUrl: URL, certificates: ["PEM"] });
});

test("a change without an effect adds no entry", async () => {
  const admin = await makeAdmin();
  await setUrl(admin, null);
  await setUrl(admin, URL);
  await setUrl(admin, URL);
  expect(await settingsEntries()).toHaveLength(1);
});

test("only admins change settings", async () => {
  for (const role of ["viewer", "model_owner", "approver"] as const) {
    await expect(setUrl(await makeUser(role), URL)).rejects.toThrow(PermissionDenied);
  }
  for (const role of ["viewer", "model_owner"] as const) {
    await expect(settingsHistory(db, await makeUser(role))).rejects.toThrow(PermissionDenied);
  }
  expect(await settingsHistory(db, await makeUser("approver"))).toEqual([]);
  expect(await settingsEntries()).toEqual([]);
});

test("someone who is no longer an admin cannot finish a change", async () => {
  const [first, second] = [await makeAdmin(), await makeAdmin()];
  await updateUser(db, first, second.id, { role: "viewer", isActive: true });
  await expect(setUrl(second, URL)).rejects.toThrow(PermissionDenied);
  await updateUser(db, first, second.id, { role: "admin", isActive: false });
  await expect(setUrl(second, URL)).rejects.toThrow(PermissionDenied);
});

test("a change by someone who was not an admin is reported", async () => {
  const forge = (actor: Actor | null) =>
    db.transaction((tx) => record(tx, { action: "change_settings", actorId: actor?.id, snapshot: { settings: NO_SETTINGS } }));
  await forge(await makeUser("approver"));
  await forge(null);
  expect((await verifyHistory(db)).problems).toEqual([
    "Entry 1 changed the settings, but not by someone who was an admin at that time.",
    "Entry 2 changed the settings, but not by someone who was an admin at that time.",
  ]);
});

test("a change by an admin who later got another role is not reported", async () => {
  const [first, second] = [await makeAdmin(), await makeAdmin()];
  await setUrl(second, URL);
  await updateUser(db, first, second.id, { role: "viewer", isActive: true });
  expect((await verifyHistory(db)).problems).toEqual([]);
});

test("saving does not wait for a running vulnerability check", async () => {
  const admin = await makeAdmin();
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(4207002)`);
    await setUrl(admin, URL);
  });
  expect((await storedSettings(db)).timestampUrl).toBe(URL);
});

test("other entries still need a subject", async () => {
  await makeDraft(await makeUser("model_owner"));
  expect(await failureCode(db.transaction((tx) => record(tx, { action: "edit" })))).toBe("23514");
});

test.each([
  ["nothing", null],
  ["another shape", { settings: { timestampUrl: 5 } }],
  ["no address", { settings: { ...NO_SETTINGS, timestampUrl: "x" } }],
  ["an address of another kind", { settings: { ...NO_SETTINGS, timestampUrl: "ftp://timestamp.example.test" } }],
  ["no date", { settings: { ...NO_SETTINGS, trustedSigners: [{ fingerprint: "a", signer: "b", issuer: "c", expires: "d" }] } }],
])("settings that someone damaged are reported, and trust nobody: %s", async (_name, snapshot) => {
  const admin = await makeAdmin();
  await db.transaction((tx) => record(tx, { action: "change_settings", actorId: admin.id, snapshot: snapshot as never }));
  const nobody = { timestampUrl: null, trustedSigners: [], certificates: [] };
  expect(await storedSettings(db)).toEqual(nobody);
  expect(await settingsHistory(db, admin)).toMatchObject([{ settings: null }]);
  expect((await verifyHistory(db)).problems).toEqual(["Entry 2 contains settings that cannot be read."]);
  await setUrl(admin, URL);
  expect((await storedSettings(db)).timestampUrl).toBe(URL);
});

test("a certificate that nobody can read is reported, although the entry itself fits", async () => {
  const admin = await makeAdmin();
  const { pem } = await createCa();
  await changeSettings(db, admin, (current) => ({ ...current, certificates: [pem] }));
  expect((await verifyHistory(db)).problems).toEqual([]);
  await changeSettings(db, admin, (current) => ({ ...current, certificates: [pem, "nonsense"] }));
  expect((await verifyHistory(db)).problems).toEqual(["Entry 3 contains a certificate that cannot be read."]);
});

test("only the latest changes are listed", async () => {
  const admin = await makeAdmin();
  for (let number = 0; number <= SETTINGS_HISTORY_LIMIT; number += 1) await setUrl(admin, `${URL}/${number}`);
  const rows = await settingsHistory(db, admin);
  expect(rows).toHaveLength(SETTINGS_HISTORY_LIMIT);
  expect(rows[0].settings?.timestampUrl).toBe(`${URL}/${SETTINGS_HISTORY_LIMIT}`);
});
