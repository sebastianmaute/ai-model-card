import { expect, test } from "vitest";
import type { EntryContent } from "@/domain/chain";
import { withEntry } from "@/services/finding-integrity";

test("an entry about thousands of findings is read quickly", () => {
  const ids = Array.from({ length: 8_000 }, (_, index) => `finding-${index}`);
  const snapshot = {
    serious: [],
    joined: ids.map((id) => ({ findingId: id, about: `GHSA-${id} in x 1`, componentKey: "x", others: [`other-${id}`], answersCountFrom: null })),
    renamed: ids.map((id) => ({ findingId: id, from: `GHSA-${id} in x 1`, to: `CVE-${id} in x 1` })),
  };
  const start = process.threadCpuUsage();
  const recorded = withEntry(undefined, { action: "check_vulnerabilities", actorId: null, snapshot } as unknown as EntryContent);
  const { user, system } = process.threadCpuUsage(start);
  expect(recorded.names.get("finding-7999")).toBe("CVE-finding-7999 in x 1");
  expect((user + system) / 1_000).toBeLessThan(500);
});
