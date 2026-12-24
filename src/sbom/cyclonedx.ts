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

const placesOf = (component: Fields): string[] =>
  listOf(component.externalReferences)
    .map(fieldsOf)
    .filter(({ type }) => type === "distribution")
    .map(({ url }) => textOf(url));

/** The product that the file is about. */
export const productOf = (document: Fields): string | null =>
  textOf(fieldsOf(fieldsOf(document.metadata).component).name) || null;

/** All components, also nested ones. */
export function readCycloneDx(document: Fields): Entry[] {
  const entries: Entry[] = [];
  // A list instead of recursion, because files can be nested deeper than the call stack allows.
  const waiting = [...listOf(document.components)].reverse();
  while (waiting.length > 0) {
    const component = fieldsOf(waiting.pop());
    const nested = listOf(component.components);
    entries.push({
      name: textOf(component.name),
      version: textOf(component.version),
      address: textOrNull(component.purl),
      source: sourceOf(component),
      places: placesOf(component),
      isPackage: isPackage(component),
    });
    for (let i = nested.length - 1; i >= 0; i -= 1) waiting.push(nested[i]);
  }
  return entries;
}

export function isCycloneDxFromSyft(document: Fields): boolean {
  const { tools } = fieldsOf(document.metadata);
  const list = Array.isArray(tools) ? tools : listOf(fieldsOf(tools).components);
  return list.some((tool) => textOf(fieldsOf(tool).name).toLowerCase() === "syft");
}
