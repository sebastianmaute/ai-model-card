import { expect, test } from "vitest";
import { detailRows } from "@/lib/detail-rows";

test("details that are missing or empty have no row, because old snapshots do not contain newer ones", () => {
  expect(detailRows({ license: "MIT", baseModel: "", logRetentionMonths: null })).toEqual([["license", "Licence", "MIT"]]);
});
