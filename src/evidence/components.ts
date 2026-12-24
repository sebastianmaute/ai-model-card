import { componentListHash } from "@/domain/vulnerabilities/component";
import { fieldsOf, listOf } from "@/lib/json-fields";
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

/** Says how many serious findings were open at the last approval. Older packages do not state it. */
export function describeOpenFindings({ entries }: Predicate): Finding[] {
  const approval = entries.findLast(({ content }) => content.action === "approve");
  const { openFindings } = fieldsOf(fieldsOf(approval?.content.snapshot).approval);
  if (!Array.isArray(openFindings)) return [];
  const count = listOf(openFindings).length;
  return [note(`When it was approved, ${counted(count, "serious finding", "serious findings")} had no valid answer.`)];
}
