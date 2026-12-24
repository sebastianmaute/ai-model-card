import { ValidationFailed } from "@/domain/errors";
import { shortText } from "@/domain/plain-text";
import {
  MAX_COMPONENTS,
  MAX_NAME_LENGTH,
  withoutDuplicates,
  type Component,
} from "@/domain/vulnerabilities/component";
import { isCycloneDxFromSyft, readCycloneDx } from "./cyclonedx";
import { fieldsOf, type Fields } from "@/lib/json-fields";
import { componentOf, type Entry, type Ignored } from "./package-url";
import { isSpdxFromSyft, readSpdx } from "./spdx";

export const MAX_FILE_BYTES = 5_000_000;

export type SbomContent = Readonly<{ components: readonly Component[]; ignored: readonly Ignored[] }>;

const refuse = (message: string): never => {
  throw new ValidationFailed({ file: message }, message);
};

/** Some Windows programs write UTF-16. The first bytes tell. */
function decode(bytes: Uint8Array): string {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
}

function parse(bytes: Uint8Array): Fields {
  if (bytes.length > MAX_FILE_BYTES) refuse("This file is larger than 5 MB.");
  const text = decode(bytes).trimStart();
  if (text.startsWith("<")) refuse("This is an XML file. Create it as JSON instead.");
  try {
    return fieldsOf(JSON.parse(text));
  } catch {
    return refuse("This file is not JSON, or it is damaged.");
  }
}

function entriesOf(document: Fields): { entries: Entry[]; product: string | null; isFromSyft: boolean } {
  if (document.bomFormat === "CycloneDX") {
    if (!Array.isArray(document.components)) refuse("This CycloneDX file lists no components.");
    return { entries: readCycloneDx(document), product: null, isFromSyft: isCycloneDxFromSyft(document) };
  }
  if (typeof document.spdxVersion === "string" && document.spdxVersion.startsWith("SPDX-2.")) {
    if (!Array.isArray(document.packages)) refuse("This SPDX file lists no packages.");
    return { ...readSpdx(document), isFromSyft: isSpdxFromSyft(document) };
  }
  if (Array.isArray(document["@graph"])) {
    refuse("SPDX 3 files cannot be read. Create an SPDX 2.3 or CycloneDX file instead.");
  }
  return refuse("This is neither a CycloneDX nor an SPDX file.");
}

/** Reads the software list of a model from a file that anyone may have written. */
export function readSbom(bytes: Uint8Array, publicMirrors: readonly string[]): SbomContent {
  const { entries, product, isFromSyft } = entriesOf(parse(bytes));
  const results = entries.map((entry) => ({ entry, result: componentOf(entry, { isFromSyft, publicMirrors }) }));
  const components = withoutDuplicates(results.flatMap(({ result }) => (typeof result === "string" ? [] : result)));
  if (components.length > MAX_COMPONENTS) refuse("This file lists more than 5,000 packages.");
  const named = (name: string, reason: string): Ignored => ({
    name: shortText(name, MAX_NAME_LENGTH) || "(no name)",
    reason,
  });
  return {
    components,
    ignored: [
      ...(product === null ? [] : [named(product, "The described product itself")]),
      ...results.flatMap(({ entry, result }) => (typeof result === "string" ? named(entry.name, result) : [])),
    ],
  };
}
