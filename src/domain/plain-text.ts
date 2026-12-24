/** Characters that could move the cursor, hide text, reverse it or begin a new line. */
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;
/** Characters without any width or ink. U+2800 is an empty Braille sign. */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u2800]/u;
/** Scripts in which joiners change how a word looks. */
const JOINING = ["Arabic", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam", "Sinhala", "Khmer"]
  .map((script) => String.raw`\p{Script=${script}}`)
  .join("");
/** The same as `INVISIBLE`, except where words in these scripts or emoji need them to look right. */
const NEEDLESS_INVISIBLE = new RegExp(
  [
    String.raw`(?!(?<=[${JOINING}\p{M}])[\u200c\u200d](?=[${JOINING}]))`,
    // Older Bengali and Malayalam texts end words with a joiner after the sign that removes the vowel.
    String.raw`(?!(?<=[\u09cd\u0d4d])\u200d)`,
    String.raw`(?!(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])\u200d(?=\p{Extended_Pictographic}))`,
    String.raw`(?!(?<=\p{Extended_Pictographic})\ufe0f)`,
    INVISIBLE.source,
  ].join(""),
  "gu",
);
const HALF_EMOJI = /\p{Cs}/gu;

/** One line of text from outside that is safe to show and to store. */
export const printable = (text: string): string =>
  text.replaceAll("\u0000", "").replaceAll(HALF_EMOJI, "").replaceAll(CONTROL, " ").replaceAll(/ {2,}/g, " ");

export const hasInvisible = (text: string): boolean => INVISIBLE.test(text);

/** A name in which everything can be seen, so that two names that look the same are the same. */
export const visibleName = (text: string): string =>
  printable(text.replaceAll(NEEDLESS_INVISIBLE, "").replaceAll(/\p{Zs}/gu, " "));

/** Like `printable`, with a limited length. Marks that something is missing. */
export function shortText(text: string, maxLength: number): string {
  // Cut first, because the text may be very long.
  const line = printable(text.slice(0, maxLength * 2)).trim();
  return line.length <= maxLength ? line : `${printable(line.slice(0, maxLength - 1))}…`;
}
