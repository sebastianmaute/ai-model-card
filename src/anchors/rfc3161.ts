import { createHash, randomBytes } from "node:crypto";
import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { fetchProof } from "./fetch-proof";
import { ProofError } from "./proof-error";

const SHA256 = "2.16.840.1.101.3.4.2.1";
const COMMON_NAME = "2.5.4.3";
const EXTENDED_KEY_USAGE = "2.5.29.37";
const TIMESTAMPING = "1.3.6.1.5.5.7.3.8";
const TIMESTAMP_INFO = "1.2.840.113549.1.9.16.1.4";
const NONCE_BYTES = 8;
/** "granted" and "granted with modifications" */
const GRANTED: readonly number[] = [0, 1];

export type Timestamp = Readonly<{
  at: Date;
  /** The name in the certificate. Anyone can choose a name: only the fingerprint identifies the signer. */
  signer: string;
  issuer: string;
  /** SHA-256 of the signer's certificate. */
  fingerprint: string;
  /** The end of the signer's certificate. */
  expires: Date;
}>;

/** Clocks differ a little, so an entry may seem slightly newer than the timestamp that covers it. */
const CLOCK_TOLERANCE_MS = 10 * 60 * 1000;

/** Whether a new timestamp was made now, as far as both clocks can tell. */
export const isCurrent = ({ at }: Timestamp, now: Date): boolean =>
  Math.abs(at.getTime() - now.getTime()) <= CLOCK_TOLERANCE_MS;

/** Nothing can be confirmed before it exists. */
export const isTooEarly = (provenAt: Date, entryTime: Date): boolean =>
  entryTime.getTime() - provenAt.getTime() > CLOCK_TOLERANCE_MS;

/** What a timestamp is for. Text is taken as UTF-8. */
type Content = string | Uint8Array;

const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => new Uint8Array(bytes).buffer;
const sha256Of = (data: Content): Buffer => createHash("sha256").update(data).digest();

function decode(bytes: Uint8Array): asn1js.AsnType {
  const { offset, result } = asn1js.fromBER(toArrayBuffer(bytes));
  if (offset !== bytes.length) throw new ProofError("This is not a timestamp.");
  return result;
}

export function nameOf(names: pkijs.RelativeDistinguishedNames): string {
  const name = names.typesAndValues.find(({ type }) => type === COMMON_NAME) ?? names.typesAndValues[0];
  return String(name?.value.valueBlock.value ?? "unknown");
}

function mayTimestamp(certificate: pkijs.Certificate): boolean {
  const usage = certificate.extensions?.find(({ extnID }) => extnID === EXTENDED_KEY_USAGE)?.parsedValue;
  return usage instanceof pkijs.ExtKeyUsage && usage.keyPurposes.includes(TIMESTAMPING);
}

type Opened = Readonly<{ signed: pkijs.SignedData; info: pkijs.TSTInfo }>;

function open(proof: Uint8Array): Opened {
  const response = new pkijs.TimeStampResp({ schema: decode(proof) });
  const token = response.timeStampToken;
  if (!GRANTED.includes(response.status.status) || !token) throw new ProofError("The service refused the timestamp.");
  if (token.contentType !== pkijs.ContentInfo.SIGNED_DATA) throw new ProofError("The timestamp is not signed.");
  const signed = new pkijs.SignedData({ schema: token.content });
  const { eContentType, eContent } = signed.encapContentInfo;
  if (eContentType !== TIMESTAMP_INFO || !eContent) throw new ProofError("This is not a timestamp.");
  return { signed, info: new pkijs.TSTInfo({ schema: decode(new Uint8Array(eContent.getValue())) }) };
}

async function check({ signed, info }: Opened, content: Content): Promise<Timestamp> {
  const { hashAlgorithm, hashedMessage } = info.messageImprint;
  const isForText =
    hashAlgorithm.algorithmId === SHA256 && sha256Of(content).equals(hashedMessage.valueBlock.valueHexView);
  if (!isForText) throw new ProofError("The timestamp is for something else.");

  const { signatureVerified, signerCertificate } = await signed.verify({
    signer: 0,
    data: toArrayBuffer(typeof content === "string" ? Buffer.from(content, "utf8") : content),
    checkChain: false,
    extendedMode: true,
  });
  if (!signatureVerified || !signerCertificate) throw new ProofError("The signature of the timestamp is wrong.");
  const { notBefore, notAfter, subject, issuer } = signerCertificate;
  if (!mayTimestamp(signerCertificate)) throw new ProofError("The signer may not issue timestamps.");
  if (info.genTime < notBefore.value || info.genTime > notAfter.value) {
    throw new ProofError("The signer's certificate was not valid at that time.");
  }
  return {
    at: info.genTime,
    signer: nameOf(subject),
    issuer: nameOf(issuer),
    fingerprint: sha256Of(new Uint8Array(signerCertificate.toSchema().toBER())).toString("hex"),
    expires: notAfter.value,
  };
}

/** The certificate library throws many kinds of errors for damaged data. */
async function asProofError<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ProofError) throw error;
    throw new ProofError("The timestamp is damaged.", { cause: error });
  }
}

/** Checks that a stored `.tsr` file is a correctly signed timestamp for this content. */
export const readTimestamp = (proof: Uint8Array, content: Content): Promise<Timestamp> =>
  asProofError(async () => check(open(proof), content));

/** Gets a timestamp for the content. The service only receives the SHA-256 hash of it. */
export async function requestTimestamp(url: string, content: Content): Promise<Buffer> {
  // The first bit is zero, because the number must not be negative.
  const nonceBytes = randomBytes(NONCE_BYTES).map((byte, index) => (index === 0 ? (byte & 0x3f) | 0x40 : byte));
  const nonce = new asn1js.Integer({ valueHex: toArrayBuffer(nonceBytes) });
  const request = new pkijs.TimeStampReq({
    version: 1,
    messageImprint: new pkijs.MessageImprint({
      hashAlgorithm: new pkijs.AlgorithmIdentifier({ algorithmId: SHA256, algorithmParams: new asn1js.Null() }),
      hashedMessage: new asn1js.OctetString({ valueHex: toArrayBuffer(sha256Of(content)) }),
    }),
    nonce,
    certReq: true,
  });
  const proof = await fetchProof(url, {
    method: "POST",
    headers: { "content-type": "application/timestamp-query", accept: "application/timestamp-reply" },
    body: request.toSchema().toBER(),
  });
  if (!proof) throw new ProofError("The service address does not exist.");
  await asProofError(async () => {
    const opened = open(proof);
    if (!opened.info.nonce?.isEqual(nonce)) throw new ProofError("This is not an answer to this request.");
    await check(opened, content);
  });
  return proof;
}
