import { expect, test } from "vitest";
import { parseEnv } from "@/lib/env";

const valid = {
  DATABASE_URL: "postgresql://modelcard_app:pw@localhost:5432/modelcard",
  BETTER_AUTH_SECRET: "s".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
};

const messageFor = (source: Record<string, string | undefined>): string => {
  try {
    parseEnv(source);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected parseEnv to refuse this environment");
};

test("a complete environment is accepted", () =>
  expect(parseEnv(valid)).toEqual({
    ...valid,
    TRUSTED_PROXIES: [],
    TIMESTAMP_URL: "",
    TIMESTAMP_CERTIFICATES: [],
    BLOCKCHAIN_ANCHORING: "off",
    EVIDENCE_KEY_FILE: "",
    EVIDENCE_CERTIFICATE_FILE: "",
    VULNERABILITY_SOURCE: "off",
    VULNERABILITY_PRIVATE_PACKAGES: [],
    VULNERABILITY_PUBLIC_MIRRORS: [],
  }));

test.each([
  ["TIMESTAMP_URL", "timestamp.example.com"],
  ["TIMESTAMP_URL", "file:///c:/x"],
  ["BLOCKCHAIN_ANCHORING", "yes"],
  ["TIMESTAMP_CERTIFICATES", "abcd"],
  ["VULNERABILITY_SOURCE", "yes"],
  ["VULNERABILITY_PUBLIC_MIRRORS", "https://nexus.corp/pypi, not an address"],
])("%s refuses %s", (name, value) => expect(messageFor({ ...valid, [name]: value })).toContain(name));

test("environment rejects a short secret without showing it", () => {
  const message = messageFor({ ...valid, BETTER_AUTH_SECRET: "tooshort-abc" });
  expect(message).toContain("BETTER_AUTH_SECRET");
  expect(message).not.toContain("tooshort-abc");
});

test("a missing setting is named", () =>
  expect(messageFor({ ...valid, DATABASE_URL: undefined })).toContain("DATABASE_URL"));

test("a malformed database address is not shown", () => {
  const message = messageFor({ ...valid, DATABASE_URL: "modelcard_app:hunter2@localhost" });
  expect(message).toContain("DATABASE_URL");
  expect(message).not.toContain("hunter2");
});

test("trusted proxies are a list of addresses and ranges", () =>
  expect(parseEnv({ ...valid, TRUSTED_PROXIES: "10.0.0.5, 10.1.0.0/16,::1" }).TRUSTED_PROXIES).toEqual([
    "10.0.0.5",
    "10.1.0.0/16",
    "::1",
  ]));

test.each(["proxy.internal", "10.0.0.0/33", "10.0.0.0/x"])("trusted proxy %s is refused", (value) =>
  expect(messageFor({ ...valid, TRUSTED_PROXIES: value })).toContain("TRUSTED_PROXIES"));

test("fingerprints can be written with or without colons", () => {
  const plain = "ab".repeat(32);
  const colons = Array(32).fill("AB").join(":");
  expect(parseEnv({ ...valid, TIMESTAMP_CERTIFICATES: `${plain}, ${colons}` }).TIMESTAMP_CERTIFICATES).toEqual([plain, plain]);
});
