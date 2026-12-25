import { expect, test } from "vitest";
import { MAX_FILENAME_STEM, filenameStem } from "@/lib/filename-stem";

const stem = (title: string) => filenameStem(title, "fallback");

test.each([
  ['Größe "A"/B', "größe-a-b"],
  ["a\tb\nc", "a-b-c"],
  ["../x", "x"],
  ["..\\..\\windows", "windows"],
  ["C:\\temp", "c-temp"],
  ["report.", "report"],
  ["a\u202Efdp.exe", "afdp.exe"],
  ["", "fallback"],
  ["///", "fallback"],
])("%j becomes %s", (title, expected) => expect(stem(title)).toBe(expected));

test("an emoji at the limit is not split", () => {
  const result = stem("a".repeat(MAX_FILENAME_STEM - 1) + "🚀");
  expect(result).toBe("a".repeat(MAX_FILENAME_STEM - 1));
  expect(result.isWellFormed()).toBe(true);
});
