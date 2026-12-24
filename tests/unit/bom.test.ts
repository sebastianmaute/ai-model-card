import { readFileSync } from "node:fs";
import Ajv from "ajv";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { expect, test } from "vitest";
import { emptyCard } from "@/domain/card";
import { emptyDetails } from "@/domain/details";
import { toCycloneDx } from "@/exports/cyclonedx";
import { exportData } from "@/exports/data";
import { toSpdx } from "@/exports/spdx";
import type { VersionDetail } from "@/services/registry";
import { sampleVersion } from "./export-samples";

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
  const data = exportData(version, today, NOW);
  const cyclonedx = checkCycloneDx(JSON.parse(toCycloneDx(data)));
  expect(checkCycloneDx.errors ?? []).toEqual([]);
  expect(cyclonedx).toBe(true);
  const spdx = checkSpdx(JSON.parse(toSpdx(data)));
  expect(checkSpdx.errors?.slice(0, 5) ?? []).toEqual([]);
  expect(spdx).toBe(true);
});

test("exports contain the details", () => {
  const data = exportData(full, "2027-02-01", NOW);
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
  const data = exportData(full, "2028-02-01", NOW);
  const status = JSON.parse(toCycloneDx(data)).metadata.component.properties.find(
    (property: { name: string }) => property.name === "model-card-registry:status",
  );
  expect(status.value).toBe("expired");
  expect(toSpdx(data)).toContain("Status: expired");
});

const conformance = (version: VersionDetail) =>
  JSON.parse(toSpdx(exportData(version, "2027-02-01", NOW)))["@graph"].find(
    (element: { type: string }) => element.type === "SpdxDocument",
  ).profileConformance;

test("conformity with the AI profile is only claimed when its required fields are known", () => {
  // The profile requires a release time and a download address.
  expect(conformance(full)).toContain("ai");
  expect(conformance(sampleVersion({ details: { ...details, downloadUrl: "" } }))).not.toContain("ai");
  expect(conformance(sampleVersion({ ...noApproval, status: "draft", details }))).not.toContain("ai");
});

test("SPDX elements are unique and every reference exists", () => {
  const graph: Record<string, unknown>[] = JSON.parse(toSpdx(exportData(full, "2027-02-01", NOW)))["@graph"];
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
