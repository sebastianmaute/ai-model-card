import { unstable_doesMiddlewareMatch as doesMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { buildCsp, config, proxy } from "@/proxy";

const production = buildCsp("abc", false);

test("policy names no external host", () => {
  expect(production).not.toMatch(/https?:/);
  expect(production).not.toContain("*");
  expect(production).not.toContain("'unsafe-eval'");
});

test("scripts and style elements need the nonce", () => {
  expect(production).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic';");
  expect(production).toContain("style-src-elem 'self' 'nonce-abc';");
  expect(production.replace("style-src-attr 'unsafe-inline'", "")).not.toContain("'unsafe-inline'");
});

test("each request gets its own nonce, also in the request that is rendered", () => {
  const policies = [1, 2].map(() => {
    const response = proxy(new NextRequest("http://localhost:3000/"));
    const policy = response.headers.get("content-security-policy");
    expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
    return policy;
  });
  expect(policies[0]).not.toBe(policies[1]);
});

test("pages that a browser loads in advance have the policy too", () => {
  const isCovered = (headers: Record<string, string>) => doesMatch({ config, nextConfig: {}, url: "/login", headers });
  expect(isCovered({})).toBe(true);
  expect(isCovered({ purpose: "prefetch" })).toBe(true);
  expect(isCovered({ "sec-purpose": "prefetch" })).toBe(true);
});
