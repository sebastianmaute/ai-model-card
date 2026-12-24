import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { PAYLOAD_TYPE, type Envelope, type Statement } from "./format";

/** The name Node.js uses for P-256. */
export const CURVE = "prime256v1";
/** The name of the same curve in the Web Cryptography API. */
export const CURVE_NAME = "P-256";

/** What DSSE signs: the type and the payload, each with its length. */
const signedBytes = (payload: Buffer): Buffer =>
  Buffer.concat([
    Buffer.from(`DSSEv1 ${Buffer.byteLength(PAYLOAD_TYPE)} ${PAYLOAD_TYPE} ${payload.length} `, "utf8"),
    payload,
  ]);

const isP256 = (key: KeyObject): boolean =>
  key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === CURVE;

const publicPart = (key: KeyObject): KeyObject => (key.type === "private" ? createPublicKey(key) : key);

export const publicKeyPem = (key: KeyObject): string =>
  publicPart(key).export({ type: "spki", format: "pem" }).toString();

/** SHA-256 of the public key. This is what people compare to know who signed. */
export const fingerprintOf = (key: KeyObject): string =>
  createHash("sha256")
    .update(publicPart(key).export({ type: "spki", format: "der" }))
    .digest("hex");

/** Reads a public key from a package, which can contain anything. */
export function parsePublicKey(pem: string): KeyObject | null {
  try {
    const key = createPublicKey(pem);
    return isP256(key) ? key : null;
  } catch {
    return null;
  }
}

/** Errors name the setting, and never show what the file contains. */
export function readSigningKey(file: string): KeyObject {
  let pem: string;
  try {
    pem = readFileSync(/* turbopackIgnore: true */ file, "utf8");
  } catch {
    throw new Error("The file named in EVIDENCE_KEY_FILE cannot be read.");
  }
  try {
    const key = createPrivateKey(pem);
    if (isP256(key)) return key;
  } catch {
    // The same message as for a wrong kind of key follows.
  }
  throw new Error("The file named in EVIDENCE_KEY_FILE does not contain an ECDSA P-256 private key.");
}

export function signStatement(statement: Statement, key: KeyObject): Envelope {
  const payload = Buffer.from(JSON.stringify(statement), "utf8");
  const sig = sign("sha256", signedBytes(payload), key).toString("base64");
  return {
    payloadType: PAYLOAD_TYPE,
    payload: payload.toString("base64"),
    signatures: [{ keyid: fingerprintOf(key), sig }],
  };
}

export const isSignedBy = (payload: Buffer, signature: string, key: KeyObject): boolean =>
  verify("sha256", signedBytes(payload), key, Buffer.from(signature, "base64"));
