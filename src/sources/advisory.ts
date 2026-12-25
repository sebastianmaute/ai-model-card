import { shortText } from "@/domain/plain-text";
import type { Lookup } from "@/domain/vulnerabilities/lookup";
import { fieldsOf, listOf, textOf, type Fields } from "@/lib/json-fields";
import { groupByAlias, mainIdOf, namesOf } from "./aliases";
import { severityOf } from "./severity";
import type { Advisory } from "./source";

const MAX_SUMMARY_LENGTH = 500;
const MAX_VERSION_LENGTH = 100;
const MAX_FIXED_VERSIONS = 5;
const MAX_ALIASES = 50;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const PAGE = "https://osv.dev/vulnerability/";

/** One document from OSV. Everything in it can be wrong, except its ID, which was checked. */
export type OsvAdvisory = Readonly<{
  id: string;
  aliases: readonly string[];
  upstream: readonly string[];
  isWithdrawn: boolean;
  document: Fields;
}>;

export const isId = (value: string): boolean => ID.test(value);
const idsOf = (value: unknown): string[] => listOf(value).map(textOf).filter(isId);

export function readAdvisory(id: string, document: Fields): OsvAdvisory {
  return {
    id,
    aliases: idsOf(document.aliases),
    upstream: idsOf(document.upstream),
    isWithdrawn: Boolean(document.withdrawn),
    document,
  };
}

const normal = (name: string): string => name.toLowerCase().replaceAll(/[-_.]+/g, "-");

/** An advisory can cover many packages, so only versions of the one that was asked about count. */
function fixedVersions({ document }: OsvAdvisory, { ecosystem, name }: Lookup): string[] {
  return listOf(document.affected)
    .map(fieldsOf)
    .filter((affected) => {
      const about = fieldsOf(affected.package);
      return about.ecosystem === ecosystem && normal(textOf(about.name)) === normal(name);
    })
    .flatMap(({ ranges }) => listOf(ranges).map(fieldsOf))
    .filter(({ type }) => type !== "GIT")
    .flatMap(({ events }) => listOf(events).map((event) => shortText(textOf(fieldsOf(event).fixed), MAX_VERSION_LENGTH)))
    .filter(Boolean);
}

function summaryOf(group: readonly OsvAdvisory[]): string {
  const texts = [
    ...group.map(({ document }) => textOf(document.summary)),
    ...group.map(({ document }) => textOf(document.details)),
  ];
  return shortText(texts.find((text) => text.trim() !== "") ?? "", MAX_SUMMARY_LENGTH);
}

function join(group: readonly OsvAdvisory[], lookup: Lookup, exploited: ReadonlySet<string>): Advisory {
  const names = [...new Set(group.flatMap(namesOf))];
  const id = mainIdOf(names);
  const everyName = [...names, ...group.flatMap(({ upstream }) => upstream)];
  return {
    id,
    aliases: names.filter((name) => name !== id).toSorted().slice(0, MAX_ALIASES),
    summary: summaryOf(group),
    severity: severityOf(group.map(({ document }) => document)),
    isExploited: everyName.some((name) => exploited.has(name)),
    isMalicious: names.some((name) => name.startsWith("MAL-")),
    fixedIn: [...new Set(group.flatMap((advisory) => fixedVersions(advisory, lookup)))].slice(0, MAX_FIXED_VERSIONS),
    url: `${PAGE}${encodeURIComponent(group[0].id)}`,
  };
}

/** Turns everything that OSV lists for one package into one entry per vulnerability. */
export function advisoriesOf(list: readonly OsvAdvisory[], lookup: Lookup, exploited: ReadonlySet<string>): Advisory[] {
  return groupByAlias(list.filter(({ isWithdrawn }) => !isWithdrawn)).map((group) => join(group, lookup, exploited));
}
