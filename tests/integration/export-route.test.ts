import { beforeEach, expect, test, vi } from "vitest";
import { GET } from "@/app/(app)/versions/[id]/export/[format]/route";
import { createModel, getVersion, saveCard } from "@/services/registry";
import { componentByHand } from "@/sbom/by-hand";
import { saveComponents } from "@/services/components";
import { makeAccount, sessionFor } from "./auth-helpers";
import { FULL_CARD, db, makeUser } from "./helpers";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));

vi.mock("@/lib/env", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/env")>();
  return { ...original, env: () => ({ ...original.env(), VULNERABILITY_PRIVATE_PACKAGES: ["our-*"] }) };
});

const EMAIL = "viewer@example.test";
let versionId: string;

beforeEach(async () => {
  await makeAccount("viewer", EMAIL);
  request.headers = await sessionFor(EMAIL);
  const owner = await makeUser("model_owner");
  const created = await createModel(db, owner, {
    name: 'Größe "A"/B',
    origin: "in_house",
    provider: null,
    ownerId: owner.id,
    label: "1.0",
    risk: "low",
  });
  versionId = created.versionId;
  await saveCard(db, owner, versionId, { card: FULL_CARD, risk: "low", expectedRevision: 1 });
});

const get = (format: string, id = versionId) =>
  GET(new Request("http://localhost:3000/"), { params: Promise.resolve({ id, format }) });

test.each([
  ["md", "text/markdown; charset=utf-8"],
  ["json", "application/json; charset=utf-8"],
  ["pdf", "application/pdf"],
  ["cyclonedx", "application/vnd.cyclonedx+json; version=1.6", "cdx.json"],
  ["spdx", "application/ld+json", "spdx3.json"],
])("download headers are safe: %s", async (format, type, extension = format) => {
  const response = await get(format);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe(type);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const disposition = response.headers.get("content-disposition")!;
  const plain = /^attachment; filename="([^"]*)"; filename\*=UTF-8''(\S+)$/.exec(disposition)!;
  expect(plain[1]).toMatch(/^[a-z0-9.-]+$/);
  expect(decodeURIComponent(plain[2])).toBe(`größe-a-b-1.0.${extension}`);
  expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(100);
});

test("unknown formats and versions are not found", async () => {
  const notFound = { digest: expect.stringContaining("404") };
  for (const format of ["exe", "toString", "__proto__"]) await expect(get(format)).rejects.toMatchObject(notFound);
  await expect(get("md", "abc")).rejects.toMatchObject(notFound);
});

test("without a session there is no file", async () => {
  request.headers = new Headers();
  await expect(get("md")).rejects.toMatchObject({ digest: expect.stringContaining("/login") });
});

test("packages that match a pattern for private ones are marked as internal", async () => {
  const owner = { id: (await getVersion(db, versionId)).model.ownerId, role: "model_owner" } as const;
  const components = ["our-tools", "torch"].map((name) => componentByHand({ type: "pypi", name, version: "1.0" }));
  const file = { name: "sbom.json", sha256: "a".repeat(64), uploadedAt: "2026-12-24T10:00:00.000Z" };
  await saveComponents(db, owner, versionId, { components, file, expectedRevision: 2 });
  const bom = JSON.parse(await (await get("cyclonedx")).text());
  const marks = bom.components.map(({ name, properties }: { name: string; properties?: unknown }) => [name, properties]);
  expect(marks).toEqual([
    ["our-tools", [{ name: "model-card-registry:internal", value: "true" }]],
    ["torch", undefined],
  ]);
  expect((await (await get("spdx")).text()).match(/Internal package/g)).toHaveLength(1);
});
