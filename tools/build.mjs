import { pathToFileURL } from "node:url";
import { build } from "esbuild";

// One file without dependencies, so that auditors only need Node.js.
/** @type {import("esbuild").BuildOptions} */
export const toolOptions = {
  entryPoints: ["tools/verify-evidence.ts"],
  outfile: "dist/verify-evidence.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  legalComments: "inline",
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await build(toolOptions);
