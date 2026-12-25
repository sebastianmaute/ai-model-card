import parse from "spdx-expression-parse";

/** Whether the text is a licence expression that other tools understand. */
export function isSpdxExpression(text: string): boolean {
  try {
    parse(text);
    return true;
  } catch {
    return false;
  }
}
