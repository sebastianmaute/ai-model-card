import { expect, test } from "vitest";
import { readOts, requestOts, upgradeOts } from "@/anchors/opentimestamps";
import { ProofError } from "@/anchors/proof-error";
import { startServer } from "../local-server";
import { BLOCK_HEIGHT, startCalendar } from "../test-calendar";

const HASH = "ab".repeat(32);
const trustAll = () => true;

// The two examples of the official client: https://github.com/opentimestamps/opentimestamps-client
const HELLO =
  "AE9wZW5UaW1lc3RhbXBzAABQcm9vZgC/ieLohOiSlAEIA7ogTlDRJuRnTABeBNguhMITZngK8fQ71Uo3gWtqs0AD8cgBAQAAAAHkgvnTLsw7ple2nYmAEIV7VEV6kEl5gv9W+XxOxY5vmAEAAABrSDBFAiEAslOt0dHPkIRDOKR1oE/xP8nnvSQrB3Yt6gf1YIst42cCIACyaMqcM0KzdpzdBiiRMXzc74eqwxC2hV6dk4mOu+jsASECDY5NEH0rM5sAUO/dS0oJJFqgVgSPElOWN06moqsHCcb/////AmUz5gUAAAAAGXapFAvwV9QPu6Z0SGJRX1tVojEN5XcviKyghgEAAAAAABl2qRTwBoisAAAAAAgI8SCph/cWxTORPDFMeONdNYhMrJQ/pCysSdKyxp9AA/hfiAgI8SDexVs0h+Hj9yKkm1WneDIVhieF9KOss5KEYBn3HcZKnQgI8SCyyhj0heCAR44CXas9RktBbA4ey2Ypya786MghTQQkMggI8CARsOkGYRlv9LCBPD7aFBurXpFgSDe996DJ3zfbDjoRmAgI8CDDS8GkoQk//RSMAWseZkdCkU6Tnvq+TT01ZRWRSybZ4ggI8CDD5ufDjGn2ryTCvjTrrEglft5h7AohuVNeREMne+MGRggI8SAHmL+GBuAAJOXV1UvwyWD2Kd+52taRV0VbbyZSwOjegQgI8CA/mtptYLqiRABrsKrVFEitL6+51LZIegmZz/JrkfD1NggI8SDHAwGelZqN0/rvdIm7MoukhVdHWOcJHwFGTrZYcsl1yAgI8CDL/v/1E/+EuRXj/tb515lnZjD4Nk6ipsdVf62UpbXXiAgI8SAL4jcJhZkTur1EYLvd+O0hPnyHc6Sx+s4w+Kz98JO3BQgIAAWIlg1z1xkBA/fvFQ==";
const INCOMPLETE =
  "AE9wZW5UaW1lc3RhbXBzAABQcm9vZgC/ieLohOiSlAEIBcT2FqjlMQ0Z2TjP12mGTX9MzcLKi0ebEK+DVksJevnwEOdUv5OAan66poDve9ARS/QI8BC1c+iFDP2eY9HwQ/u2/CUOCPEEV8+lxPAIb7GsjU5OsOcAg9/jDS75DI4uLWh0dHBzOi8vYWxpY2UuYnRjLmNhbGVuZGFyLm9wZW50aW1lc3RhbXBzLm9yZw==";

test("the official examples are read correctly", () => {
  expect(readOts(Buffer.from(HELLO, "base64"), "Hello World!\n")).toEqual({
    // Block 358391 has this merkle root, as any block explorer shows.
    blocks: [{ height: 358391, merkleRoot: "8a1b66ecb7cbd07d8139a7e7d7f2c41aab1f5009b8364aaf61d03ad245e47e00" }],
    pending: [],
  });
  const text = "The timestamp on this file is incomplete, and can be upgraded.\n";
  expect(readOts(Buffer.from(INCOMPLETE, "base64"), text)).toEqual({
    blocks: [],
    pending: ["https://alice.btc.calendar.opentimestamps.org"],
  });
});

test("a proof starts pending and is completed later", async () => {
  const [first, second] = [await startCalendar(), await startCalendar()];
  const proof = await requestOts(HASH, [first.url, second.url]);
  expect(readOts(proof, HASH)).toEqual({ blocks: [], pending: [first.url, second.url] });
  expect(await upgradeOts(proof, HASH, trustAll)).toBeNull();

  second.confirm();
  const upgraded = await upgradeOts(proof, HASH, trustAll);
  expect(readOts(upgraded!, HASH)).toEqual({
    blocks: [{ height: BLOCK_HEIGHT, merkleRoot: expect.stringMatching(/^[0-9a-f]{64}$/) }],
    pending: [first.url],
  });
});

test("calendars learn neither the hash nor its digest", async () => {
  const calendar = await startCalendar();
  await requestOts(HASH, [calendar.url]);
  await requestOts(HASH, [calendar.url]);
  const [first, second] = calendar.requests;
  expect(first.body).toHaveLength(32);
  // The same hash looks different each time.
  expect(first.body.equals(second.body)).toBe(false);
});

test("one working calendar is enough", async () => {
  const calendar = await startCalendar();
  const broken = await startServer(() => ({ status: 500 }));
  expect(readOts(await requestOts(HASH, [broken.url, calendar.url]), HASH).pending).toEqual([calendar.url]);
  await expect(requestOts(HASH, [broken.url])).rejects.toThrow(ProofError);
});

test("only trusted calendars are asked for the rest", async () => {
  const calendar = await startCalendar();
  const proof = await requestOts(HASH, [calendar.url]);
  calendar.confirm();
  const before = calendar.requests.length;
  expect(await upgradeOts(proof, HASH, () => false)).toBeNull();
  expect(calendar.requests).toHaveLength(before);
});

test("wrong and damaged proofs are refused", () => {
  const proof = Buffer.from(HELLO, "base64");
  expect(() => readOts(proof, "Hello World?\n")).toThrow(ProofError);
  expect(() => readOts(proof.subarray(0, -1), "Hello World!\n")).toThrow(ProofError);
  expect(() => readOts(Buffer.concat([proof, Buffer.from([0])]), "Hello World!\n")).toThrow(ProofError);
  expect(() => readOts(Buffer.from("not a proof"), "Hello World!\n")).toThrow(ProofError);
  // Thousands of nested steps must not exhaust the memory.
  const deep = Buffer.concat([proof.subarray(0, 65), Buffer.alloc(9_000, 0x08)]);
  expect(() => readOts(deep, "Hello World!\n")).toThrow(ProofError);
});

const PENDING_TAG = Buffer.from("83dfe30d2ef90c8e", "hex");

const BAD_ANSWERS: [string, Buffer][] = [
  ["a promise that cannot be read", Buffer.concat([Buffer.from([0]), PENDING_TAG, Buffer.from([1, 4])])],
  ["no promise at all", Buffer.concat([Buffer.from([0]), Buffer.alloc(8, 1), Buffer.from([1, 4])])],
  ["a path that is too deep", Buffer.concat([Buffer.alloc(255, 0x08), Buffer.from([0]), PENDING_TAG, Buffer.from([2, 1, 0x61])])],
];

test.each(BAD_ANSWERS)("one bad calendar does not spoil the proof: %s", async (_name, body) => {
  const calendar = await startCalendar();
  const bad = await startServer(() => ({ body }));
  const proof = await requestOts(HASH, [bad.url, calendar.url]);
  expect(readOts(proof, HASH).pending).toEqual([calendar.url]);
  await expect(requestOts(HASH, [bad.url])).rejects.toThrow(ProofError);
});

test.each(BAD_ANSWERS)("one bad calendar does not hold up the finished proof of another: %s", async (_name, body) => {
  const good = await startCalendar();
  const promise = await startCalendar();
  let isBad = false;
  // Promises like any other calendar, but gives a bad answer when it is asked for the rest.
  const bad = await startServer(async ({ method, path, body: sent }) => {
    if (isBad) return { body };
    const answer = await fetch(`${promise.url}${path}`, { method, body: new Uint8Array(sent) });
    const bytes = Buffer.from(await answer.arrayBuffer()).toString("latin1");
    // Both addresses have the same length, because both ports have five digits.
    return { body: Buffer.from(bytes.replace(promise.url, bad.url), "latin1") };
  });
  const proof = await requestOts(HASH, [bad.url, good.url]);
  isBad = true;
  expect(await upgradeOts(proof, HASH, trustAll)).toBeNull();

  good.confirm();
  const upgraded = await upgradeOts(proof, HASH, trustAll);
  // The other promise stays, so that the calendar can still keep it.
  expect(readOts(upgraded!, HASH)).toMatchObject({ blocks: [{ height: BLOCK_HEIGHT }], pending: [bad.url] });
});

test("after one block, the other calendars can still add theirs", async () => {
  const [first, second] = [await startCalendar(), await startCalendar()];
  const proof = await requestOts(HASH, [first.url, second.url]);
  first.confirm();
  const once = (await upgradeOts(proof, HASH, trustAll))!;
  expect(readOts(once, HASH)).toMatchObject({ blocks: [{}], pending: [second.url] });
  expect(await upgradeOts(once, HASH, trustAll)).toBeNull();
  second.confirm();
  expect(readOts((await upgradeOts(once, HASH, trustAll))!, HASH)).toMatchObject({ blocks: [{}, {}], pending: [] });
});
