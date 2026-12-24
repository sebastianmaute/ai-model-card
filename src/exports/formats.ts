import { toCycloneDx } from "./cyclonedx";
import type { ExportData } from "./data";
import { toJson } from "./json";
import { toMarkdown } from "./markdown";
import { toPdf } from "./pdf";
import { toSpdx } from "./spdx";

type Format = Readonly<{
  label: string;
  extension: string;
  contentType: string;
  render: (data: ExportData) => string | Promise<Buffer>;
}>;

/** The formats by the name used in the address. */
export const EXPORT_FORMATS: ReadonlyMap<string, Format> = new Map([
  ["pdf", { label: "PDF", extension: "pdf", contentType: "application/pdf", render: toPdf }],
  ["md", { label: "Markdown", extension: "md", contentType: "text/markdown; charset=utf-8", render: toMarkdown }],
  ["json", { label: "JSON", extension: "json", contentType: "application/json; charset=utf-8", render: toJson }],
  [
    "cyclonedx",
    {
      label: "CycloneDX",
      extension: "cdx.json",
      contentType: "application/vnd.cyclonedx+json; version=1.6",
      render: toCycloneDx,
    },
  ],
  ["spdx", { label: "SPDX", extension: "spdx3.json", contentType: "application/ld+json", render: toSpdx }],
]);
