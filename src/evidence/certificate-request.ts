import { createPublicKey, type KeyObject } from "node:crypto";
import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { ValidationFailed } from "@/domain/errors";
import { printable } from "@/domain/plain-text";
import { CURVE_NAME } from "./signing";

const ORGANISATION = "2.5.4.10";
const COMMON_NAME = "2.5.4.3";
/** The limit for both names in X.509. */
export const MAX_SUBJECT_LENGTH = 64;
const LINE = /.{1,64}/g;

export type RequestSubject = Readonly<{ name: string; organisation?: string }>;

function problemOf(value: string): string | null {
  if (value === "") return "Enter a name.";
  if (value.length > MAX_SUBJECT_LENGTH) return `Use at most ${MAX_SUBJECT_LENGTH} characters.`;
  return printable(value) === value ? null : "Use one line without control characters.";
}

/** Spaces are tidied. Everything else is kept as it is, or refused. */
function checkSubject({ name, organisation = "" }: RequestSubject): Required<RequestSubject> {
  const tidy = (value: string) => value.replaceAll(/ {2,}/g, " ").replaceAll(/^ | $/g, "");
  const subject = { name: tidy(name), organisation: tidy(organisation) };
  const problems = {
    name: problemOf(subject.name),
    organisation: subject.organisation === "" ? null : problemOf(subject.organisation),
  };
  const fields = Object.entries(problems).flatMap(([field, problem]) => (problem ? [[field, problem]] : []));
  if (fields.length > 0) throw new ValidationFailed(Object.fromEntries(fields));
  return subject;
}

const attribute = (type: string, value: string) =>
  new pkijs.AttributeTypeAndValue({ type, value: new asn1js.Utf8String({ value }) });

/** A PKCS#10 file with which a CA can issue a certificate for the key. Contains only the public part of it. */
export async function createRequest(key: KeyObject, subject: RequestSubject): Promise<string> {
  const { name, organisation } = checkSubject(subject);
  const algorithm = { name: "ECDSA", namedCurve: CURVE_NAME };
  const privateKey = key.toCryptoKey(algorithm, false, ["sign"]) as CryptoKey;
  const publicKey = createPublicKey(key).toCryptoKey(algorithm, true, ["verify"]) as CryptoKey;

  const request = new pkijs.CertificationRequest({ version: 0, attributes: [] });
  request.subject.typesAndValues = [
    ...(organisation ? [attribute(ORGANISATION, organisation)] : []),
    attribute(COMMON_NAME, name),
  ];
  await request.subjectPublicKeyInfo.importKey(publicKey);
  await request.sign(privateKey, "SHA-256");

  const lines = Buffer.from(request.toSchema().toBER()).toString("base64").match(LINE) ?? [];
  return `-----BEGIN CERTIFICATE REQUEST-----\n${lines.join("\n")}\n-----END CERTIFICATE REQUEST-----\n`;
}
