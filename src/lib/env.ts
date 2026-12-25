import { isIP } from "node:net";
import { z } from "zod";
import { placeOf } from "@/sbom/repositories";

function isAddressOrRange(value: string): boolean {
  const [address, prefix, ...rest] = value.split("/");
  const family = isIP(address);
  if (family === 0 || rest.length > 0) return false;
  return prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128));
}

const FINGERPRINT = /^[0-9a-f]{64}$/;
const listOf = (value: string): string[] => value.split(",").map((part) => part.trim()).filter(Boolean);

const schema = z.object({
  DATABASE_URL: z
    .string()
    .refine((value) => /^postgres(ql)?:\/\//.test(value), "must start with postgresql://"),
  BETTER_AUTH_SECRET: z.string().min(32, "must have at least 32 characters"),
  BETTER_AUTH_URL: z.url("must be a full address such as http://localhost:3000"),
  TRUSTED_PROXIES: z
    .string()
    .default("")
    .transform(listOf)
    .refine((list) => list.every(isAddressOrRange), "must be addresses or ranges separated by commas"),
  TIMESTAMP_URL: z
    .union([z.literal(""), z.url({ protocol: /^https?$/ })], "must be the web address of an RFC 3161 service")
    .default(""),
  TIMESTAMP_CERTIFICATES: z
    .string()
    .default("")
    .transform((value) => listOf(value.toLowerCase().replaceAll(":", "")))
    .refine((list) => list.every((part) => FINGERPRINT.test(part)), "must be SHA-256 fingerprints separated by commas"),
  EVIDENCE_KEY_FILE: z.string().default(""),
  EVIDENCE_CERTIFICATE_FILE: z.string().default(""),
  VULNERABILITY_SOURCE: z.enum(["off", "osv"], 'must be "off" or "osv"').default("off"),
  VULNERABILITY_PRIVATE_PACKAGES: z.string().default("").transform(listOf),
  VULNERABILITY_PUBLIC_MIRRORS: z
    .string()
    .default("")
    .transform(listOf)
    .refine((list) => list.every((address) => placeOf(address) !== null), "must be web addresses separated by commas"),
  BLOCKCHAIN_ANCHORING: z.enum(["off", "opentimestamps"], 'must be "off" or "opentimestamps"').default("off"),
});

export type Env = Readonly<z.infer<typeof schema>>;

/** Names the settings that are wrong, but never shows their values. */
export function parseEnv(source: Readonly<Record<string, string | undefined>>): Env {
  const result = schema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Invalid environment settings. ${problems.join("; ")}`);
}

let cached: Env | undefined;

/** Read when first used, so that building the app needs no settings. */
export function env(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
