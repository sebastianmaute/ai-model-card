import type { Card } from "@/domain/card";

export const FULL_CARD: Card = {
  purpose: "Sorts incoming mail.",
  outOfScope: "Decisions about people.",
  trainingData: "Internal mail from 2025.",
  evaluation: "F1 of 0.92 on held-out mail.",
  limitations: "English and German only.",
  risks: "Misrouted mail; a person reviews samples.",
  contacts: "ml-team@example.test",
};
