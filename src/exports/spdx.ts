import { randomUUID } from "node:crypto";
import { SECTIONS } from "@/domain/card";
import { parseDatasets } from "@/domain/details";
import { addressOf } from "@/sbom/package-url";
import type { ExportData } from "./data";
import { factsOfExport } from "./facts";
import { isSpdxExpression } from "./license";

const SPEC_VERSION = "3.0.1";
const CREATION_INFO = "_:creationInfo";
const NO_ASSERTION_LICENSE = `https://spdx.org/rdf/${SPEC_VERSION}/terms/ExpandedLicensing/NoAssertionLicense`;

type Element = Readonly<{ type: string; spdxId: string; creationInfo: string } & Record<string, unknown>>;
type NewElement = (type: string, name: string, fields: Record<string, unknown>) => Element;

/** SPDX times have no fractions of a second. */
const spdxTime = (iso: string): string => iso.replace(/\.\d+Z$/, "Z");

function elementFactory(): NewElement {
  const document = `urn:uuid:${randomUUID()}`;
  return (type, name, fields) => ({ type, spdxId: `${document}#${name}`, creationInfo: CREATION_INFO, ...fields });
}

function modelPackage(data: ExportData, supplier: Element, element: NewElement): Element {
  const { card, details } = data;
  const optional = {
    software_downloadLocation: details.downloadUrl,
    // Approval is the moment this version is released for use.
    releaseTime: data.approvedAt && spdxTime(data.approvedAt),
    validUntilTime: data.expiresOn && `${data.expiresOn}T23:59:59Z`,
    ai_informationAboutApplication: card.purpose,
    ai_informationAboutTraining: card.trainingData,
    ai_limitation: card.limitations,
  };
  return element("ai_AIPackage", "model", {
    name: data.model,
    software_packageVersion: data.version,
    software_primaryPurpose: "model",
    suppliedBy: supplier.spdxId,
    ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value)),
    ...(details.sha256 && { verifiedUsing: [{ type: "Hash", algorithm: "sha256", hashValue: details.sha256 }] }),
  });
}

function declaredLicense(license: string, element: NewElement): Element[] {
  if (!license) return [];
  return isSpdxExpression(license)
    ? [element("simplelicensing_LicenseExpression", "license", { simplelicensing_licenseExpression: license })]
    : [element("simplelicensing_SimpleLicensingText", "license", { simplelicensing_licenseText: license })];
}

/** What SPDX has no field for: the approval, and the remaining sections of the card. */
function annotations(data: ExportData, subject: string, element: NewElement): Element[] {
  const approval = [
    `Status: ${data.status}`,
    ...factsOfExport(data)
      .filter(([label]) => label !== "Status")
      .map(([label, value]) => `${label}: ${value}`),
  ];
  const sections = SECTIONS.filter(({ key }) => data.card[key].trim());
  return [
    element("Annotation", "approval", { annotationType: "review", subject, statement: approval.join("\n") }),
    ...sections.map(({ key, title }) =>
      element("Annotation", `card-${key}`, {
        annotationType: "other",
        subject,
        statement: `${title}\n\n${data.card[key]}`,
      }),
    ),
  ];
}

/** An SPDX 3.0 document with the AI profile that describes one model version. */
export function toSpdx(data: ExportData): string {
  const { details } = data;
  const element = elementFactory();
  const agent = element("SoftwareAgent", "registry", { name: "Model Card Registry" });
  const supplier = data.provider
    ? element("Organization", "supplier", { name: data.provider })
    : element("Person", "supplier", { name: data.owner });
  const model = modelPackage(data, supplier, element);
  const license = declaredLicense(details.license, element);
  const datasets = parseDatasets(details.datasets).map(({ name, url }, index) =>
    element("dataset_DatasetPackage", `dataset-${index + 1}`, {
      name,
      dataset_datasetType: ["noAssertion"],
      ...(url && { software_downloadLocation: url }),
    }),
  );
  const baseModel = details.baseModel
    ? [element("software_Package", "base-model", { name: details.baseModel, software_primaryPurpose: "model" })]
    : [];
  const components = data.components.map((component, index) => {
    const address = addressOf(component);
    return element("software_Package", `component-${index + 1}`, {
      name: component.name,
      ...(component.version && { software_packageVersion: component.version }),
      ...(address && { software_packageUrl: address }),
      ...(component.isInternal && { comment: "Internal package. Do not send its name to outside services." }),
    });
  });
  const relation = (relationshipType: string, to: readonly string[]) =>
    to.length === 0 ? [] : [element("Relationship", relationshipType, { relationshipType, from: model.spdxId, to })];
  const idsOf = (elements: readonly Element[]) => elements.map(({ spdxId }) => spdxId);

  const elements = [
    agent,
    supplier,
    model,
    ...license,
    ...datasets,
    ...baseModel,
    ...components,
    ...relation("hasDeclaredLicense", license.length > 0 ? idsOf(license) : [NO_ASSERTION_LICENSE]),
    // The registry records what is declared, and does not analyse licences itself.
    ...relation("hasConcludedLicense", [NO_ASSERTION_LICENSE]),
    ...relation("trainedOn", idsOf(datasets)),
    ...relation("descendantOf", idsOf(baseModel)),
    ...relation("dependsOn", idsOf(components)),
    ...annotations(data, model.spdxId, element),
  ];
  const meetsAiProfile = Boolean(data.approvedAt && details.downloadUrl);
  const document = element("SpdxDocument", "document", {
    name: `${data.model} ${data.version}`,
    profileConformance: ["core", "simpleLicensing", ...(meetsAiProfile ? ["ai"] : [])],
    rootElement: [model.spdxId],
    element: idsOf(elements),
  });
  const creationInfo = {
    type: "CreationInfo",
    "@id": CREATION_INFO,
    specVersion: SPEC_VERSION,
    created: spdxTime(data.exportedAt),
    createdBy: [agent.spdxId],
  };
  const context = `https://spdx.org/rdf/${SPEC_VERSION}/spdx-context.jsonld`;
  return JSON.stringify({ "@context": context, "@graph": [creationInfo, document, ...elements] }, null, 2);
}
