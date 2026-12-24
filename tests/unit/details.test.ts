import { expect, test } from "vitest";
import { parseDatasets } from "@/domain/details";

test("datasets are read line by line", () =>
  expect(parseDatasets("Mail 2025 https://x.test/d\r\n\n  Internal tickets  \nhttps://x.test/only")).toEqual([
    { name: "Mail 2025", url: "https://x.test/d" },
    { name: "Internal tickets", url: null },
    { name: "https://x.test/only", url: "https://x.test/only" },
  ]));

test("no text means no datasets", () => expect(parseDatasets(" \n ")).toEqual([]));

test("only web addresses count as addresses", () =>
  expect(parseDatasets("Mail javascript:alert(1)")).toEqual([{ name: "Mail javascript:alert(1)", url: null }]));
