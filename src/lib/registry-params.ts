import { ORIGINS, RISKS, STATUSES } from "@/domain/lifecycle";
import { FINDINGS_FILTERS, defaultFilter, type RegistryFilter } from "@/domain/registry-filter";

const MAX_TEXT_LENGTH = 200;
const MAX_PAGE = 100_000;

type Params = Readonly<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? "";

function oneOf<T extends string>(value: string, allowed: readonly T[]): T | null {
  return allowed.find((candidate) => candidate === value) ?? null;
}

function parsePage(value: string): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : defaultFilter.page;
}

/** Reads the filters from the address. Anything invalid counts as not given. */
export function parseRegistryParams(params: Params): RegistryFilter {
  return {
    text: first(params.text).replaceAll("\u0000", "").trim().slice(0, MAX_TEXT_LENGTH),
    status: oneOf(first(params.status), [...STATUSES, "all"]) ?? defaultFilter.status,
    risk: oneOf(first(params.risk), RISKS),
    origin: oneOf(first(params.origin), ORIGINS),
    findings: oneOf(first(params.findings), FINDINGS_FILTERS),
    page: parsePage(first(params.page)),
  };
}

/** The address of the registry with these filters. */
export function registryHref(filter: RegistryFilter): string {
  const changed = (Object.keys(defaultFilter) as (keyof RegistryFilter)[]).filter(
    (key) => filter[key] !== defaultFilter[key],
  );
  const query = new URLSearchParams(changed.map((key) => [key, String(filter[key])])).toString();
  return query === "" ? "/" : `/?${query}`;
}
