import { randomUUID } from "node:crypto";
import { parseDatasets } from "@/domain/details";
import type { ExportData } from "./data";
import { isSpdxExpression } from "./license";

type Property = Readonly<{ name: string; value: string }>;

/** Facts without a field of their own in CycloneDX. */
function properties(values: Readonly<Record<string, string | number | null>>): Property[] {
  return Object.entries(values)
    .filter(([, value]) => value !== null && value !== "")
    .map(([name, value]) => ({ name: `model-card-registry:${name}`, value: String(value) }));
}

const listOf = (text: string): string[] => (text.trim() ? [text] : []);

function modelCard({ card, details }: ExportData) {
  return {
    modelParameters: {
      datasets: parseDatasets(details.datasets).map(({ name, url }) => ({
        type: "dataset",
        name,
        ...(url && { contents: { url } }),
      })),
    },
    considerations: {
      useCases: listOf(card.purpose),
      technicalLimitations: listOf(card.limitations),
      ethicalConsiderations: listOf(card.risks).map((name) => ({ name })),
    },
    properties: properties({
      outOfScope: card.outOfScope,
      trainingData: card.trainingData,
      evaluation: card.evaluation,
      contacts: card.contacts,
    }),
  };
}

function component(data: ExportData) {
  const { details } = data;
  const license = isSpdxExpression(details.license)
    ? { expression: details.license }
    : { license: { name: details.license } };
  return {
    type: "machine-learning-model",
    "bom-ref": data.id,
    name: data.model,
    version: data.version,
    ...(data.provider && { supplier: { name: data.provider } }),
    ...(details.sha256 && { hashes: [{ alg: "SHA-256", content: details.sha256 }] }),
    ...(details.license && { licenses: [license] }),
    ...(details.baseModel && {
      pedigree: { ancestors: [{ type: "machine-learning-model", name: details.baseModel }] },
    }),
    ...(details.downloadUrl && { externalReferences: [{ type: "distribution", url: details.downloadUrl }] }),
    modelCard: modelCard(data),
    properties: properties({
      status: data.status,
      conditions: data.conditions,
      approvedBy: data.approvedBy,
      approvedAt: data.approvedAt,
      expiresOn: data.expiresOn,
      risk: data.risk,
      owner: data.owner,
      origin: data.origin,
      logLocation: details.logLocation,
      logRetentionMonths: details.logRetentionMonths,
    }),
  };
}

/** A CycloneDX 1.6 bill of materials that describes one model version. */
export function toCycloneDx(data: ExportData): string {
  const bom = {
    $schema: "http://cyclonedx.org/schema/bom-1.6.schema.json",
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: { timestamp: data.exportedAt, component: component(data) },
  };
  return JSON.stringify(bom, null, 2);
}
