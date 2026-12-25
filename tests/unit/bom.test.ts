import { readFileSync } from "node:fs";
import Ajv from "ajv";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { expect, test } from "vitest";
import { emptyCard } from "@/domain/card";
import { emptyDetails } from "@/domain/details";
import { toCycloneDx } from "@/exports/cyclonedx";
import { toSpdx } from "@/exports/spdx";
import type { VersionDetail } from "@/services/registry";
import { componentKey, type Component } from "@/domain/vulnerabilities/component";
import { COMPONENT, answered, dataOf, sampleFinding, sampleVersion, vulnerabilityData } from "./export-samples";

const NOW = new Date("2027-02-01T12:00:00Z");
const readSchema = (name: string) => JSON.parse(readFileSync(`tests/schemas/${name}.json`, "utf8"));

const draft7 = new Ajv({ strict: false, allErrors: true });
addFormats(draft7);
// The schema also uses formats for international text, which ajv does not know.
for (const format of ["idn-email", "iri-reference"]) draft7.addFormat(format, true);
draft7.addSchema(readSchema("cyclonedx-jsf"));
draft7.addSchema(readSchema("cyclonedx-licenses"));
const checkCycloneDx = draft7.compile(readSchema("cyclonedx-1.6"));
const checkSpdx = new Ajv2020({ strict: false }).compile(readSchema("spdx-3.0.1"));

const details = {
  license: "Apache-2.0 OR MIT",
  baseModel: "Llama 3",
  datasets: "Mail 2025 https://x.test/d\nTickets",
  downloadUrl: "https://x.test/model.bin",
  sha256: "ab".repeat(32),
  logLocation: "https://logs.x.test/mail",
  logRetentionMonths: 12,
};
const full = sampleVersion({ details });
const inHouse = { ...full.model, origin: "in_house", provider: null } as const;
const noApproval = { approverId: null, approverName: null, approvedAt: null, expiresOn: null, conditions: null };

const samples: [string, VersionDetail, string][] = [
  ["full third-party version", full, "2027-02-01"],
  ["expired version", full, "2028-02-01"],
  ["empty draft", sampleVersion({ ...noApproval, status: "draft", card: emptyCard, details: emptyDetails, model: inHouse }), "2027-02-01"],
  ["free-text licence", sampleVersion({ details: { ...details, license: "Only for internal use" } }), "2027-02-01"],
];

test.each(samples)("both exports are valid: %s", (_name, version, today) => {
  const data = dataOf(version, today, NOW);
  const cyclonedx = checkCycloneDx(JSON.parse(toCycloneDx(data)));
  expect(checkCycloneDx.errors ?? []).toEqual([]);
  expect(cyclonedx).toBe(true);
  const spdx = checkSpdx(JSON.parse(toSpdx(data)));
  expect(checkSpdx.errors?.slice(0, 5) ?? []).toEqual([]);
  expect(spdx).toBe(true);
});

test("exports contain the details", () => {
  const data = dataOf(full, "2027-02-01", NOW);
  for (const text of [toCycloneDx(data), toSpdx(data)])
    for (const part of [
      "Mail sorter",
      "Acme",
      "Apache-2.0 OR MIT",
      "Llama 3",
      "Mail 2025",
      "https://x.test/d",
      "Tickets",
      "https://x.test/model.bin",
      details.sha256,
      "https://logs.x.test/mail",
      "internal data only",
      "approved",
      "2027-12-31",
      "Anton Approver",
      full.card.limitations,
      full.card.risks,
    ])
      expect(text, part).toContain(part);
});

test("an expired version is not called approved", () => {
  const data = dataOf(full, "2028-02-01", NOW);
  const status = JSON.parse(toCycloneDx(data)).metadata.component.properties.find(
    (property: { name: string }) => property.name === "model-card-registry:status",
  );
  expect(status.value).toBe("expired");
  expect(toSpdx(data)).toContain("Status: expired");
});

const conformance = (version: VersionDetail) =>
  JSON.parse(toSpdx(dataOf(version, "2027-02-01", NOW)))["@graph"].find(
    (element: { type: string }) => element.type === "SpdxDocument",
  ).profileConformance;

test("conformity with the AI profile is only claimed when its required fields are known", () => {
  // The profile requires a release time and a download address.
  expect(conformance(full)).toContain("ai");
  expect(conformance(sampleVersion({ details: { ...details, downloadUrl: "" } }))).not.toContain("ai");
  expect(conformance(sampleVersion({ ...noApproval, status: "draft", details }))).not.toContain("ai");
});

test("SPDX elements are unique and every reference exists", () => {
  const graph: Record<string, unknown>[] = JSON.parse(toSpdx(dataOf(full, "2027-02-01", NOW)))["@graph"];
  const ids = graph.map((element) => element.spdxId ?? element["@id"]);
  expect(new Set(ids).size).toBe(ids.length);
  const references = graph.flatMap((element) =>
    ["from", "to", "subject", "suppliedBy", "rootElement", "element", "createdBy", "creationInfo"].flatMap(
      (key) => (element[key] ?? []) as string | string[],
    ),
  );
  for (const reference of references)
    if (!reference.startsWith("https://spdx.org/") && !reference.startsWith("expandedlicensing_"))
      expect(ids).toContain(reference);
});

const openssl: Component = {
  ...COMPONENT,
  type: "deb",
  name: "libssl3",
  version: "3.0.11-1~deb12u2",
  release: "debian-12",
  sourceName: "openssl",
  sourceVersion: "3.0.11-1~deb12u2",
};
const many = Array.from({ length: 5_000 }, (_, i) => ({ ...COMPONENT, name: `package-${i}` }));
const manual = sampleFinding({
  id: "5d1e7a10-0c55-4f0e-9d7c-222222222222",
  kind: "manual",
  componentKey: null,
  componentName: null,
  componentVersion: null,
  vulnerabilityId: null,
  aliases: [],
  fixedIn: [],
  url: "",
  source: null,
  title: "Repeats secrets",
  description: "If asked twice",
  reporterName: "Vera",
});
const about = (components: readonly Component[], ...findings: ReturnType<typeof sampleFinding>[]) =>
  dataOf(full, "2027-02-01", NOW, vulnerabilityData(components, findings, NOW));

const lists: [string, ReturnType<typeof about>][] = [
  ["list without findings", about([COMPONENT, openssl])],
  ["component without version, and of an odd kind", about([{ ...COMPONENT, version: "" }, { ...COMPONENT, type: "x y", name: "a/b" }])],
  ["unanswered", about([COMPONENT], sampleFinding({ severity: "unknown", isExploited: true, isMalicious: true }))],
  ["affected", about([COMPONENT], sampleFinding(answered("affected")))],
  ["not affected", about([COMPONENT], sampleFinding(answered("not_affected")))],
  ["fixed", about([COMPONENT], sampleFinding(answered("fixed")))],
  ["added by hand", about([], manual)],
  ["internal package", about([{ ...COMPONENT, isInternal: true }])],
  ["5,000 components", about(many)],
];

test.each(lists)("both exports with components are valid: %s", (_name, data) => {
  checkCycloneDx(JSON.parse(toCycloneDx(data)));
  expect(checkCycloneDx.errors?.slice(0, 5) ?? []).toEqual([]);
  checkSpdx(JSON.parse(toSpdx(data)));
  expect(checkSpdx.errors?.slice(0, 5) ?? []).toEqual([]);
}, 60_000);

test("CycloneDX connects the model, its components and their vulnerabilities", () => {
  const bom = JSON.parse(toCycloneDx(about([COMPONENT, openssl], sampleFinding(answered("affected")), manual)));
  expect(bom.components).toEqual([
    { type: "library", "bom-ref": componentKey(COMPONENT), name: "torch", version: "2.5.0", purl: "pkg:pypi/torch@2.5.0" },
    expect.objectContaining({ name: "libssl3", purl: expect.stringMatching(/^pkg:deb\/debian\/libssl3@.*distro=debian-12/) }),
  ]);
  const model = bom.metadata.component["bom-ref"];
  expect(bom.dependencies).toEqual([{ ref: model, dependsOn: [componentKey(COMPONENT), componentKey(openssl)] }]);
  const [known, own] = bom.vulnerabilities;
  expect(known).toMatchObject({
    id: "CVE-2026-1001",
    source: { name: "OSV", url: "https://osv.dev/vulnerability/GHSA-abcd-efgh" },
    ratings: [{ severity: "high" }],
    description: "Runs code from files",
    recommendation: "Fixed in 2.6.0",
    affects: [{ ref: componentKey(COMPONENT) }],
    analysis: { state: "exploitable", detail: "Only our own files are loaded" },
  });
  expect(own).toMatchObject({ description: "Repeats secrets", detail: "If asked twice", affects: [{ ref: model }], analysis: { state: "in_triage" } });
});

test("only valid answers appear as such in CycloneDX", () => {
  const stateFor = (over: Parameters<typeof sampleFinding>[0]) =>
    JSON.parse(toCycloneDx(about([COMPONENT], sampleFinding(over)))).vulnerabilities?.[0].analysis;
  expect(stateFor(answered("not_affected"))).toEqual({ state: "not_affected", detail: "Only our own files are loaded" });
  expect(stateFor(answered("fixed"))).toMatchObject({ state: "resolved" });
  for (const answer of ["not_affected", "fixed"] as const) {
    const { state, detail } = stateFor(answered(answer, "waiting"));
    expect(state).toBe("in_triage");
    expect(detail).toContain("has not been confirmed yet");
  }
  // Refused.
  expect(stateFor(answered("fixed", "open"))).toEqual({ state: "in_triage" });
  expect(stateFor({ state: { status: "gone", needsAnswer: false, hasChanged: false, latestAnswerId: null } })).toBeUndefined();
});

test("CycloneDX says whether the vulnerabilities were checked", () => {
  const noticeIn = (data: ReturnType<typeof about>) =>
    JSON.parse(toCycloneDx(data)).metadata.component.properties.find(
      ({ name }: { name: string }) => name === "model-card-registry:vulnerabilities",
    ).value;
  expect(noticeIn(about([]))).toBe("No components listed, so vulnerabilities are not checked");
  expect(noticeIn(about([COMPONENT]))).toContain("No known vulnerabilities according to OSV");
});

test("SPDX lists the components as dependencies", () => {
  const graph: Record<string, unknown>[] = JSON.parse(toSpdx(about([COMPONENT, openssl], sampleFinding())))["@graph"];
  const dependsOn = graph.find(({ relationshipType }) => relationshipType === "dependsOn")!;
  const names = (dependsOn.to as string[]).map((id) => graph.find(({ spdxId }) => spdxId === id)?.name);
  expect(names).toEqual(["torch", "libssl3"]);
  expect(graph).toContainEqual(expect.objectContaining({ name: "torch", software_packageUrl: "pkg:pypi/torch@2.5.0" }));
});

test("internal packages are marked, so that nobody sends their names elsewhere", () => {
  const data = about([COMPONENT, { ...COMPONENT, name: "our-tools", isInternal: true }]);
  const { components } = JSON.parse(toCycloneDx(data));
  expect(components[0].properties).toBeUndefined();
  expect(components[1].properties).toEqual([{ name: "model-card-registry:internal", value: "true" }]);
  const graph: Record<string, unknown>[] = JSON.parse(toSpdx(data))["@graph"];
  const commentOf = (name: string) => graph.find((element) => element.name === name)?.comment;
  expect(commentOf("torch")).toBeUndefined();
  expect(commentOf("our-tools")).toContain("Internal package");
});
