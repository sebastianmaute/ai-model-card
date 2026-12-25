import { emptyDetails } from "@/domain/details";
import { componentKey, type Component } from "@/domain/vulnerabilities/component";
import type { Answer, FindingStatus } from "@/domain/vulnerabilities/finding";
import { summaryOf, tallyOf } from "@/domain/vulnerabilities/summary";
import { exportData, type ExportData, type VulnerabilityData } from "@/exports/data";
import type { FindingDetail } from "@/services/finding-queries";
import type { VersionDetail } from "@/services/registry";
import { FULL_CARD } from "../full-card";

/** An approved third-party version, with changes for the test at hand. */
export function sampleVersion(over: Partial<VersionDetail> = {}): VersionDetail {
  return {
    id: "3f2b8a52-6f0f-4b6e-9a51-0c3f6c2f7a10",
    label: "1.0",
    risk: "high",
    status: "approved",
    revision: 3,
    card: FULL_CARD,
    details: emptyDetails,
    submitterId: "b0c4c1de-28a7-4c0e-8d2c-7d3b7a0f1a11",
    approverId: "c1d5d2ef-39b8-4d1f-9e3d-8e4c8b1f2b22",
    approverName: "Anton Approver",
    approvedAt: new Date("2027-01-10T09:30:00Z"),
    expiresOn: "2027-12-31",
    conditions: "internal data only",
    components: null,
    componentFile: null,
    checkedAt: null,
    createdAt: new Date("2027-01-05T08:00:00Z"),
    model: {
      id: "9a1c7e44-51d3-4f0b-8b0a-5e2d1c3b4a55",
      name: "Mail sorter",
      origin: "third_party",
      provider: "Acme",
      ownerId: "b0c4c1de-28a7-4c0e-8d2c-7d3b7a0f1a11",
      ownerName: "Olga Owner",
    },
    ...over,
  };
}

export const COMPONENT: Component = {
  type: "pypi",
  name: "torch",
  version: "2.5.0",
  release: null,
  sourceName: null,
  sourceVersion: null,
  isInternal: false,
};

/** A serious finding in `COMPONENT` that nobody has answered. */
export const sampleFinding = (over: Partial<FindingDetail> = {}): FindingDetail => ({
  id: "5d1e7a10-0c55-4f0e-9d7c-111111111111",
  kind: "known",
  componentKey: componentKey(COMPONENT),
  componentName: "torch",
  componentVersion: "2.5.0",
  vulnerabilityId: "CVE-2026-1001",
  aliases: ["GHSA-abcd-efgh"],
  title: "Runs code from files",
  description: "",
  severity: "high",
  isExploited: false,
  isMalicious: false,
  isReported: true,
  fixedIn: ["2.6.0"],
  url: "https://osv.dev/vulnerability/GHSA-abcd-efgh",
  source: "OSV",
  firstSeenAt: new Date("2027-01-20T06:00:00Z"),
  reporterName: null,
  isSerious: true,
  state: { status: "open", needsAnswer: true, hasChanged: false, latestAnswerId: null },
  answer: null,
  decision: null,
  ...over,
});

export const answered = (answer: Answer, status: FindingStatus = answer): Partial<FindingDetail> => ({
  state: { status, needsAnswer: false, hasChanged: false, latestAnswerId: "a1" },
  answer: { answer, reason: "Only our own files are loaded", actorName: "Olga Owner", at: "2027-01-21T08:00:00.000Z" },
});

/** Vulnerability data of a version that was checked on the day before `now`. */
export function vulnerabilityData(
  components: readonly Component[],
  findings: readonly FindingDetail[],
  now: Date,
  over: Readonly<{ isSwitchedOn?: boolean; skipped?: number }> = {},
): VulnerabilityData {
  const { isSwitchedOn = true, skipped = 0 } = over;
  return {
    components,
    findings,
    vulnerabilities: summaryOf({
      status: "approved",
      isSwitchedOn,
      components: { count: components.length, skipped, unchecked: 0 },
      checkedAt: new Date(now.getTime() - 86_400_000),
      findings: tallyOf(findings.map(({ state, isSerious }) => ({ status: state.status, isSerious, hasChanged: state.hasChanged, count: 1 }))),
      now,
    }),
  };
}

/** Without a component list, unless given. */
export const dataOf = (
  version: VersionDetail,
  today: string,
  now = new Date(`${today}T12:00:00Z`),
  about: VulnerabilityData = vulnerabilityData([], [], now),
): ExportData => exportData(version, today, about, now);
