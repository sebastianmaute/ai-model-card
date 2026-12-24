import { filenameStem } from "@/lib/filename-stem";

const FALLBACK_NAME = "model-card";

/** Response headers for a file that the browser saves. */
export function downloadHeaders(title: string, extension: string, contentType: string): Record<string, string> {
  const stem = filenameStem(title, FALLBACK_NAME);
  // Old programs only read the plain name, so accents are removed and other letters left out.
  const plain = filenameStem(stem.normalize("NFKD").replace(/[^a-z0-9.-]/g, ""), FALLBACK_NAME);
  const full = encodeURIComponent(`${stem}.${extension}`).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  return {
    "content-type": contentType,
    "content-disposition": `attachment; filename="${plain}.${extension}"; filename*=UTF-8''${full}`,
    "cache-control": "private, no-store",
  };
}
