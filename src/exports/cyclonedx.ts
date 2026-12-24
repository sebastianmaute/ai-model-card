import { randomUUID } from "node:crypto";
import { parseDatasets } from "@/domain/details";
import { INTERNAL_PROPERTY, componentKey } from "@/domain/vulnerabilities/component";
import type { Answer, FindingStatus } from "@/domain/vulnerabilities/finding";
import { ANSWER_LABELS } from "@/lib/labels";
import { addressOf } from "@/sbom/package-url";
import type { FindingDetail } from "@/services/finding-queries";
import type { ExportData } from "./data";
import { currentFindings, noticesOf } from "./findings";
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

function modelComponent(data: ExportData) {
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
      // An empty list of vulnerabilities alone would look like good news.
      vulnerabilities: noticesOf(data).join("; "),
    }),
  };
}

const packagesOf = ({ components }: ExportData) =>
  components.map((component) => {
    const address = addressOf(component);
    return {
      type: "library",
      "bom-ref": componentKey(component),
      name: component.name,
      ...(component.version && { version: component.version }),
      ...(address && { purl: address }),
      ...(component.isInternal && { properties: [{ name: INTERNAL_PROPERTY, value: "true" }] }),
    };
  });

const STATES: Readonly<Record<Answer, string>> = {
  affected: "exploitable",
  not_affected: "not_affected",
  fixed: "resolved",
};
const isAnswer = (status: FindingStatus): status is Answer => Object.hasOwn(STATES, status);

/** Only valid answers count. Others must not look like an all-clear to a program that reads this. */
function analysisOf({ state, answer }: FindingDetail) {
  if (isAnswer(state.status)) return { state: STATES[state.status], ...(answer?.reason && { detail: answer.reason }) };
  if (state.status !== "waiting" || !answer) return { state: "in_triage" };
  return {
    state: "in_triage",
    detail: `The answer "${ANSWER_LABELS[answer.answer]}" has not been confirmed yet: ${answer.reason}`,
  };
}

const vulnerabilitiesOf = (data: ExportData) =>
  currentFindings(data).map((finding) => ({
    "bom-ref": finding.id,
    ...(finding.vulnerabilityId && { id: finding.vulnerabilityId }),
    ...((finding.source || finding.url) && {
      source: { ...(finding.source && { name: finding.source }), ...(finding.url && { url: finding.url }) },
    }),
    ...(finding.aliases.length > 0 && { references: finding.aliases.map((id) => ({ id, source: {} })) }),
    ratings: [{ severity: finding.severity }],
    description: finding.title,
    ...(finding.description && { detail: finding.description }),
    ...(finding.fixedIn.length > 0 && { recommendation: `Fixed in ${finding.fixedIn.join(", ")}` }),
    analysis: analysisOf(finding),
    affects: [{ ref: finding.componentKey ?? data.id }],
    properties: properties({
      exploited: finding.isExploited ? "true" : null,
      maliciousPackage: finding.isMalicious ? "true" : null,
      changedSinceAnswer: finding.state.hasChanged ? "true" : null,
    }),
  }));

/** A CycloneDX 1.6 bill of materials that describes one model version. */
export function toCycloneDx(data: ExportData): string {
  const components = packagesOf(data);
  const vulnerabilities = vulnerabilitiesOf(data);
  const bom = {
    $schema: "http://cyclonedx.org/schema/bom-1.6.schema.json",
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: { timestamp: data.exportedAt, component: modelComponent(data) },
    ...(components.length > 0 && {
      components,
      dependencies: [{ ref: data.id, dependsOn: components.map((component) => component["bom-ref"]) }],
    }),
    ...(vulnerabilities.length > 0 && { vulnerabilities }),
  };
  return JSON.stringify(bom, null, 2);
}
