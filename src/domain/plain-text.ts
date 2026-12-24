/** Characters that could move the cursor, hide text, reverse it or begin a new line. */
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;
const HALF_EMOJI = /\p{Cs}/gu;

/** One line of text from outside that is safe to show and to store. */
export const printable = (text: string): string =>
  text.replaceAll("\u0000", "").replaceAll(HALF_EMOJI, "").replaceAll(CONTROL, " ").replaceAll(/ {2,}/g, " ");

/** Like `printable`, with a limited length. Marks that something is missing. */
export function shortText(text: string, maxLength: number): string {
  // Cut first, because the text may be very long.
  const line = printable(text.slice(0, maxLength * 2)).trim();
  return line.length <= maxLength ? line : `${printable(line.slice(0, maxLength - 1))}…`;
}
