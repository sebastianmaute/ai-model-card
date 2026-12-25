import { z } from "zod";
import { STORED_STATUSES } from "@/domain/lifecycle";

export const PAYLOAD_TYPE = "application/vnd.in-toto+json";
export const STATEMENT_TYPE = "https://in-toto.io/Statement/v1";
/** Names what the statement says. Raise the number when its fields change. */
export const PREDICATE_TYPE = "urn:model-card-registry:evidence:v1";

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const base64 = z.base64();
const optionalText = z.string().nullable();

/** The optional fields are the ones that in-toto's Witness uses. Certificates are Base64 of their PEM text. */
const signature = z.object({
  keyid: z.string(),
  sig: base64,
  certificate: base64.optional(),
  intermediates: z.array(base64).optional(),
  timestamps: z.array(z.object({ type: z.literal("tsp"), data: base64 })).optional(),
});

export const envelopeSchema = z.object({
  payloadType: z.literal(PAYLOAD_TYPE),
  payload: base64,
  signatures: z.array(signature).min(1),
});

export type Signature = z.infer<typeof signature>;
export type Envelope = z.infer<typeof envelopeSchema>;

const entryContent = z.object({
  id: z.string(),
  action: z.string(),
  actorId: optionalText,
  modelId: optionalText,
  versionId: optionalText,
  subjectUserId: optionalText,
  at: z.iso.datetime(),
  reason: optionalText,
  conditions: optionalText,
  snapshot: z.unknown(),
});

/** The complete component list. Exactly these fields go into its hash. */
const component = z.object({
  type: z.string(),
  name: z.string(),
  version: z.string(),
  release: optionalText,
  sourceName: optionalText,
  sourceVersion: optionalText,
  isInternal: z.boolean(),
});

const snapshot = z.looseObject({
  label: z.string(),
  sha256: z.string(),
  model: z.looseObject({ name: z.string() }),
  /** Missing in versions without a list, and in packages from before there were lists. */
  components: z.looseObject({ hash: z.string(), count: z.int() }).optional(),
});

const predicate = z.object({
  issuedAt: z.iso.datetime(),
  /** Convenient, but proves nothing alone: compare its fingerprint with one from another source. */
  publicKey: z.string(),
  version: z.object({
    id: z.string(),
    status: z.enum(STORED_STATUSES),
    submitterId: optionalText,
    approverId: optionalText,
    approverName: optionalText,
    approvedAt: optionalText,
    expiresOn: optionalText,
    conditions: optionalText,
    snapshot,
  }),
  /** Only if the snapshot names a list. */
  components: z.array(component).optional(),
  people: z.array(z.object({ id: z.string(), name: z.string() })),
  /** The content hash of every history entry, also of other models. The first one is entry 1. */
  chain: z.array(sha256Hex),
  /** The complete entries of this version. */
  entries: z.array(z.object({ seq: z.int().min(1), content: entryContent })),
  proofs: z.array(
    z.object({
      seq: z.int().min(1),
      hash: sha256Hex,
      method: z.enum(["rfc3161", "opentimestamps"]),
      provider: z.string(),
      proof: base64,
    }),
  ),
});

export const statementSchema = z.object({
  _type: z.literal(STATEMENT_TYPE),
  subject: z.array(z.object({ name: z.string(), digest: z.object({ sha256: sha256Hex }) })).min(1),
  predicateType: z.literal(PREDICATE_TYPE),
  predicate,
});

export type Statement = z.infer<typeof statementSchema>;
export type Snapshot = Statement["predicate"]["version"]["snapshot"];
