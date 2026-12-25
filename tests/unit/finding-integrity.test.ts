import { describe, expect, test } from "vitest";
import type { EntryContent } from "@/domain/chain";
import { withEntry } from "@/services/finding-integrity";
import { withinLimit } from "../speed";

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
  expect((user + system) / 1_000).toBeLessThan(withinLimit(500));
});

const checked = (snapshot: unknown, before?: ReturnType<typeof withEntry>) =>
  withEntry(before, { action: "check_vulnerabilities", actorId: null, snapshot } as unknown as EntryContent);

describe("entries from before component keys were recorded", () => {
  const old = checked({ serious: [{ findingId: "a", vulnerabilityId: "CVE-1", component: "torch 1.0", severity: "high", isExploited: false }] });

  test("say nothing about the key", () => {
    expect(old.componentKeys.has("a")).toBe(false);
    const answered = withEntry(undefined, {
      action: "answer_findings",
      actorId: "owner",
      snapshot: { events: [{ id: "1", findingId: "b", about: "CVE-1 in torch 1.0" }] },
    } as unknown as EntryContent);
    expect(answered.componentKeys.has("b")).toBe(false);
  });

  test("still show that a finding was moved to another component", () => {
    const renamed = checked({ serious: [], renamed: [{ findingId: "a", from: "CVE-1 in torch 1.0", to: "CVE-9 in numpy 1.0" }] }, old);
    expect(renamed.names.get("a")).toBe("CVE-1 in torch 1.0");
    const joined = { findingId: "b", about: "CVE-9 in numpy 1.0", componentKey: "numpy", others: ["a"], answersCountFrom: null };
    expect(checked({ serious: [], joined: [joined] }, old).joinedInto.has("a")).toBe(false);
  });
});
