import { fieldsOf, listOf, textOf, type Fields } from "@/lib/json-fields";
import type { Entry } from "./package-url";

const TRIVY_SOURCE = /^built package from: (\S+)(?: (\S+))?$/;

function addressOf(entry: Fields): string | null {
  const reference = listOf(entry.externalRefs)
    .map(fieldsOf)
    .find(({ referenceType }) => referenceType === "purl");
  return reference ? textOf(reference.referenceLocator) : null;
}

const OTHER_PURPOSES = ["CONTAINER", "DEVICE", "FILE", "FIRMWARE", "OPERATING-SYSTEM"];
/** Trivy lists the operating system and files such as "requirements.txt" as packages too. */
const TRIVY_OTHER = /^SPDXRef-(?:Application|OperatingSystem)-/;

const isPackage = ({ primaryPackagePurpose, SPDXID }: Fields, isFromTrivy: boolean): boolean =>
  !OTHER_PURPOSES.includes(textOf(primaryPackagePurpose)) && !(isFromTrivy && TRIVY_OTHER.test(textOf(SPDXID)));

/** False if other tools changed the file, because they may have added packages of their own. */
function isOnlyFrom(tool: string, document: Fields): boolean {
  const tools = listOf(fieldsOf(document.creationInfo).creators).map(textOf).filter((creator) => /^Tool:/i.test(creator));
  return tools.length > 0 && tools.every((creator) => new RegExp(`^Tool: ${tool}\\b`, "i").test(creator));
}

function entryOf(entry: Fields, isFromTrivy: boolean): Entry {
  const [, name, version = null] = TRIVY_SOURCE.exec(textOf(entry.sourceInfo)) ?? [];
  return {
    name: textOf(entry.name),
    version: textOf(entry.versionInfo),
    address: addressOf(entry),
    source: name ? { name, version } : null,
    // "NOASSERTION" and "NONE" are not addresses and say nothing.
    places: [textOf(entry.downloadLocation)],
    isPackage: isPackage(entry, isFromTrivy),
  };
}

/** The product that the file is about. Null if there are several, because some tools list every package there. */
function describedId(document: Fields): string | null {
  const related = listOf(document.relationships)
    .map(fieldsOf)
    .filter(({ relationshipType, spdxElementId }) => {
      return relationshipType === "DESCRIBES" && spdxElementId === "SPDXRef-DOCUMENT";
    })
    .map(({ relatedSpdxElement }) => textOf(relatedSpdxElement));
  const ids = new Set([...listOf(document.documentDescribes).map(textOf), ...related]);
  return ids.size === 1 ? [...ids][0] : null;
}

export function readSpdx(document: Fields): { entries: Entry[]; product: string | null } {
  const packages = listOf(document.packages).map(fieldsOf);
  const id = describedId(document);
  const isFromTrivy = isOnlyFrom("trivy", document);
  const product = id ? packages.find(({ SPDXID }) => SPDXID === id) : undefined;
  return {
    entries: packages.filter((entry) => entry !== product).map((entry) => entryOf(entry, isFromTrivy)),
    product: product ? textOf(product.name) : null,
  };
}

export const isSpdxFromSyft = (document: Fields): boolean => isOnlyFrom("syft", document);
