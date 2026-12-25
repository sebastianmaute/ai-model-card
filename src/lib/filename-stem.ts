// Adapted from AI PM Cockpit 1.23.1, src/app/filename-stem.ts.

export const MAX_FILENAME_STEM = 80;

/** Control characters, and characters outside the basic range such as emoji. */
const NON_PRINTABLE = /[^\u0020-\u007E\u00A0-\uFFFF]/g;
/** Invisible characters that change the reading direction and can disguise a file type. */
const DIRECTION_MARKS = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
/** Path separators, characters that Windows reserves, and white space. */
const FS_UNSAFE = /[<>:"/\\|?*\s]+/g;

/** Cuts a stem without leaving half a character or a dash at the end. */
function capStem(stem: string): string {
  return stem
    .slice(0, MAX_FILENAME_STEM)
    .replace(/[\uD800-\uDBFF]$/, "")
    .replace(/-+$/, "");
}

/** Turns a title into the first part of a file name, or returns `fallback` if nothing is left. */
export function filenameStem(title: string, fallback: string): string {
  const stem = title
    .toLowerCase()
    // White space first: a tab is also a control character, but has to become a dash.
    .replace(FS_UNSAFE, "-")
    .replace(DIRECTION_MARKS, "")
    .replace(NON_PRINTABLE, "")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+/, "")
    .replace(/[-.]+$/, "");
  return capStem(stem) || fallback;
}
