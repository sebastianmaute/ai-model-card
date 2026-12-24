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
