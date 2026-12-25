import { createHash } from "node:crypto";
import { ProofError } from "./proof-error";

/**
 * The file format of OpenTimestamps, written from its public description. A proof is a tree:
 * each step changes the message, and an attestation says where the message at that point is recorded.
 */
export type Attestation = Readonly<{ tag: string; payload: Buffer }>;
type Step = Readonly<{ code: number; argument: Buffer | null; next: OtsNode }>;
export type OtsNode = Readonly<{ attestations: readonly Attestation[]; steps: readonly Step[] }>;

export const PENDING = "83dfe30d2ef90c8e";
export const BITCOIN = "0588960d73d71901";

const MAGIC = Buffer.from("004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294", "hex");
const VERSION = 1;
const ATTESTATION = 0x00;
const MORE_FOLLOWS = 0xff;
const APPEND = 0xf0;
const PREPEND = 0xf1;
const REVERSE = 0xf2;
const HEXLIFY = 0xf3;
const SHA256 = 0x08;
const HASHES: Readonly<Record<number, string>> = { 0x02: "sha1", 0x03: "ripemd160", [SHA256]: "sha256" };

const TAG_BYTES = 8;
const DIGEST_BYTES = 32;
const MAX_DEPTH = 256;
const MAX_VALUE_BYTES = 8_192;
const MAX_MESSAGE_BYTES = 4_096;
const MAX_NUMBER_BYTES = 7;

const damaged = () => new ProofError("The blockchain proof is damaged.");

export class ByteReader {
  #position = 0;
  constructor(private readonly bytes: Buffer) {}

  take(count: number): Buffer {
    const end = this.#position + count;
    if (end > this.bytes.length) throw damaged();
    const taken = this.bytes.subarray(this.#position, end);
    this.#position = end;
    return taken;
  }
  byte(): number {
    return this.take(1)[0];
  }
  /** Seven bits per byte, the lowest first. The top bit says that more follow. */
  number(): number {
    let value = 0;
    for (let index = 0; index < MAX_NUMBER_BYTES; index += 1) {
      const byte = this.byte();
      value += (byte & 0x7f) * 2 ** (7 * index);
      if (byte < 0x80) return value;
    }
    throw damaged();
  }
  value(): Buffer {
    const length = this.number();
    if (length > MAX_VALUE_BYTES) throw damaged();
    return this.take(length);
  }
  end(): void {
    if (this.#position !== this.bytes.length) throw damaged();
  }
}

function numberBytes(value: number): Buffer {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  return Buffer.from([...bytes, rest]);
}
const valueBytes = (value: Buffer): Buffer => Buffer.concat([numberBytes(value.length), value]);

function readNode(reader: ByteReader, depth: number): OtsNode {
  if (depth > MAX_DEPTH) throw damaged();
  const attestations: Attestation[] = [];
  const steps: Step[] = [];
  for (;;) {
    const first = reader.byte();
    const hasMore = first === MORE_FOLLOWS;
    const code = hasMore ? reader.byte() : first;
    if (code === ATTESTATION) {
      attestations.push({ tag: reader.take(TAG_BYTES).toString("hex"), payload: reader.value() });
    } else {
      const argument = code === APPEND || code === PREPEND ? reader.value() : null;
      if (!argument && code !== REVERSE && code !== HEXLIFY && !(code in HASHES)) throw damaged();
      steps.push({ code, argument, next: readNode(reader, depth + 1) });
    }
    if (!hasMore) return { attestations, steps };
  }
}

/** Reads what a calendar answers, which is a tree without the header. */
export function parseTree(bytes: Buffer): OtsNode {
  const reader = new ByteReader(bytes);
  const tree = readNode(reader, 0);
  reader.end();
  return tree;
}

function treeBytes(node: OtsNode): Buffer {
  const parts = [
    ...node.attestations.map(({ tag, payload }) =>
      Buffer.concat([Buffer.from([ATTESTATION]), Buffer.from(tag, "hex"), valueBytes(payload)]),
    ),
    ...node.steps.map(({ code, argument, next }) =>
      Buffer.concat([Buffer.from([code]), argument ? valueBytes(argument) : Buffer.alloc(0), treeBytes(next)]),
    ),
  ];
  return Buffer.concat(
    parts.flatMap((part, index) => (index < parts.length - 1 ? [Buffer.from([MORE_FOLLOWS]), part] : [part])),
  );
}

export const writeProof = (digest: Buffer, tree: OtsNode): Buffer =>
  Buffer.concat([MAGIC, numberBytes(VERSION), Buffer.from([SHA256]), digest, treeBytes(tree)]);

export function parseProof(proof: Buffer): { digest: Buffer; tree: OtsNode } {
  const reader = new ByteReader(proof);
  if (!reader.take(MAGIC.length).equals(MAGIC)) throw damaged();
  if (reader.number() !== VERSION || reader.byte() !== SHA256) throw damaged();
  const digest = reader.take(DIGEST_BYTES);
  const tree = readNode(reader, 0);
  reader.end();
  return { digest, tree };
}

export function applyStep({ code, argument }: Pick<Step, "code" | "argument">, message: Buffer): Buffer {
  const result = (() => {
    if (code === APPEND) return Buffer.concat([message, argument ?? Buffer.alloc(0)]);
    if (code === PREPEND) return Buffer.concat([argument ?? Buffer.alloc(0), message]);
    if (code === REVERSE) return Buffer.from(message.toReversed());
    if (code === HEXLIFY) return Buffer.from(message.toString("hex"));
    return createHash(HASHES[code]).update(message).digest();
  })();
  if (result.length > MAX_MESSAGE_BYTES) throw damaged();
  return result;
}

export const append = (argument: Buffer, next: OtsNode): Step => ({ code: APPEND, argument, next });
export const hashed = (next: OtsNode): Step => ({ code: SHA256, argument: null, next });
