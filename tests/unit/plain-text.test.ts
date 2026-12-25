import { expect, test } from "vitest";
import { visibleName } from "@/domain/plain-text";

// Consonant, sign that joins it to the next one, joiner, consonant.
test.each([
  ["Devanagari", "\u0915\u094d\u200d\u0937"],
  ["Bengali", "\u09b0\u200d\u09cd\u09af"],
  ["Gurmukhi", "\u0a15\u0a4d\u200d\u0a2f"],
  ["Gujarati", "\u0a95\u0acd\u200d\u0ab7"],
  ["Oriya", "\u0b15\u0b4d\u200c\u0b37"],
  ["Tamil", "\u0b95\u0bcd\u200c\u0bb7"],
  ["Telugu", "\u0c15\u0c4d\u200c\u0c37"],
  ["Kannada", "\u0cb0\u200d\u0ccd\u0c95"],
  ["Malayalam", "\u0d15\u0d4d\u200c\u0d37"],
  ["Sinhala", "\u0dc1\u0dca\u200d\u0dbb\u0dd3"],
  ["Khmer", "\u1794\u17ca\u200c\u17b8"],
  // Older texts write the last letter of many names like this.
  ["Malayalam at the end of a word", "\u0d05\u0d35\u0d28\u0d4d\u200d"],
])("joiners that change how a word looks stay in names: %s", (_, name) => {
  expect(visibleName(name)).toBe(name);
});

test.each([
  ["between Latin letters", "Mo\u200ddel", "Model"],
  ["after an Indian letter at the end", "\u0d05\u200d", "\u0d05"],
  ["twice in a row", "\u0d28\u0d4d\u200d\u200d", "\u0d28\u0d4d\u200d"],
  ["between an Indian and a Latin letter", "\u0dc1\u200dA", "\u0dc1A"],
])("joiners that nobody can see are removed: %s", (_, name, expected) => {
  expect(visibleName(name)).toBe(expected);
});
