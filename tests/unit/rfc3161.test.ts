import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ProofError } from "@/anchors/proof-error";
import { readTimestamp, requestTimestamp } from "@/anchors/rfc3161";
import { sha256 } from "@/domain/chain";
import { startServer } from "../local-server";
import { createTimestampService, refusedTimestamp } from "../timestamp-service";

const HASH = "ab".repeat(32);

test("a timestamp names its time and signer", async () => {
  const validTo = new Date("2040-01-02T03:04:05Z");
  const answer = await createTimestampService({ validTo });
  const time = new Date(Math.floor(Date.now() / 1000) * 1000);
  const server = await startServer(async ({ body }) => ({ body: await answer(body, time) }));
  const proof = await requestTimestamp(server.url, HASH);
  expect(await readTimestamp(proof, HASH)).toMatchObject({
    at: time,
    signer: "Test Timestamp Service",
    issuer: "Test CA",
    fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    expires: validTo,
  });
  const [request] = server.requests;
  expect(request.headers["content-type"]).toBe("application/timestamp-query");
  expect(request.body.includes(Buffer.from(sha256(HASH), "hex"))).toBe(true);
  expect(request.body.length).toBeLessThan(100);
});

test("a timestamp for something else is refused", async () => {
  const answer = await createTimestampService();
  const other = await startServer(async ({ body }) => ({ body: await answer(body) }));
  const proof = await requestTimestamp(other.url, HASH);
  await expect(readTimestamp(proof, "cd".repeat(32))).rejects.toThrow(ProofError);
  const replaying = await startServer(() => ({ body: proof }));
  await expect(requestTimestamp(replaying.url, HASH)).rejects.toThrow("not an answer to this request");
});

test("a changed timestamp is refused", async () => {
  const answer = await createTimestampService();
  const server = await startServer(async ({ body }) => ({ body: await answer(body) }));
  const proof = await requestTimestamp(server.url, HASH);
  const genTime = proof.indexOf(Buffer.from(String(new Date().getUTCFullYear())));
  for (const position of [proof.length - 5, genTime + 3]) {
    const changed = Buffer.from(proof);
    changed[position] ^= 1;
    await expect(readTimestamp(changed, HASH), `byte ${position}`).rejects.toThrow(ProofError);
  }
});

test.each([
  ["a refusal", async () => ({ body: refusedTimestamp() })],
  ["an error status", async () => ({ status: 500 })],
  ["a web page", async () => ({ body: "<html></html>" })],
  ["too much data", async () => ({ body: Buffer.alloc(2_000_000) })],
  ["a redirect", async () => ({ status: 302, headers: { location: "http://127.0.0.1:1/" } })],
])("%s from the service is an error", async (_name, answer) => {
  const server = await startServer(answer);
  await expect(requestTimestamp(server.url, HASH)).rejects.toThrow(ProofError);
});

test.each([
  ["a certificate for another purpose", { usage: "1.3.6.1.5.5.7.3.1" }],
  ["an expired certificate", { validFrom: new Date("2020-01-01"), validTo: new Date("2021-01-01") }],
])("%s is refused", async (_name, options) => {
  const answer = await createTimestampService(options);
  const server = await startServer(async ({ body }) => ({ body: await answer(body) }));
  await expect(requestTimestamp(server.url, HASH)).rejects.toThrow(ProofError);
});

test("a real timestamp from DigiCert is accepted", async () => {
  const proof = readFileSync("tests/samples/digicert.tsr");
  const hash = "6a9e28907d0f93a3b611c8aba874a9b51fbb5acacebfc6a587c18556a4dfe214";
  expect(await readTimestamp(proof, hash)).toMatchObject({
    at: new Date("2026-12-24T13:12:31Z"),
    signer: "DigiCert SHA256 RSA4096 Timestamp Responder 2026 1",
  });
  await expect(readTimestamp(proof, `${hash}0`)).rejects.toThrow(ProofError);
});
