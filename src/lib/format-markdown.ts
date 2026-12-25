import type { ReactElement } from "react";
import ReactMarkdown, { type Options } from "react-markdown";
import { sha256 } from "@/domain/chain";
import { isTooComplex } from "./markdown-limits";
import { withinTime } from "./time-limit";

/** Ordinary sections need a few milliseconds, and the longest ones less than half of this. */
const MAX_MILLISECONDS = 1_000;
/** Shorter texts cannot take long. */
const SHORT = 1_000;
/** Then it is tried again, because the server may only have been busy. */
const RETRY_AFTER_MS = 10 * 60 * 1_000;
const MAX_REMEMBERED = 1_000;

/** Texts that took too long, and when. Otherwise every visit would block the server for that time again. */
const slowTexts = new Map<string, number>();

function isKnownAsSlow(key: string): boolean {
  const since = slowTexts.get(key);
  return since !== undefined && Date.now() - since < RETRY_AFTER_MS;
}

function remember(key: string): void {
  if (slowTexts.size >= MAX_REMEMBERED) slowTexts.clear();
  slowTexts.set(key, Date.now());
}

/** The text as elements, or null if formatting it would block the server for everyone. */
export function formatMarkdown(text: string, options: Options): ReactElement | null {
  // Called directly and not as an element, so that all the work happens here.
  const format = () => ReactMarkdown({ ...options, children: text });
  if (isTooComplex(text)) return null;
  if (text.length < SHORT) return format();
  const key = sha256(text);
  if (isKnownAsSlow(key)) return null;
  const formatted = withinTime(MAX_MILLISECONDS, format);
  if (formatted === null) remember(key);
  return formatted;
}
