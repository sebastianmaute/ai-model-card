import { expect, test } from "vitest";
import { SECTIONS, emptyCard, missingSections, type Card } from "@/domain/card";

const full = Object.fromEntries(SECTIONS.map((s) => [s.key, "text"])) as Card;

test("complete card has no missing sections", () => expect(missingSections(full)).toEqual([]));

test("whitespace-only section is missing", () =>
  expect(missingSections({ ...full, risks: " \n" })).toEqual(["risks"]));

test("an empty card misses every section, in display order", () =>
  expect(missingSections(emptyCard)).toEqual([
    "purpose",
    "outOfScope",
    "trainingData",
    "evaluation",
    "limitations",
    "risks",
    "contacts",
  ]));
