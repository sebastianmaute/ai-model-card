import { findingsMark } from "@/domain/vulnerabilities/findings-mark";
import { beforeEach, expect, test, vi } from "vitest";
import {
  createModelAction,
  createVersionAction,
  saveCardAction,
  transitionAction,
} from "@/app/(app)/versions/[id]/actions";
import type { Actor, Role } from "@/domain/lifecycle";
import { getVersion } from "@/services/registry";
import { submit } from "@/services/workflow";
import { makeAccount, sessionFor } from "./auth-helpers";
import { FULL_CARD, db, makeDraft, makeUser } from "./helpers";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

beforeEach(() => {
  request.headers = new Headers();
});

async function signedIn(role: Role): Promise<Actor> {
  const email = `${role}@example.test`;
  const id = await makeAccount(role, email);
  request.headers = await sessionFor(email);
  return { id, role };
}

const approval = { action: "approve", seenFindings: findingsMark([]), expiresOn: "2999-12-31", conditions: "", expectedRevision: 2 };

async function makeSubmitted(owner: Actor): Promise<string> {
  const versionId = await makeDraft(owner);
  await submit(db, owner, versionId, { expectedRevision: 2 });
  return versionId;
}

test("direct action calls are checked", async () => {
  const versionId = await makeSubmitted(await signedIn("model_owner"));
  expect(await transitionAction(versionId, approval)).toMatchObject({ ok: false });
  expect((await getVersion(db, versionId)).status).toBe("in_review");
});

test("an eligible approver can approve", async () => {
  await signedIn("approver");
  const versionId = await makeSubmitted(await makeUser("model_owner"));
  expect(await transitionAction(versionId, approval)).toEqual({ ok: true });
  expect(await getVersion(db, versionId)).toMatchObject({ status: "approved", conditions: null });
});

test("without a session, actions refuse and explain how to keep the typed text", async () => {
  const versionId = await makeDraft(await makeUser("model_owner"));
  const ended = { ok: false, message: expect.stringContaining("Sign in again in another tab") };
  const edit = { card: { ...FULL_CARD, purpose: "Other" }, risk: "low" as const, expectedRevision: 2 };
  expect(await saveCardAction(versionId, edit)).toEqual(ended);
  expect(await transitionAction(versionId, { action: "submit", expectedRevision: 2 })).toEqual(ended);
  expect(await createVersionAction("x", "2.0")).toEqual(ended);
  expect(await createModelAction(null as never)).toEqual(ended);
  expect(await getVersion(db, versionId)).toMatchObject({ status: "draft", revision: 2, card: FULL_CARD });
});

test("action input is validated", async () => {
  const owner = await signedIn("model_owner");
  const versionId = await makeDraft(owner);
  const refused = { ok: false };
  for (const input of [
    { action: "publish", expectedRevision: 2 },
    { action: "toString", expectedRevision: 2 },
    { action: "submit" },
    { action: "submit", expectedRevision: "2" },
    { status: "approved" },
    null,
    "submit",
  ])
    expect(await transitionAction(versionId, input), JSON.stringify(input)).toMatchObject(refused);
  const edit = { card: FULL_CARD, risk: "low" as const, expectedRevision: 2 };
  expect(await saveCardAction(versionId, { ...edit, risk: "extreme" as never })).toMatchObject(refused);
  expect(await saveCardAction(versionId, { ...edit, card: { purpose: 1 } as never })).toMatchObject(refused);
  expect(await saveCardAction(versionId, null as never)).toMatchObject(refused);
  expect(await createModelAction(null as never)).toMatchObject(refused);
  expect(await getVersion(db, versionId)).toMatchObject({ status: "draft", revision: 2, card: FULL_CARD });
});

test("create actions open the new version", async () => {
  const owner = await signedIn("model_owner");
  const input = { name: "New", origin: "in_house", provider: null, ownerId: owner.id, label: "1.0", risk: "low" } as const;
  await expect(createModelAction(input)).rejects.toMatchObject({
    digest: expect.stringMatching(/NEXT_REDIRECT.*\/versions\/[0-9a-f-]{36}/),
  });
});
