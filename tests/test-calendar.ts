import { createHash } from "node:crypto";
import { startServer, type ReceivedRequest } from "./local-server";

const PENDING = Buffer.from("83dfe30d2ef90c8e", "hex");
const BITCOIN = Buffer.from("0588960d73d71901", "hex");
export const BLOCK_HEIGHT = 900_000;
const BLOCK_HEIGHT_BYTES = Buffer.from([0xa0, 0xf7, 0x36]);

const withLength = (bytes: Buffer) => Buffer.concat([Buffer.from([bytes.length]), bytes]);
const attestation = (tag: Buffer, payload: Buffer) => Buffer.concat([Buffer.from([0]), tag, withLength(payload)]);
const append = (bytes: Buffer) => Buffer.concat([Buffer.from([0xf0]), withLength(bytes)]);
const SHA256 = Buffer.from([0x08]);

/** An OpenTimestamps calendar whose answers are built by hand from the format's description. */
export async function startCalendar(): Promise<{
  url: string;
  requests: ReceivedRequest[];
  /** Writes everything received so far to the pretended blockchain. */
  confirm: () => void;
}> {
  const commitments = new Set<string>();
  let confirmed: ReadonlySet<string> = new Set();
  const server = await startServer(({ method, path, body }) => {
    if (method === "POST" && path === "/digest") {
      const suffix = Buffer.from("calendar");
      commitments.add(createHash("sha256").update(body).update(suffix).digest("hex"));
      const pending = attestation(PENDING, withLength(Buffer.from(server.url)));
      return { body: Buffer.concat([append(suffix), SHA256, pending]) };
    }
    if (confirmed.has(path.replace("/timestamp/", ""))) {
      return { body: Buffer.concat([append(Buffer.from("block")), SHA256, attestation(BITCOIN, BLOCK_HEIGHT_BYTES)]) };
    }
    return { status: 404, body: "Pending confirmation in Bitcoin blockchain" };
  });
  return {
    ...server,
    confirm: () => {
      confirmed = new Set(commitments);
    },
  };
}
