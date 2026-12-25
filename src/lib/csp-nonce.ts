// Adapted from AI PM Cockpit 1.23.1, src/app/csp-nonce.ts.

/**
 * This page's nonce, for style elements that are added in the browser.
 *
 * Reads the `nonce` property, never the attribute: browsers empty the attribute
 * once the element is on the page, so `getAttribute("nonce")` returns "".
 */
export function readCspNonce(): string | undefined {
  if (typeof document === "undefined") return undefined;
  return document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce || undefined;
}
