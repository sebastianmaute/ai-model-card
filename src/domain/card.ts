export const SECTIONS = [
  { key: "purpose", title: "Purpose" },
  { key: "outOfScope", title: "Out-of-scope uses" },
  { key: "trainingData", title: "Training data" },
  { key: "evaluation", title: "Evaluation results" },
  { key: "limitations", title: "Limitations" },
  { key: "risks", title: "Risks and mitigations" },
  { key: "contacts", title: "Contacts" },
] as const;

export type SectionKey = (typeof SECTIONS)[number]["key"];
export type Card = Readonly<Record<SectionKey, string>>;

export const emptyCard: Card = {
  purpose: "",
  outOfScope: "",
  trainingData: "",
  evaluation: "",
  limitations: "",
  risks: "",
  contacts: "",
};

/** The sections that still need text before the card can be submitted. */
export function missingSections(card: Card): SectionKey[] {
  return SECTIONS.map((section) => section.key).filter((key) => card[key].trim() === "");
}
