"use client";

import { setNonce } from "get-nonce";
import { readCspNonce } from "@/lib/csp-nonce";

// Dialogs add a style element that stops the page behind from scrolling. The
// security policy blocks it without the nonce. This runs once, when the script
// loads, which is before any dialog can open.
const nonce = readCspNonce();
if (nonce) setNonce(nonce);

/** Renders nothing. The root layout includes it so that the code above runs on every page. */
export function StyleNonce() {
  return null;
}
