// Formatting Markdown takes much longer than its length suggests if containers are nested deeply,
// or if one paragraph has thousands of emphasis marks or brackets. It would block the server for everyone.
// These limits refuse what is known to be slow at once. The time limit in `format-markdown.ts` stops the rest.
const MAX_LEVELS_PER_LINE = 20;
const MAX_CONTAINERS = 5_000;
const MAX_INDENT = 200;
const TAB_WIDTH = 4;
/** The time grows with the square of the marks in a paragraph. This is one paragraph with 4,000 of them. */
const MAX_MARK_COST = 4_000 ** 2;
/** Each line of "=" or "-" below text makes a heading. The time grows with the square of those in the whole text. */
const MAX_UNDERLINES = 1_000;
/** A "<" that starts no complete tag is slow as well, but only together with others in the same paragraph. */
const MAX_OPENING_BRACKETS = 1_000;
/**
 * Short table rows are filled up to the width of the header, so only columns times rows shows the size.
 * Counted for the whole text, because the page would become very large.
 */
const MAX_TABLE_CELLS = 20_000;

const CONTAINERS = /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t])))+/;
const CONTAINER = />|[-+*]|\d+[.)]/g;
const MARKS = /[*_~`[\]]/g;

const UNDERLINE = /^[ \t>]*(?:=+|-+)[ \t]*$/gm;

const LINE_END = /\r\n|\r|\n/;

const countOf = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

const indentOf = (line: string): number => {
  const [spaces] = /^[ \t]*/.exec(line) ?? [""];
  return spaces.length + countOf(spaces, /\t/g) * (TAB_WIDTH - 1);
};

function cellsIn(paragraph: string): number {
  const lines = paragraph.split(LINE_END);
  const columns = lines.reduce((most, line) => Math.max(most, countOf(line, /\|/g)), 0);
  return columns * lines.length;
}

export function isTooComplex(text: string): boolean {
  let containers = 0;
  for (const line of text.split(LINE_END)) {
    const levels = countOf(CONTAINERS.exec(line)?.[0] ?? "", CONTAINER);
    containers += levels;
    if (levels > MAX_LEVELS_PER_LINE || containers > MAX_CONTAINERS || indentOf(line) > MAX_INDENT) return true;
  }
  const paragraphs = text.split(/(?:\r\n|\r|\n)[ \t]*(?:\r\n|\r|\n)/);
  const cost = paragraphs.reduce((sum, paragraph) => sum + countOf(paragraph, MARKS) ** 2, 0);
  const hasTooManyBrackets = paragraphs.some((paragraph) => countOf(paragraph, /</g) > MAX_OPENING_BRACKETS);
  return (
    cost > MAX_MARK_COST ||
    countOf(text, UNDERLINE) > MAX_UNDERLINES ||
    hasTooManyBrackets ||
    paragraphs.reduce((sum, paragraph) => sum + cellsIn(paragraph), 0) > MAX_TABLE_CELLS
  );
}
