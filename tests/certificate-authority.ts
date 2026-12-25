import { createPublicKey, webcrypto, type KeyObject } from "node:crypto";
import * as asn1js from "asn1js";
import * as pkijs from "pkijs";

const DAY_MS = 24 * 60 * 60 * 1000;
const ALGORITHM = { name: "ECDSA", namedCurve: "P-256" };
const BASIC_CONSTRAINTS = "2.5.29.19";
const KEY_USAGE = "2.5.29.15";
const CERT_SIGN = 0x04;
const DIGITAL_SIGNATURE = 0x80;

export const daysFromNow = (days: number): Date => new Date(Date.now() + days * DAY_MS);

type Options = Readonly<{
  isCa?: boolean;
  pathLength?: number;
  usage?: number;
  validFrom?: Date;
  validTo?: Date;
}>;

export type Authority = Readonly<{
  pem: string;
  /** Issues a certificate for the public part of a key. */
  certify: (name: string, key: KeyObject, options?: Options) => Promise<string>;
  /** Issues a certificate for a new key that can issue certificates itself. */
  createAuthority: (name: string, options?: Options) => Promise<Authority>;
}>;

const named = (commonName: string) =>
  new pkijs.RelativeDistinguishedNames({
    typesAndValues: [
      new pkijs.AttributeTypeAndValue({ type: "2.5.4.3", value: new asn1js.Utf8String({ value: commonName }) }),
    ],
  });

const toPem = (certificate: pkijs.Certificate): string => {
  const lines = Buffer.from(certificate.toSchema().toBER()).toString("base64").match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----\n`;
};

let serial = 100;

type Issuer = Readonly<{ name: string; privateKey: CryptoKey }>;

async function issue(
  issuer: Issuer,
  subject: string,
  publicKey: CryptoKey,
  { isCa = false, pathLength, usage = isCa ? CERT_SIGN : DIGITAL_SIGNATURE, validFrom, validTo }: Options,
): Promise<string> {
  serial += 1;
  const certificate = new pkijs.Certificate({ version: 2, serialNumber: new asn1js.Integer({ value: serial }) });
  certificate.issuer = named(issuer.name);
  certificate.subject = named(subject);
  certificate.notBefore.value = validFrom ?? daysFromNow(-1);
  certificate.notAfter.value = validTo ?? daysFromNow(3_000);
  const constraints = new pkijs.BasicConstraints({
    cA: isCa,
    // The library would write 0 for an undefined length.
    ...(pathLength === undefined ? {} : { pathLenConstraint: pathLength }),
  });
  certificate.extensions = [
    new pkijs.Extension({ extnID: BASIC_CONSTRAINTS, critical: true, extnValue: constraints.toSchema().toBER() }),
    new pkijs.Extension({
      extnID: KEY_USAGE,
      critical: true,
      extnValue: new asn1js.BitString({ valueHex: new Uint8Array([usage]).buffer }).toBER(),
    }),
  ];
  await certificate.subjectPublicKeyInfo.importKey(publicKey);
  await certificate.sign(issuer.privateKey, "SHA-256");
  return toPem(certificate);
}

const newKeys = () => webcrypto.subtle.generateKey(ALGORITHM, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;

function authority(name: string, pem: string, keys: CryptoKeyPair): Authority {
  const issuer = { name, privateKey: keys.privateKey };
  return {
    pem,
    certify: async (subject, key, options = {}) => {
      const der = createPublicKey(key).export({ type: "spki", format: "der" });
      return issue(issuer, subject, (await webcrypto.subtle.importKey("spki", der, ALGORITHM, true, ["verify"])) as CryptoKey, options);
    },
    createAuthority: async (subject, options = {}) => {
      const own = await newKeys();
      return authority(subject, await issue(issuer, subject, own.publicKey, { isCa: true, ...options }), own);
    },
  };
}

/** A company CA for tests, with a certificate that it signed itself. */
export async function createCa(name = "Test Company CA", options: Options = {}): Promise<Authority> {
  const keys = await newKeys();
  const pem = await issue({ name, privateKey: keys.privateKey }, name, keys.publicKey, { ...options, isCa: true });
  return authority(name, pem, keys);
}
