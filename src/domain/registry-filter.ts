import type { Origin, Risk, Status } from "./lifecycle";

// Also used in the browser, so this file must not import anything that needs Node.js.

export const FINDINGS_FILTERS = ["unanswered", "affected"] as const;
export type FindingsFilter = (typeof FINDINGS_FILTERS)[number];

export type RegistryFilter = Readonly<{
  text: string;
  status: Status | "all";
  risk: Risk | null;
  origin: Origin | null;
  /** Serious findings without a valid answer, or vulnerabilities that the owner confirmed. */
  findings: FindingsFilter | null;
  page: number;
}>;

export const defaultFilter: RegistryFilter = {
  text: "",
  status: "approved",
  risk: null,
  origin: null,
  findings: null,
  page: 1,
};
