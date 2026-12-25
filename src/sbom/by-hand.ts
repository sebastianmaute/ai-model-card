import { PackageURL } from "packageurl-js";
import { ValidationFailed } from "@/domain/errors";
import type { Component } from "@/domain/vulnerabilities/component";
import { ECOSYSTEMS } from "@/domain/vulnerabilities/ecosystems";
import { isExactVersion } from "@/domain/vulnerabilities/lookup";
import { isPossibleName } from "@/domain/vulnerabilities/package-names";
import { componentOf } from "./package-url";

const NAME_HINTS: Readonly<Record<string, string>> = {
  maven: "Write Maven packages as group:name.",
  composer: "Write Composer packages as vendor/name.",
};

/** As in "uvicorn[standard]", which people copy from requirements.txt. */
const EXTRAS = /^([^[\]]+)\[[^[\]]*\]$/;

/** Creates the same component as a file with this package would. */
export function componentByHand(input: Readonly<{ type: string; name: string; version: string }>): Component {
  const { type } = input;
  const [name, version] = [input.name.trim(), input.version.trim()];
  if (!Object.hasOwn(ECOSYSTEMS, type)) throw new ValidationFailed({ type: "Choose a kind of package." });
  if (name === "") throw new ValidationFailed({ name: "Enter a name." });
  if (!isExactVersion(version)) throw new ValidationFailed({ version: "Enter an exact version, for example 2.5.0." });
  const extras = EXTRAS.exec(name);
  if (extras) throw new ValidationFailed({ name: `Leave out the part in brackets: "${extras[1].trim()}".` });
  const separator = name.lastIndexOf(type === "maven" ? ":" : "/");
  if (separator < 1 && Object.hasOwn(NAME_HINTS, type)) throw new ValidationFailed({ name: NAME_HINTS[type] });
  const namespace = separator < 1 ? undefined : name.slice(0, separator);
  const refusal = new ValidationFailed({ name: "This is not a valid package name." });
  let address: string;
  try {
    address = new PackageURL(type, namespace, name.slice(separator + 1), version, undefined, undefined).toString();
  } catch {
    throw refusal;
  }
  const component = componentOf(
    { name, version, address, source: null, places: [], isPackage: true },
    { isFromSyft: false, publicMirrors: [] },
  );
  if (!component || !isPossibleName(type, component.name)) throw refusal;
  return component;
}
