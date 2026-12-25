import { INTERNAL_PROPERTY } from "@/domain/vulnerabilities/component";
import { fieldsOf, listOf, textOf, textOrNull, type Fields } from "@/lib/json-fields";
import type { Entry } from "./package-url";

const TRIVY = "aquasecurity:trivy:";

/** Trivy states the source package in up to four properties. */
function sourceOf(component: Fields): Entry["source"] {
  const properties = new Map(
    listOf(component.properties).map((property) => {
      const { name, value } = fieldsOf(property);
      return [textOf(name), textOf(value)] as const;
    }),
  );
  const part = (name: string): string => properties.get(`${TRIVY}${name}`) ?? "";
  if (part("SrcName") === "") return null;
  const epoch = part("SrcEpoch") === "" ? "" : `${part("SrcEpoch")}:`;
  const release = part("SrcRelease") === "" ? "" : `-${part("SrcRelease")}`;
  const version = part("SrcVersion") === "" ? null : `${epoch}${part("SrcVersion")}${release}`;
  return { name: part("SrcName"), version };
}

/** Everything else is a package, also if the type is missing. */
const OTHER_TYPES = [
  "container",
  "cryptographic-asset",
  "data",
  "device",
  "device-driver",
  "file",
  "firmware",
  "machine-learning-model",
  "operating-system",
  "platform",
];

/** Trivy lists files such as "requirements.txt" as applications, and their packages separately. */
function isPackage(component: Fields): boolean {
  const type = textOf(component.type);
  const isTrivyFile = listOf(component.properties).some((property) => textOf(fieldsOf(property).name) === `${TRIVY}Class`);
  return !OTHER_TYPES.includes(type) && !(type === "application" && isTrivyFile);
}

const isInternal = (component: Fields): boolean =>
  listOf(component.properties)
    .map(fieldsOf)
    .some(({ name, value }) => name === INTERNAL_PROPERTY && value === "true");

const placesOf = (component: Fields): string[] =>
  listOf(component.externalReferences)
    .map(fieldsOf)
    .filter(({ type }) => type === "distribution" || type === "vcs")
    .map(({ url }) => textOf(url));

/** The product that the file is about. */
export const productOf = (document: Fields): string | null =>
  textOf(fieldsOf(fieldsOf(document.metadata).component).name) || null;

/** All components, also nested ones and those inside the described product. */
export function readCycloneDx(document: Fields): Entry[] {
  const entries: Entry[] = [];
  // A list instead of recursion, because files can be nested deeper than the call stack allows.
  const product = fieldsOf(fieldsOf(document.metadata).component);
  const waiting = [...listOf(document.components), ...listOf(product.components)].reverse();
  while (waiting.length > 0) {
    const component = fieldsOf(waiting.pop());
    const nested = listOf(component.components);
    entries.push({
      name: textOf(component.name),
      group: textOf(component.group),
      version: textOf(component.version),
      address: textOrNull(component.purl),
      source: sourceOf(component),
      places: placesOf(component),
      isPackage: isPackage(component),
      isInternal: isInternal(component),
    });
    for (let i = nested.length - 1; i >= 0; i -= 1) waiting.push(nested[i]);
  }
  return entries;
}

/** False if other tools changed the file, because they may have added packages of their own. */
export function isCycloneDxFromSyft(document: Fields): boolean {
  const { tools } = fieldsOf(document.metadata);
  const list = Array.isArray(tools) ? tools : listOf(fieldsOf(tools).components);
  return list.length > 0 && list.every((tool) => textOf(fieldsOf(tool).name).toLowerCase() === "syft");
}
