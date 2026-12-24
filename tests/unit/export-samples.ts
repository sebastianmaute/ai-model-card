import { emptyDetails } from "@/domain/details";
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
