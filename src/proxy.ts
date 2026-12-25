// Adapted from AI PM Cockpit 1.23.1, src/proxy.ts.
import { type NextRequest, NextResponse } from "next/server";

/**
 * The browser may load nothing from other hosts, and only runs scripts and style
 * elements that carry this request's nonce. Next.js reads the nonce from the
 * request's policy header and adds it to everything it generates.
 *
 * `style-src-attr` stays open because Radix positions menus with style attributes.
 */
export function buildCsp(nonce: string, isDevelopment: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDevelopment ? " 'unsafe-eval'" : ""}`,
    `style-src-elem 'self' ${isDevelopment ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

export function proxy(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = buildCsp(nonce, process.env.NODE_ENV === "development");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", policy);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      // Only sent by Next.js itself for parts of pages. Pages that a browser loads in advance need the policy.
      missing: [{ type: "header", key: "next-router-prefetch" }],
    },
  ],
};
