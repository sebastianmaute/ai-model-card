import { and, asc, eq, isNull } from "drizzle-orm";
import { findingEvents, findings, historyEntries } from "@/db/schema";
import type { Actor } from "@/domain/lifecycle";
import type { Component } from "@/domain/vulnerabilities/component";
import { osvSource } from "@/sources/osv";
import { saveComponents } from "@/services/components";
import { getVersion } from "@/services/registry";
import { checkVulnerabilities, type CheckResult } from "@/services/vulnerability-check";
import { startServer } from "../local-server";
import { addressesOf, osvData, osvService, type OsvData } from "../osv-service";
import { db, makeDraft, makeUser } from "./helpers";

export const python = (name: string, version = "1.0"): Component => ({
  type: "pypi",
  name,
  version,
  release: null,
  sourceName: null,
  sourceVersion: null,
  isInternal: false,
});
export const debian = (name: string, release: string | null = "debian-12"): Component => ({
  ...python(name),
  type: "deb",
  release,
  sourceName: name,
  sourceVersion: "1.0",
});

export async function setComponents(actor: Actor, versionId: string, ...components: Component[]): Promise<void> {
  const { revision } = await getVersion(db, versionId);
  await saveComponents(db, actor, versionId, { components, file: null, expectedRevision: revision });
}

/** A draft that runs with these components. */
export async function makeListed(...components: Component[]): Promise<{ owner: Actor; versionId: string }> {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  await setComponents(owner, versionId, ...components);
  return { owner, versionId };
}

/** `data` can be changed between checks. "torch" 1.0 and "numpy" 1.0 are short for the usual packages. */
export async function startOsv(vulnerable: Record<string, string[]> = {}, over: Partial<OsvData> = {}) {
  const data = osvData({ ...over, packages: packagesOf(vulnerable) });
  const { url, requests } = await startServer(osvService(data));
  const source = osvSource(addressesOf(url), [0, 0]);
  return {
    data,
    url,
    requests,
    source,
    report: (next: Record<string, string[]>) => {
      data.packages = packagesOf(next);
    },
    check: (now?: Date): Promise<CheckResult> => checkVulnerabilities(db, source, { privatePackages: [] }, now),
  };
}
const packagesOf = (vulnerable: Record<string, string[]>) =>
  Object.fromEntries(Object.entries(vulnerable).map(([name, ids]) => [`PyPI ${name} 1.0`, ids]));

/** Advisories with this severity, which OSV writes in capitals. */
export const rated = (severity: string, ...ids: string[]) =>
  Object.fromEntries(ids.map((id) => [id, { database_specific: { severity } }]));

export const findingsOf = (versionId: string) =>
  db
    .select()
    .from(findings)
    .where(and(eq(findings.versionId, versionId), isNull(findings.mergedInto)))
    .orderBy(asc(findings.componentName), asc(findings.vulnerabilityId), asc(findings.id));
export const statusesOf = async (versionId: string) =>
  (await findingsOf(versionId)).map(({ vulnerabilityId, status }) => `${vulnerabilityId} ${status}`);
export const checksOf = (versionId: string) =>
  db
    .select()
    .from(historyEntries)
    .where(and(eq(historyEntries.versionId, versionId), eq(historyEntries.action, "check_vulnerabilities")))
    .orderBy(asc(historyEntries.seq));

/** Writes an event past the services. */
export async function addEvent(
  findingId: string,
  actor: Actor,
  kind: "affected" | "not_affected" | "fixed" | "confirm" | "refuse",
  at = new Date(),
): Promise<void> {
  const isDecision = kind === "confirm" || kind === "refuse";
  await db.insert(findingEvents).values({
    findingId,
    kind: isDecision ? kind : "answer",
    answer: isDecision ? null : kind,
    reason: "Test",
    actorId: actor.id,
    at,
    severity: "high",
    isExploited: false,
  });
}
