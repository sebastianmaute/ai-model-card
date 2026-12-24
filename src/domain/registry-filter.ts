import type { Origin, Risk, Status } from "./lifecycle";

// Also used in the browser, so this file must not import anything that needs Node.js.

export type RegistryFilter = Readonly<{
  text: string;
  status: Status | "all";
  risk: Risk | null;
  origin: Origin | null;
  page: number;
}>;

export const defaultFilter: RegistryFilter = { text: "", status: "approved", risk: null, origin: null, page: 1 };
