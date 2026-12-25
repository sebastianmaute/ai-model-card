import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import PDFDocument from "pdfkit";
import { SECTIONS } from "@/domain/card";
import type { ExportData } from "./data";
import { factsOfExport, vulnerabilityFacts, warningOf } from "./facts";
import { linesOf, seriousFindings } from "./findings";

const FONT = join(process.cwd(), "assets", "DejaVuSans.ttf");

/**
 * pdfkit takes minutes to wrap very long text without spaces, such as a pasted picture, and blocks
 * the server meanwhile, or uses up its memory. An invisible space lets it break such text.
 * Not `\S`, because pdfkit does not break lines at no-break and other special spaces either.
 */
const LONG_RUN = /[^ \n]{80}(?=[^ \n])/gu;
/** Long gaps are slow too. Nobody misses the rest of a gap that is wider than most of a line. */
const LONG_GAP = / {80,}/g;
const GAP = " ".repeat(80);
const INVISIBLE_SPACE = "\u200b";

/** pdfkit has no tab stops, and would draw a box for a carriage return. */
const printable = (text: string): string =>
  text
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .replaceAll("\t", "    ")
    .replaceAll(LONG_GAP, GAP)
    .replaceAll(LONG_RUN, `$&${INVISIBLE_SPACE}`);

/** Prints the card text as written, without interpreting Markdown. */
export async function toPdf(data: ExportData): Promise<Buffer> {
  const title = `${data.model} ${data.version}`;
  const pdf = new PDFDocument({ size: "A4", margin: 56, font: FONT, info: { Title: title }, lang: "en" });
  const finished = buffer(pdf);

  pdf.fontSize(18).text(printable(title));
  const warning = warningOf(data);
  if (warning) pdf.moveDown(0.5).fontSize(12).text(warning, { underline: true });
  pdf.moveDown(0.5).fontSize(10);
  for (const [label, value] of [...factsOfExport(data), ...vulnerabilityFacts(data)]) pdf.text(printable(`${label}: ${value}`));
  for (const { key, title: heading } of SECTIONS) {
    pdf.moveDown().fontSize(13).text(heading);
    pdf.moveDown(0.25).fontSize(10).text(printable(data.card[key]) || "Not filled in.");
  }
  const findings = seriousFindings(data);
  if (findings.length > 0) pdf.moveDown().fontSize(13).text("Serious findings").fontSize(10);
  for (const finding of findings) pdf.moveDown(0.25).text(printable(linesOf(finding).join("\n")));
  pdf.end();
  return finished;
}
