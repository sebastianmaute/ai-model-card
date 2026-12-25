/** How names look in each ecosystem. Anything else is not the name of a package there. */
const NAMES: Readonly<Record<string, RegExp>> = {
  pypi: /^[a-z\d](?:[\w.-]*[a-z\d])?$/i,
  npm: /^(?:@[\w.~!'()*-]+\/)?[\w~!'()*-][\w.~!'()*-]*$/,
  maven: /^[\w.-]+:[\w.-]+$/,
  golang: /^[\w.~+-]+(?:\/[\w.~+-]+)*$/,
  cargo: /^[\w-]+$/,
  nuget: /^[\p{L}\p{M}\p{N}\p{Pc}.-]+$/u,
  gem: /^[\w.-]+$/,
  composer: /^[\w.-]+\/[\w.-]+$/,
  pub: /^\w+$/,
  hex: /^\w+$/,
  // For these, the name of the source package.
  deb: /^[\w.+-]+$/,
  apk: /^[\w.+-]+$/,
};

/** Sources answer names that do not exist with "nothing found", which would look like "no known vulnerabilities". */
export const isPossibleName = (type: string, name: string): boolean => !Object.hasOwn(NAMES, type) || NAMES[type].test(name);
