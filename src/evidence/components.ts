import { componentListHash } from "@/domain/vulnerabilities/component";
import { fieldsOf, type Fields } from "@/lib/json-fields";
import { failed, note, passed, type Finding } from "./findings";
import type { Statement } from "./format";

type Predicate = Statement["predicate"];

const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** Compares the component list with the hash in the card, which the history protects. */
export function checkComponents({ version, components }: Predicate): Finding[] {
  const stated = version.snapshot.components;
  if (!stated && !components) return [note("This version lists no components, so the package says nothing about vulnerabilities.")];
  if (!stated) return [failed("The package contains a component list, but the card has none.")];
  if (!components) return [failed("The component list is missing.")];
  if (components.length !== stated.count || componentListHash(components) !== stated.hash) {
    return [failed("The component list is not the one that belongs to the card.")];
  }
  const text = `The list of ${counted(components.length, "component", "components")} is the`;
  return [passed(version.approverId ? `${text} approved one.` : `${text} one that belongs to the card.`)];
}

function describeCheck(check: Fields): string {
  // Written before this was recorded.
  if (check.checkedAt === undefined) return "The package does not say whether it had been checked for known vulnerabilities.";
  const { checkedAt, components, notChecked } = check;
  if (typeof checkedAt !== "string" || typeof components !== "number" || typeof notChecked !== "number") {
    return "When it was approved, it had not been checked for known vulnerabilities.";
  }
  const before = `The last check before that was at ${checkedAt}`;
  return notChecked === 0
    ? `${before} and covered all ${counted(components, "component", "components")}.`
    : `${before}, but ${notChecked} of ${counted(components, "component", "components")} could not be checked.`;
}

/** Says how far the version was checked at the last approval, and what was open. Older packages do not state it. */
export function describeOpenFindings({ entries }: Predicate): Finding[] {
  const snapshot = entries.findLast(({ content }) => content.action === "approve")?.content.snapshot;
  const { openFindings, check } = fieldsOf(fieldsOf(snapshot).approval);
  if (!Array.isArray(openFindings)) return [];
  const facts = fieldsOf(check);
  // Without a check, "0 findings" would sound like good news.
  const hasCount = openFindings.length > 0 || typeof facts.checkedAt === "string";
  const open = counted(openFindings.length, "serious finding", "serious findings");
  return [note([...(hasCount ? [`When it was approved, ${open} had no valid answer.`] : []), describeCheck(facts)].join(" "))];
}
