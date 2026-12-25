// Also used in the browser, so this file must not import anything that needs Node.js.

/** The types that packages can be added by hand for, and what sources call them. */
export const ECOSYSTEMS = {
  pypi: "PyPI",
  npm: "npm",
  maven: "Maven",
  golang: "Go",
  cargo: "crates.io",
  nuget: "NuGet",
  gem: "RubyGems",
  composer: "Packagist",
  pub: "Pub",
  hex: "Hex",
} as const;
export type EcosystemType = keyof typeof ECOSYSTEMS;
