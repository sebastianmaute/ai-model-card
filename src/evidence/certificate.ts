import { X509Certificate, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import * as pkijs from "pkijs";
import { ProofError } from "@/anchors/proof-error";
import { nameOf, readTimestamp, type Timestamp } from "@/anchors/rfc3161";
import { shortText } from "@/domain/plain-text";
import { failed, isSameFingerprint, note, passed, quoted, signerFinding, type CheckOptions, type Finding } from "./findings";
import type { Signature } from "./format";
import { fingerprintOf } from "./signing";

const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g;
const BEGIN = "-----BEGIN CERTIFICATE-----";
const BASIC_CONSTRAINTS = "2.5.29.19";
const KEY_USAGE = "2.5.29.15";
/** "digitalSignature" and "nonRepudiation" */
const MAY_SIGN = 0x80 | 0x40;
/** The code of the certificate library for a certificate outside its lifetime. */
const NOT_VALID_THEN = 8;

const SETTING = "The file named in EVIDENCE_CERTIFICATE_FILE";
const MAX_FILE_BYTES = 100_000;
const MAX_CERTIFICATES = 10;
const MAX_NAME_LENGTH = 200;

/** A certificate file that cannot be used. The message never repeats what the file contains. */
export class CertificateError extends Error {
  override name = "CertificateError";
}

const count = (text: string, part: string): number => text.split(part).length - 1;

const parse = (pem: string): pkijs.Certificate => pkijs.Certificate.fromBER(new Uint8Array(new X509Certificate(pem).raw));

export const belongsTo = (pem: string, key: KeyObject): boolean =>
  fingerprintOf(new X509Certificate(pem).publicKey) === fingerprintOf(key);

/** The certificates in a PEM file as separate texts. Throws if one is damaged. */
export function splitCertificates(text: string): string[] {
  const certificates = text.match(PEM_CERTIFICATE) ?? [];
  certificates.forEach(parse);
  return [...certificates];
}

/** What to say about a file, because people know it under different names. */
type Messages = Readonly<{ file: string; otherKey: string; mayNotSign: string; wrongOrder: string }>;

function certificatesFor(text: string, key: KeyObject, messages: Messages): string[] {
  // A certificate that was cut off would otherwise be left out without a word.
  if (count(text, BEGIN) !== (text.match(PEM_CERTIFICATE) ?? []).length) {
    throw new CertificateError(`${messages.file} contains a damaged certificate.`);
  }
  let certificates: string[] = [];
  try {
    certificates = splitCertificates(text);
  } catch {
    throw new CertificateError(`${messages.file} contains a damaged certificate.`);
  }
  if (certificates.length === 0) throw new CertificateError(`${messages.file} contains no certificate in PEM format.`);
  if (!belongsTo(certificates[0], key)) throw new CertificateError(messages.otherKey);
  return certificates;
}

/** Without this, the app would hand out packages that nobody can check with the CA. */
function refuseUnusable(certificates: readonly string[], messages: Messages): void {
  if (!maySign(parse(certificates[0]))) throw new CertificateError(messages.mayNotSign);
  if (!certificates.slice(1).every((authority, index) => hasIssued(authority, certificates[index]))) {
    throw new CertificateError(messages.wrongOrder);
  }
}

const ON_SERVER: Messages = {
  file: SETTING,
  otherKey: `${SETTING} must begin with the certificate for the key in EVIDENCE_KEY_FILE.`,
  mayNotSign: `${SETTING} begins with a certificate that may not be used to sign documents.`,
  wrongOrder: `${SETTING} must contain the certificate first, and then those between it and the CA, in this order.`,
};
const UPLOADED: Messages = {
  file: "This file",
  otherKey: "The first certificate must be the one for this app's signing key.",
  mayNotSign: "The certificate may not be used to sign documents.",
  wrongOrder: "The certificates do not belong together. Add those between yours and the CA, in this order.",
};

/** The certificate for the signing key, and then those that connect it to the CA. */
export function readCertificates(file: string, key: KeyObject): string[] {
  let text: string;
  try {
    text = readFileSync(/* turbopackIgnore: true */ file, "utf8");
  } catch {
    throw new CertificateError(`${SETTING} cannot be read.`);
  }
  // Whether it is valid now is checked for each package, because it can end while the app runs.
  const certificates = certificatesFor(text, key, ON_SERVER);
  refuseUnusable(certificates, ON_SERVER);
  return certificates;
}

function hasIssued(authority: string, pem: string): boolean {
  const issuer = new X509Certificate(authority);
  const certificate = new X509Certificate(pem);
  return issuer.ca && certificate.checkIssued(issuer) && certificate.verify(issuer.publicKey);
}

/** The certificates in a file that someone uploads, if packages can be signed with them now. */
export function checkCertificates(text: string, key: KeyObject, now: Date): string[] {
  if (/PRIVATE KEY/.test(text)) {
    throw new CertificateError("This file contains a private key. Treat that key as exposed. Nothing was saved.");
  }
  if (Buffer.byteLength(text) > MAX_FILE_BYTES || count(text, BEGIN) > MAX_CERTIFICATES) {
    throw new CertificateError("This file is too large.");
  }
  const certificates = certificatesFor(text, key, UPLOADED);
  if (!certificates.every((pem) => isValidAt(pem, now))) throw new CertificateError("The certificate is not valid now.");
  refuseUnusable(certificates, UPLOADED);
  return certificates;
}

export type CertificateDetails = Readonly<{ name: string; issuer: string; expires: Date }>;

/** What people need to recognise a certificate. */
export function describeCertificate(pem: string): CertificateDetails {
  const { subject, issuer, notAfter } = parse(pem);
  return {
    name: shortText(nameOf(subject), MAX_NAME_LENGTH),
    issuer: shortText(nameOf(issuer), MAX_NAME_LENGTH),
    expires: notAfter.value,
  };
}

export function isValidAt(pem: string, time: Date): boolean {
  const { notBefore, notAfter } = parse(pem);
  return notBefore.value <= time && time <= notAfter.value;
}

const extensionOf = (certificate: pkijs.Certificate, id: string): unknown =>
  certificate.extensions?.find(({ extnID }) => extnID === id)?.parsedValue;

function maySign(certificate: pkijs.Certificate): boolean {
  const usage = extensionOf(certificate, KEY_USAGE) as { valueBlock: { valueHexView: Uint8Array } } | undefined;
  return usage === undefined || (usage.valueBlock.valueHexView[0] & MAY_SIGN) !== 0;
}

/** The library does not check how many CAs may follow below another one. */
function isDeepEnough(certificate: pkijs.Certificate, authoritiesBelow: number): boolean {
  const constraints = extensionOf(certificate, BASIC_CONSTRAINTS);
  const limit = constraints instanceof pkijs.BasicConstraints ? constraints.pathLenConstraint : undefined;
  return typeof limit !== "number" || authoritiesBelow <= limit;
}

type Chain = Readonly<{ own: string; others: readonly string[]; ca: readonly string[] }>;

/** Whether the CA confirms this certificate at that time. */
async function checkChain({ own, others, ca }: Chain, time: Date): Promise<"valid" | "expired" | "foreign"> {
  const certificate = parse(own);
  const raw = new X509Certificate(own).raw;
  // The library checks the last certificate, after it has removed repeated ones.
  const between = others.filter((pem) => !new X509Certificate(pem).raw.equals(raw)).map(parse);
  const engine = new pkijs.CertificateChainValidationEngine({
    trustedCerts: ca.map(parse),
    certs: [...between, certificate],
    checkDate: time,
  });
  const { result, resultCode, certificatePath = [] } = await engine.verify();
  if (!result) return resultCode === NOT_VALID_THEN ? "expired" : "foreign";
  const [checked, ...authorities] = certificatePath;
  return checked === certificate && authorities.every(isDeepEnough) ? "valid" : "foreign";
}

function isFor(pem: string, name: string): boolean {
  const byAddress = new X509Certificate(pem).checkHost(name, { subject: "never", wildcards: false });
  return nameOf(parse(pem).subject) === name || byAddress !== undefined;
}

type SignatureTime = Readonly<{ timestamp: Timestamp | null; findings: readonly Finding[] }>;

async function readSignatureTime(
  { sig, timestamps = [] }: Signature,
  signers: readonly string[] = [],
): Promise<SignatureTime> {
  const [stored] = timestamps;
  if (!stored) return { timestamp: null, findings: [] };
  try {
    const timestamp = await readTimestamp(Buffer.from(stored.data, "base64"), Buffer.from(sig, "base64"));
    const text = `The signature already existed at ${timestamp.at.toISOString()}, according to a timestamp by ${quoted(timestamp.signer)}.`;
    return { timestamp, findings: [passed(text), signerFinding(timestamp, signers)] };
  } catch (error) {
    if (!(error instanceof ProofError)) throw error;
    return { timestamp: null, findings: [failed(`The timestamp of the signature is wrong. ${error.message}`)] };
  }
}

async function checkSigner(
  chain: Chain,
  signer: string,
  timestamp: Timestamp | null,
  { now = new Date(), timestampSigners = [] }: CheckOptions,
): Promise<Finding[]> {
  const { subject, issuer } = parse(chain.own);
  if (!isFor(chain.own, signer)) {
    return [failed(`The certificate is for ${quoted(nameOf(subject))}, not for ${quoted(signer)}.`)];
  }
  if (!maySign(parse(chain.own))) return [failed("The certificate may not sign documents.")];
  const isTimeKnown = timestamp !== null && timestampSigners.some((known) => isSameFingerprint(known, timestamp.fingerprint));
  const time = isTimeKnown ? timestamp.at : now;
  const outcome = await checkChain(chain, time);
  if (outcome === "foreign") return [failed("The certificate does not come from the expected CA.")];
  if (outcome === "expired") {
    const advice =
      timestamp && !isTimeKnown
        ? ` The signature has a timestamp, but its signer was not checked. If the fingerprint ${timestamp.fingerprint} ` +
          "is the one of the timestamp service, run this again with --timestamp-cert."
        : "";
    return [failed(`The certificate was not valid at ${time.toISOString()}.${advice}`)];
  }
  return [
    passed(`It was signed by ${quoted(nameOf(subject))}, according to a certificate from ${quoted(nameOf(issuer))}.`),
    note("This check works offline, so it cannot show whether the certificate was revoked. The CA knows this."),
    ...(timestamp ? [] : [note("The signature has no timestamp, so it can no longer be checked with the certificate after that expires.")]),
  ];
}

/** Checks everything that is stored next to the signature. The signature itself must be correct already. */
export async function checkSignature(signature: Signature, key: KeyObject, options: CheckOptions): Promise<Finding[]> {
  const { timestamp, findings } = await readSignatureTime(signature, options.timestampSigners);
  const { ca, signer } = options;
  if (signature.certificate === undefined) {
    const isExpected = ca !== undefined && signer !== undefined;
    return [...findings, ...(isExpected ? [failed("The package contains no certificate.")] : [])];
  }
  const [own, ...others] = [signature.certificate, ...(signature.intermediates ?? [])].map((text) =>
    Buffer.from(text, "base64").toString("utf8"),
  );
  try {
    if (!belongsTo(own, key)) return [...findings, failed("The certificate belongs to another key.")];
    if (ca === undefined || signer === undefined) {
      const { subject, issuer } = parse(own);
      const text = `The package has a certificate for ${quoted(nameOf(subject))} from ${quoted(nameOf(issuer))}.`;
      return [...findings, note(`${text} This run has not checked it: use --ca together with --signer.`)];
    }
    others.forEach(parse);
    return [...findings, ...(await checkSigner({ own, others, ca }, signer, timestamp, options))];
  } catch {
    // Node.js and the certificate library throw many kinds of errors for damaged data.
    return [...findings, failed("A certificate in the package is damaged.")];
  }
}
